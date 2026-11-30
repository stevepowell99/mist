import { describe, it, expect } from "vitest";
import { contentKey, fileKey, saveAction, upstreamAction } from "~/lib/room-sync";

const A = "# Notes\n\nfirst\n";
const B = "# Notes\n\nfirst\nroom edit\n";
const C = "# Notes\n\nfirst\noutside edit\n";
const none = new Set<string>();

/** A file with one comment thread, as `serializeThreads` writes it. */
const thread = (opts: { theme?: string; reply?: string; resolved?: boolean; created?: string } = {}) =>
  "---\n" +
  `theme: ${opts.theme ?? "a"}\n` +
  "mist:\n  threads:\n" +
  "    - comment: check this\n      author: Steve\n      color: \"#f00\"\n" +
  `      created: ${opts.created ?? "2026-11-30T10:00:00.000Z"}\n` +
  `      resolved: ${opts.resolved ?? false}\n` +
  (opts.reply
    ? `      replies:\n        - author: Ana\n          color: "#0f0"\n          text: ${opts.reply}\n          created: 2026-11-30T11:00:00.000Z\n`
    : "") +
  "---\n\n" +
  A;

describe("upstreamAction: what a room does about Drive's text", () => {
  it("Drive still holds the baseline's content: current, whatever the room holds", () => {
    expect(upstreamAction({ room: B, base: A, drive: A, seen: none })).toEqual({ kind: "current" });
  });

  it("a mist block written differently but saying the same is still current", () => {
    const rewritten = thread().replace('color: "#f00"', "color: '#f00'");
    expect(upstreamAction({ room: thread(), base: thread(), drive: rewritten, seen: none })).toEqual({ kind: "current" });
  });

  it("an empty threads list is the same as none", () => {
    const fm = "---\nmist:\n  threads: []\n---\n\n";
    expect(upstreamAction({ room: A, base: A, drive: fm + A, seen: none })).toEqual({ kind: "current" });
  });

  it("Drive changed to exactly the room's content: re-anchor", () => {
    expect(upstreamAction({ room: B, base: A, drive: B, seen: none })).toEqual({ kind: "matches-room" });
  });

  it("Drive changed and the room is clean: adopt", () => {
    expect(upstreamAction({ room: A, base: A, drive: C, seen: none })).toEqual({ kind: "adopt" });
  });

  it("an outside reply alone, with the room clean: adopt", () => {
    expect(upstreamAction({ room: thread(), base: thread(), drive: thread({ reply: "agreed" }), seen: none })).toEqual({
      kind: "adopt",
    });
  });

  it("an outside change to the file's own frontmatter alone, with the room clean: adopt", () => {
    expect(upstreamAction({ room: thread(), base: thread(), drive: thread({ theme: "b" }), seen: none })).toEqual({
      kind: "adopt",
    });
  });

  it("an outside reply alone, with a reply added in the room too: ask, both", () => {
    expect(
      upstreamAction({ room: thread({ reply: "from the room" }), base: thread(), drive: thread({ reply: "agreed" }), seen: none }),
    ).toEqual({ kind: "ask", reason: "both" });
  });

  it("Drive changed and the room changed too: ask, both", () => {
    expect(upstreamAction({ room: B, base: A, drive: C, seen: none })).toEqual({ kind: "ask", reason: "both" });
  });

  it("a room with no baseline counts as having edits", () => {
    expect(upstreamAction({ room: A, base: null, drive: C, seen: none })).toEqual({ kind: "ask", reason: "both" });
  });

  it("a clean room asks rather than going back to a version it has saved or adopted", () => {
    expect(upstreamAction({ room: B, base: B, drive: A, seen: new Set([contentKey(A)]) })).toEqual({
      kind: "ask",
      reason: "reverted",
    });
  });

  it("a clean room asks rather than taking a material shrink", () => {
    const long = "# Notes\n\n" + "a line that matters\n".repeat(50);
    expect(upstreamAction({ room: long, base: long, drive: "# Notes\n", seen: none })).toEqual({
      kind: "ask",
      reason: "shrank",
    });
  });
});

describe("saveAction: may a save be written over Drive's text", () => {
  it("writes while Drive holds the baseline's content", () => {
    expect(saveAction({ pending: B, base: A, drive: A, seen: none })).toEqual({ kind: "write" });
  });

  it("writes when Drive already holds the pending content", () => {
    expect(saveAction({ pending: B, base: A, drive: B, seen: none })).toEqual({ kind: "write" });
  });

  it("refuses when Drive moved on to text the room has not seen", () => {
    expect(saveAction({ pending: B, base: A, drive: C, seen: none })).toEqual({ kind: "ask", reason: "both" });
  });

  it("refuses when Drive gained a reply the room has not seen", () => {
    expect(saveAction({ pending: thread().replace("first", "first, edited"), base: thread(), drive: thread({ reply: "agreed" }), seen: none })).toEqual({
      kind: "ask",
      reason: "both",
    });
  });

  it("refuses when Drive's own frontmatter changed and the room's did not", () => {
    expect(saveAction({ pending: thread().replace("first", "first, edited"), base: thread(), drive: thread({ theme: "b" }), seen: none })).toEqual({
      kind: "ask",
      reason: "both",
    });
  });

  it("refuses, as a revert, when Drive went back to a version the room had saved", () => {
    expect(saveAction({ pending: C, base: B, drive: A, seen: new Set([contentKey(A), contentKey(B)]) })).toEqual({
      kind: "ask",
      reason: "reverted",
    });
  });

  it("refuses without a baseline unless Drive holds the pending content", () => {
    expect(saveAction({ pending: B, base: null, drive: A, seen: none })).toEqual({ kind: "ask", reason: "both" });
    expect(saveAction({ pending: B, base: null, drive: B, seen: none })).toEqual({ kind: "write" });
  });
});

describe("fileKey: one identity for the content of a file", () => {
  it("covers the body, the file's own frontmatter and the comment threads", () => {
    expect(fileKey(A)).not.toBe(fileKey(B));
    expect(fileKey(thread())).not.toBe(fileKey(thread({ theme: "b" })));
    expect(fileKey(thread())).not.toBe(fileKey(thread({ reply: "agreed" })));
    expect(fileKey(thread())).not.toBe(fileKey(thread({ resolved: true })));
  });

  it("leaves out what changes each time a file is read or saved: timestamps and thread order", () => {
    expect(fileKey(thread({ created: "2026-12-01T09:00:00.000Z" }))).toBe(fileKey(thread()));
    const two = (first: string, second: string) =>
      `---\nmist:\n  threads:\n    - comment: ${first}\n      author: S\n      color: "#f00"\n      resolved: false\n    - comment: ${second}\n      author: S\n      color: "#f00"\n      resolved: false\n---\n\n` +
      A;
    expect(fileKey(two("x", "y"))).toBe(fileKey(two("y", "x")));
  });

  it("a thread written without a timestamp keys the same each time it is read", () => {
    const bare = "---\nmist:\n  threads:\n    - comment: hand-written\n      author: S\n---\n\n" + A;
    expect(fileKey(bare)).toBe(fileKey(bare));
  });

  it("contentKey carries the length, so two versions must also be the same size to collide", () => {
    expect(contentKey(A)).toMatch(/^\d+:/);
    expect(contentKey(A)).not.toBe(contentKey(thread()));
  });
});
