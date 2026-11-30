import { describe, it, expect } from "vitest";
import { suggestEdit, type SuggestResult } from "~/lib/cm-suggest";
import { criticSpans, spanContentAt } from "~/lib/critic";

/** Apply a suggestEdit result to `doc` and return the resulting text + cursor,
 *  with the cursor shown as a `|` marker for readable assertions. */
function apply(doc: string, res: SuggestResult | null): string {
  if (!res) return "(null)";
  let text = doc;
  // offsets are in the original text, so apply from the end backwards
  for (const c of [...res.changes].sort((x, y) => y.from - x.from)) {
    text = text.slice(0, c.from) + c.insert + text.slice(c.to);
  }
  return text.slice(0, res.cursor) + "|" + text.slice(res.cursor);
}

describe("suggestEdit: insertion", () => {
  it("wraps a typed char in an addition", () => {
    expect(apply("", suggestEdit("", 0, 0, "a", false))).toBe("{++a|++}");
  });

  it("extends the addition when the cursor is already inside it", () => {
    // "{++a|++}", type 'b' at offset 4 (between content and close delimiter):
    // null lets the plain insert through, which extends the addition in place.
    expect(suggestEdit("{++a++}", 4, 4, "b", false)).toBeNull();
  });

  it("extends a preceding addition when typing right after it", () => {
    // cursor at the very end of "{++a++}" (offset 7)
    expect(apply("{++a++}", suggestEdit("{++a++}", 7, 7, "b", false))).toBe("{++ab|++}");
  });

  it("leaves plain text alone elsewhere (new wrapper)", () => {
    expect(apply("hello world", suggestEdit("hello world", 5, 5, "X", false))).toBe(
      "hello{++X|++} world",
    );
  });
});

/**
 * Live view hides the delimiters, so the caret at a span's edge can sit on
 * either side of a hidden `{++` or `--}` and both look the same. Typing at any
 * of those places must land in the span a reader would expect, and never put
 * one span inside another.
 */
describe("suggestEdit: typing beside hidden markup", () => {
  /** Every caret position from `from` to `to`, each typed into. */
  const each = (doc: string, from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => {
      const p = from + i;
      // Null means the plain insertion stands.
      return apply(doc, suggestEdit(doc, p, p, "X", false) ?? { changes: [{ from: p, to: p, insert: "X" }], cursor: p + 1 });
    });

  it("extends a following addition rather than adding a second one before it", () => {
    expect(apply("a {++bc++}", suggestEdit("a {++bc++}", 2, 2, "X", false))).toBe("a {++X|bc++}");
  });

  it("types at every edge of an addition into that addition", () => {
    // Before the opener, after it, before the closer, after it.
    const doc = "a {++bc++} d";
    expect(apply(doc, suggestEdit(doc, 2, 2, "X", false))).toBe("a {++X|bc++} d");
    expect(suggestEdit(doc, 5, 5, "X", false)).toBeNull(); // inside: extends plainly
    expect(suggestEdit(doc, 7, 7, "X", false)).toBeNull();
    expect(apply(doc, suggestEdit(doc, 10, 10, "X", false))).toBe("a {++bcX|++} d");
  });

  it("never types into struck text: before it from its start, after it otherwise", () => {
    const doc = "a {--bc--} d";
    // At the struck text's start, before the deletion.
    expect(apply(doc, suggestEdit(doc, 5, 5, "X", false))).toBe("a {++X|++}{--bc--} d");
    // In the middle and at the end, after it.
    expect(apply(doc, suggestEdit(doc, 6, 6, "X", false))).toBe("a {--bc--}{++X|++} d");
    expect(apply(doc, suggestEdit(doc, 7, 7, "X", false))).toBe("a {--bc--}{++X|++} d");
    // Inside a delimiter (source view), the nearer edge.
    expect(apply(doc, suggestEdit(doc, 3, 3, "X", false))).toBe("a {++X|++}{--bc--} d");
    expect(apply(doc, suggestEdit(doc, 8, 8, "X", false))).toBe("a {--bc--}{++X|++} d");
  });

  it("joins a replacement's new text when typing after its struck half", () => {
    const doc = "{--old--}{++new++}";
    expect(apply(doc, suggestEdit(doc, 6, 6, "X", false))).toBe("{--old--}{++X|new++}");
    expect(apply(doc, suggestEdit(doc, 9, 9, "X", false))).toBe("{--old--}{++X|new++}");
  });

  it("treats a substitution's new text as an addition", () => {
    const doc = "{~~old~>new~~}";
    expect(suggestEdit(doc, 8, 8, "X", false)).toBeNull();
    expect(suggestEdit(doc, 11, 11, "X", false)).toBeNull();
    // After its closer, the new text grows; inside the old text, likewise.
    expect(apply(doc, suggestEdit(doc, 14, 14, "X", false))).toBe("{~~old~>newX|~~}");
    expect(apply(doc, suggestEdit(doc, 4, 4, "X", false))).toBe("{~~old~>newX|~~}");
  });

  it("keeps a highlight and its comment together", () => {
    const doc = "a {==bc==}{>>note<<} d";
    // Typing in the highlighted words, or between the pair, goes after the pair.
    expect(apply(doc, suggestEdit(doc, 6, 6, "X", false))).toBe("a {==bc==}{>>note<<}{++X|++} d");
    expect(apply(doc, suggestEdit(doc, 10, 10, "X", false))).toBe("a {==bc==}{>>note<<}{++X|++} d");
    // From the highlight's start, before the pair.
    expect(apply(doc, suggestEdit(doc, 5, 5, "X", false))).toBe("a {++X|++}{==bc==}{>>note<<} d");
  });

  it("never nests: every result parses as separate spans", () => {
    for (const doc of ["a {--bc--} d", "a {==bc==}{>>n<<} d", "{~~o~>n~~}", "x {++ab++}{>>c<<} y"]) {
      for (const out of each(doc, 0, doc.length)) {
        const text = out.replace("|", "");
        const spans = criticSpans(text);
        // No span's content holds a delimiter: nothing was put inside anything.
        for (const s of spans) {
          expect(text.slice(s.contentFrom, s.contentTo)).not.toMatch(/\{\+\+|\+\+\}|\{--|--\}|\{==|==\}|\{>>|<<\}/);
        }
        expect(text.replace(/\{\+\+|\+\+\}|\{--|--\}|\{~~|~>|~~\}|\{==|==\}|\{>>|<<\}/g, "")).toContain("X");
      }
    }
  });
});

