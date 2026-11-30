import { describe, it, expect } from "vitest";
import { bodyKey, saveAction, upstreamAction } from "~/lib/room-sync";

const A = "# Notes\n\nfirst\n";
const B = "# Notes\n\nfirst\nroom edit\n";
const C = "# Notes\n\nfirst\noutside edit\n";
const none = new Set<string>();

describe("upstreamAction: what a room does about Drive's text", () => {
  it("Drive still holds the baseline's body: current, whatever the room holds", () => {
    expect(upstreamAction({ room: B, base: A, drive: A, seen: none })).toEqual({ kind: "current" });
  });

  it("compares bodies, so a frontmatter rewrite of the baseline is still current", () => {
    const fm = "---\ntitle: x\nmist:\n  threads: []\n---\n";
    expect(upstreamAction({ room: A, base: A, drive: fm + A, seen: none })).toEqual({ kind: "current" });
  });

  it("Drive changed to exactly the room's body: re-anchor", () => {
    expect(upstreamAction({ room: B, base: A, drive: B, seen: none })).toEqual({ kind: "matches-room" });
  });

  it("Drive changed and the room is clean: adopt", () => {
    expect(upstreamAction({ room: A, base: A, drive: C, seen: none })).toEqual({ kind: "adopt" });
  });

  it("Drive changed and the room changed too: ask, both", () => {
    expect(upstreamAction({ room: B, base: A, drive: C, seen: none })).toEqual({ kind: "ask", reason: "both" });
  });

  it("a room with no baseline counts as having edits", () => {
    expect(upstreamAction({ room: A, base: null, drive: C, seen: none })).toEqual({ kind: "ask", reason: "both" });
  });

  it("a clean room asks rather than going back to a body it has saved or adopted", () => {
    expect(upstreamAction({ room: B, base: B, drive: A, seen: new Set([bodyKey(A)]) })).toEqual({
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
  it("writes while Drive holds the baseline's body", () => {
    expect(saveAction({ pending: B, base: A, drive: A, seen: none })).toEqual({ kind: "write" });
  });

  it("writes when Drive already holds the pending body", () => {
    expect(saveAction({ pending: B, base: A, drive: B, seen: none })).toEqual({ kind: "write" });
  });

  it("refuses when Drive moved on to text the room has not seen", () => {
    expect(saveAction({ pending: B, base: A, drive: C, seen: none })).toEqual({ kind: "ask", reason: "both" });
  });

  it("refuses, as a revert, when Drive went back to a body the room had saved", () => {
    expect(saveAction({ pending: C, base: B, drive: A, seen: new Set([bodyKey(A), bodyKey(B)]) })).toEqual({
      kind: "ask",
      reason: "reverted",
    });
  });

  it("refuses without a baseline unless Drive holds the pending body", () => {
    expect(saveAction({ pending: B, base: null, drive: A, seen: none })).toEqual({ kind: "ask", reason: "both" });
    expect(saveAction({ pending: B, base: null, drive: B, seen: none })).toEqual({ kind: "write" });
  });
});

describe("bodyKey", () => {
  it("ignores frontmatter and tells bodies apart", () => {
    expect(bodyKey("---\na: 1\n---\n" + A)).toBe(bodyKey(A));
    expect(bodyKey(A)).not.toBe(bodyKey(B));
  });
});
