// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { outlineOpensUnasked, rememberOutline } from "~/lib/outline-open";

beforeEach(() => localStorage.clear());

const doc = (n: number) => Array.from({ length: n }, (_, i) => `## Part ${i + 1}\n\nText.\n`).join("\n");
const deck = (n: number) => `---\nformat: revealjs\n---\n\n${doc(n)}`;

describe("the outline opening by itself", () => {
  it("opens for a document or a deck with three entries or more, on a wide screen", () => {
    expect(outlineOpensUnasked(doc(3), false, true)).toBe(true);
    expect(outlineOpensUnasked(deck(3), true, true)).toBe(true);
    expect(outlineOpensUnasked(doc(2), false, true)).toBe(false);
    expect(outlineOpensUnasked(doc(5), false, false)).toBe(false);
  });

  it("follows the reader's own last choice, kept apart for decks and documents", () => {
    rememberOutline(true, false);
    expect(outlineOpensUnasked(deck(5), true, true)).toBe(false);
    expect(outlineOpensUnasked(doc(5), false, true)).toBe(true);
    rememberOutline(false, true);
    expect(outlineOpensUnasked(doc(1), false, true)).toBe(true);
  });
});