describe("suggestEdit: deletion", () => {
  it("wraps a backspaced char as a deletion, cursor before the markup", () => {
    // "abc", cursor after 'c' (offset 3), backspace deletes [2,3)
    expect(apply("abc", suggestEdit("abc", 2, 3, "", true))).toBe("ab|{--c--}");
  });

  it("wraps a forward-deleted char, cursor after the markup", () => {
    expect(apply("abc", suggestEdit("abc", 0, 1, "", false))).toBe("{--a--}|bc");
  });

  it("keeps the markup whole through repeated Backspace", () => {
    let doc = "hello world";
    let cursor = doc.length;
    for (let i = 0; i < 5; i++) {
      const res = suggestEdit(doc, cursor - 1, cursor, "", true)!;
      for (const c of [...res.changes].sort((a, b) => b.from - a.from)) {
        doc = doc.slice(0, c.from) + c.insert + doc.slice(c.to);
      }
      cursor = res.cursor;
    }
    expect(doc).toBe("hello {--world--}");
    expect(cursor).toBe(6);
  });

  it("keeps the markup whole through repeated Delete", () => {
    let doc = "hello world";
    let cursor = 0;
    for (let i = 0; i < 5; i++) {
      const res = suggestEdit(doc, cursor, cursor + 1, "", false)!;
      for (const c of [...res.changes].sort((a, b) => b.from - a.from)) {
        doc = doc.slice(0, c.from) + c.insert + doc.slice(c.to);
      }
      cursor = res.cursor;
    }
    expect(doc).toBe("{--hello--} world");
    expect(cursor).toBe(11);
  });

  it("never edits a deletion's delimiter", () => {
    // Backspace with the cursor just inside "{--": the press is on the "-".
    expect(suggestEdit("ab{--c--}", 4, 5, "", true)).toEqual({ changes: [], cursor: 2 });
    // Delete with the cursor just before "--}".
    expect(suggestEdit("ab{--c--}d", 6, 7, "", false)).toEqual({ changes: [], cursor: 9 });
  });

  it("aims a press on an addition's delimiter at the nearest character", () => {
    // Backspace straight after "{++ab++}" removes the addition's last character.
    expect(apply("x{++ab++}", suggestEdit("x{++ab++}", 8, 9, "", true))).toBe("x{++a|++}");
    // Delete straight before it removes its first character.
    expect(apply("x{++ab++}", suggestEdit("x{++ab++}", 1, 2, "", false))).toBe("x{++|b++}");
    // Backspace at the start of its content strikes the character ahead of it.
    expect(apply("x{++ab++}", suggestEdit("x{++ab++}", 3, 4, "", true))).toBe("|{--x--}{++ab++}");
  });

  it("merges with an adjacent preceding deletion", () => {
    // "a{--c--}" with cursor before the deletion at offset 1; backspace 'a' [0,1)
    expect(apply("a{--c--}", suggestEdit("a{--c--}", 0, 1, "", true))).toBe("|{--ac--}");
  });

  it("does a plain delete inside an addition", () => {
    // "{++abc++}", delete 'b' at [4,5): inside the addition content -> null (plain)
    expect(suggestEdit("{++abc++}", 4, 5, "", true)).toBeNull();
  });

  it("removes the whole wrapper when the last addition char is deleted", () => {
    // "{++a++}", delete the only content char 'a' at [3,4)
    expect(apply("{++a++}", suggestEdit("{++a++}", 3, 4, "", true))).toBe("|");
  });

  it("steps over an already-struck char instead of re-deleting", () => {
    // "{--c--}", backspace targeting content 'c' at [3,4)
    expect(suggestEdit("{--c--}", 3, 4, "", true)).toEqual({ changes: [], cursor: 0 });
  });

  it("strikes only the live text when a deleted selection crosses markup", () => {
    const doc = "one {--two--} three {++four++} five";
    // select from "one" to "five" inclusive
    expect(apply(doc, suggestEdit(doc, 0, doc.length, "", true))).toBe(
      "|{--one --}{--two--}{-- three --}{++four++}{-- five--}",
    );
    // a selection that starts in plain text and ends inside the deletion
    expect(apply(doc, suggestEdit(doc, 2, 9, "", false))).toBe("on{--e --}{--two--}| three {++four++} five");
    // across a comment and its highlight
    const c = "a {==b==}{>>n<<} c";
    expect(apply(c, suggestEdit(c, 0, c.length, "", true))).toBe("|{--a --}{==b==}{>>n<<}{-- c--}");
  });

  it("puts a replacement after the range when it crosses markup", () => {
    const doc = "one {--two--} three";
    expect(apply(doc, suggestEdit(doc, 0, doc.length, "X", true))).toBe("{--one --}{--two--}{-- three--}{++X|++}");
  });

  it("wraps a deleted selection of plain text", () => {
    expect(apply("hello world", suggestEdit("hello world", 0, 5, "", true))).toBe(
      "|{--hello--} world",
    );
  });
});

