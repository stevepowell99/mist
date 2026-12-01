import { describe, it, expect } from "vitest";
import { contentKey, fileKey, saveAction, upstreamAction } from "~/lib/room-sync";

const A = "# Notes\n\nfirst\n";
const B = "# Notes\n\nfirst\nroom edit\n";
const C = "# Notes\n\nfirst\noutside edit\n";
const none = new Set<string>();

/** A file with a `mist:` block, as gmist wrote comment threads until 1 December 2026. */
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

  it("frontmatter compares as written: a mist block rewritten outside is an outside edit", () => {
    const rewritten = thread().replace('color: "#f00"', "color: '#f00'");
    expect(upstreamAction({ room: thread(), base: thread(), drive: rewritten, seen: none })).toEqual({ kind: "adopt" });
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

  it("covers an inline comment, which is the body's own text", () => {
    expect(fileKey(A + "{>>Ann: q<<}")).not.toBe(fileKey(A + "{>>Ann: q<<}{>>Bob: r<<}"));
  });

  it("leaves out only the blank line after the frontmatter, which the room always writes", () => {
    expect(fileKey("---\ntitle: T\n---\n" + A)).toBe(fileKey("---\ntitle: T\n---\n\n" + A));
    expect(fileKey(thread({ created: "2026-12-01T09:00:00.000Z" }))).not.toBe(fileKey(thread()));
  });

  it("contentKey carries the length, so two versions must also be the same size to collide", () => {
    expect(contentKey(A)).toMatch(/^\d+:/);
    expect(contentKey(A)).not.toBe(contentKey(thread()));
  });
});