describe("suggestEdit: replace selection", () => {
  it("strikes the old text and adds the new", () => {
    expect(apply("cat", suggestEdit("cat", 0, 3, "dog", false))).toBe("{--cat--}{++dog|++}");
  });

  it("replaces plainly inside an addition", () => {
    expect(suggestEdit("{++cat++}", 3, 6, "dog", false)).toBeNull();
  });
});

describe("suggestEdit: paste guard", () => {
  it("does not re-wrap a payload that already has CriticMarkup", () => {
    expect(suggestEdit("x", 1, 1, "{++already++}", false)).toBeNull();
  });
});

describe("criticSpans", () => {
  it("parses all five span types with correct offsets", () => {
    const text = "{++add++} {--del--} {==hi==} {>>note<<} {~~old~>new~~}";
    const spans = criticSpans(text);
    expect(spans.map((s) => s.type)).toEqual([
      "addition",
      "deletion",
      "highlight",
      "comment",
      "substitution",
    ]);
    const add = spans[0];
    expect(text.slice(add.contentFrom, add.contentTo)).toBe("add");
    const sub = spans[4];
    expect(text.slice(sub.contentFrom, sub.sep!.from)).toBe("old");
    expect(text.slice(sub.sep!.to, sub.contentTo)).toBe("new");
  });

  it("finds the span whose content contains a position", () => {
    const spans = criticSpans("{++abc++}");
    expect(spanContentAt(spans, 4)?.type).toBe("addition");
    expect(spanContentAt(spans, 0)).toBeNull();
  });
});
