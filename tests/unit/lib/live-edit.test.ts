import { describe, it, expect } from "vitest";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { hideRanges, liveBlocks } from "~/lib/cm-live-preview";
import {
  backspaceAt,
  breakOutside,
  copyText,
  deepenHeading,
  deleteForwardAt,
  hiddenAt,
  keepMarks,
  safeInsert,
  snapCaret,
  type LiveEdit,
  type LiveModel,
} from "~/lib/live-edit";
import { parseBib, type BibLibrary } from "~/lib/citations";

/**
 * Live view hides every mark and draws every block, so the keys must act on
 * what a reader sees. Each case writes the caret as `|` in the text.
 */

const parse = (text: string) => markdownLanguage.parser.parse(text);

function model(text: string): LiveModel {
  return { text, hides: hideRanges(text), blocks: liveBlocks(text, parse(text)).blocks };
}

/** Split "ab|c" into the text and the caret position. */
function caret(marked: string): { text: string; pos: number } {
  const pos = marked.indexOf("|");
  return { text: marked.slice(0, pos) + marked.slice(pos + 1), pos };
}

/** Apply an edit and show the result with the caret as `|`. */
function show(text: string, edit: LiveEdit | null): string {
  if (!edit) return "(nothing)";
  let out = text;
  const cursor = edit.cursor;
  for (const c of [...edit.changes].sort((a, b) => b.from - a.from)) {
    out = out.slice(0, c.from) + (c.insert ?? "") + out.slice(c.to);
  }
  return out.slice(0, cursor) + "|" + out.slice(cursor);
}

const back = (marked: string, suggest = false) => {
  const { text, pos } = caret(marked);
  return show(text, backspaceAt(model(text), pos, suggest));
};
const fwd = (marked: string, suggest = false) => {
  const { text, pos } = caret(marked);
  return show(text, deleteForwardAt(model(text), pos, suggest));
};

/** A deletion of [from, to) in edit mode, through `keepMarks`, as the result text. */
function del(text: string, from: number, to: number, insert = ""): string {
  const { ranges, insertAt } = keepMarks(text, parse(text), from, to, insert.length > 0);
  let out = text;
  const changes = [...ranges.map((r) => ({ ...r, insert: "" })), ...(insert ? [{ from: insertAt, to: insertAt, insert }] : [])];
  for (const c of changes.sort((a, b) => b.from - a.from || b.to - a.to)) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
}

describe("Backspace and Delete act on what a reader sees", () => {
  it("deletes the visible letter before a hidden closing mark, not the mark", () => {
    expect(back("A **bold**| word")).toBe("A **bol|** word");
    expect(back("A **bold|** word")).toBe("A **bol|** word");
  });

  it("deletes the letter before a link from just after its hidden URL", () => {
    expect(back("See [plan](https://x.org)| now")).toBe("See [pla|](https://x.org) now");
  });

  it("deletes forward past a hidden opening mark, the caret staying put", () => {
    expect(fwd("A |**bold** word")).toBe("A |**old** word");
    expect(fwd("A |[plan](u) x")).toBe("A |[lan](u) x");
  });

  it("steps over hidden CriticMarkup braces to the letter beside them", () => {
    expect(back("x {++ab++}| y")).toBe("x {++a|++} y");
    expect(fwd("x |{--ab--} y")).toBe("x |{--b--} y");
  });

  it("never deletes a comment's marker", () => {
    // The comment is skipped, and the letter before it goes.
    expect(back("Text{>>a note<<}| more")).toBe("Tex|{>>a note<<} more");
  });

  it("deletes a picture, an icon or an entity whole", () => {
    expect(back("A ![x](p.png)| b")).toBe("A | b");
    expect(back("A :rocket:| b")).toBe("A | b");
    expect(fwd("A |&amp; b")).toBe("A | b");
  });

  it("takes one level off a heading at its start, and # adds one", () => {
    expect(back("Para\n\n### |Titre\n")).toBe("Para\n\n## |Titre\n");
    expect(back("> ## |Titre\n")).toBe("> # |Titre\n");
    const deeper = (marked: string) => {
      const { text, pos } = caret(marked);
      return show(text, deepenHeading(model(text), pos));
    };
    expect(deeper("## |Titre\n")).toBe("### |Titre\n");
    expect(deeper("> ## |Titre\n")).toBe("> ### |Titre\n");
    expect(deeper("###### |Titre\n")).toBe("###### |Titre\n");
    expect(deeper("## Ti|tre\n")).toBe("(nothing)");
    expect(deeper("- |item\n")).toBe("(nothing)");
  });

  it("at the start of a level 1 heading, quote or list item removes its hidden prefix", () => {
    expect(back("Para\n\n# |Heading\n")).toBe("Para\n\n|Heading\n");
    expect(back("> |Quoted\n")).toBe("|Quoted\n");
    expect(back("- one\n- |two\n")).toBe("- one\n|two\n");
    expect(back("- [ ] |task\n")).toBe("|task\n");
    // Only the prefix: a bold mark straight after it stays.
    expect(back("# |**Bold** heading\n")).toBe("|**Bold** heading\n");
  });

  it("in suggest mode, at a prefix, steps to the line above instead", () => {
    expect(back("Para\n## |Heading\n", true)).toBe("Para|\n## Heading\n");
  });

  it("joins a plain line onto the one above", () => {
    expect(back("One\n|Two\n")).toBe("One|Two\n");
    expect(fwd("One|\nTwo\n")).toBe("One|Two\n");
  });

  it("with Delete at a line's end, takes the next line's prefix with the newline", () => {
    expect(fwd("One|\n## Two\n")).toBe("One|Two\n");
    expect(fwd("One|\n## Two\n", true)).toBe("One\n## |Two\n");
  });

  it("never joins a line onto a drawn block, or brings one up against it", () => {
    const table = "| a |\n| - |\n";
    expect(back(`${table}|After.\n`)).toBe("(nothing)");
    // The blank line after a table keeps the next paragraph out of the table.
    expect(back(`${table}\n|After.\n`)).toBe("(nothing)");
    expect(fwd(`Before.|\n\n${table}`)).toBe("(nothing)");
    // An ordinary blank line between paragraphs goes as usual.
    expect(back("One\n\n|Two\n")).toBe("One\n|Two\n");
  });

  it("does nothing at the very start", () => {
    expect(back("|Text")).toBe("(nothing)");
    expect(back("# |Text").replace("|", "")).toBe("Text");
  });
});

describe("deleting a selection in edit mode keeps the marks it cuts into", () => {
  it("deleting the last letter of a bold word leaves no empty ****", () => {
    expect(del("A **b** c", 4, 5)).toBe("A  c");
    expect(del("A `x` c", 3, 4)).toBe("A  c");
    expect(del("A [t](u) c", 3, 4)).toBe("A  c");
  });

  it("keeps the closing mark of a span the selection starts inside", () => {
    // "ld w" selected out of "A **bold** word": the ** after "ld" stays.
    expect(del("A **bold** word", 6, 12)).toBe("A **bo**ord");
  });

  it("keeps the opening mark of a span the selection ends inside", () => {
    // "word bo" selected: the ** before "bo" stays.
    expect(del("A word **bold** x", 2, 11)).toBe("A **ld** x");
  });

  it("deletes a span whole when the selection covers it", () => {
    expect(del("A **bold** word", 2, 10)).toBe("A  word");
  });

  it("types a replacement inside the span it replaces", () => {
    expect(del("A **bold** word", 4, 8, "X")).toBe("A **X** word");
    expect(del("A **bold** word", 6, 13, "X")).toBe("A **boX**rd");
  });

  it("does the same for CriticMarkup braces", () => {
    expect(del("A {++new++} x", 6, 12)).toBe("A {++n++}x");
    expect(del("A {++n++} x", 5, 6)).toBe("A  x");
  });

  it("does the same for an autolink's angle brackets", () => {
    const text = "See <https://example.org/x> now";
    // "x> n" selected: the hidden > stays, so the address is still a link.
    expect(del(text, text.indexOf("x>"), text.indexOf("ow"))).toBe("See <https://example.org/>ow");
    // The whole address deleted takes its brackets; typed over, it is the new address.
    expect(del(text, 5, text.indexOf(">"))).toBe("See  now");
    expect(del(text, 5, text.indexOf(">"), "https://example.org/y")).toBe("See <https://example.org/y> now");
  });
});

describe("the caret never rests where typing would show markdown", () => {
  it("lands after a line's hidden prefix, never before it", () => {
    const { text, pos } = caret("Para\n|## Heading\n");
    expect(snapCaret(model(text), pos, true)).toBe(text.indexOf("Heading"));
    const list = caret("x\n|- item\n");
    expect(snapCaret(model(list.text), list.pos, false)).toBe(list.text.indexOf("item"));
  });

  it("moves out of a drawn block the way it was going", () => {
    const text = "Before.\n\n| a |\n| - |\n\nAfter.\n";
    const m = model(text);
    const inTable = text.indexOf("| a");
    expect(snapCaret(m, inTable, true)).toBe(text.indexOf("| - |") + 6); // the blank line after
    expect(snapCaret(m, inTable, false)).toBe(text.indexOf("| a") - 1); // the blank line before
  });

  it("leaves a caret alone where there is nowhere else", () => {
    const text = "| a |\n| - |";
    expect(snapCaret(model(text), 2, true)).toBe(2);
  });
});

describe("typing next to a drawn block", () => {
  const table = "| a |\n| - |\n";

  it("never types into a block", () => {
    const text = `x\n\n${table}`;
    expect(safeInsert(model(text), text.indexOf("| a"), text.indexOf("| a"), "X")).toBe("drop");
    expect(safeInsert(model(text), text.indexOf("a |"), text.indexOf("a |") + 1, "")).toBe("drop");
  });

  it("keeps the blank line that separates a block from what is typed", () => {
    const text = `${table}\nAfter.\n`;
    const blank = table.length;
    expect(safeInsert(model(text), blank, blank, "X")).toEqual({ from: blank, to: blank, insert: "\nX", cursor: blank + 2 });
    const before = `Before.\n\n${table}`;
    const gap = "Before.\n".length;
    expect(safeInsert(model(before), gap, gap, "X")).toEqual({ from: gap, to: gap, insert: "X\n", cursor: gap + 1 });
  });

  it("puts typing at a line's start after its hidden prefix", () => {
    const text = "## Heading\n";
    expect(safeInsert(model(text), 0, 0, "X")).toEqual({ from: 3, to: 3, insert: "X", cursor: 4 });
  });

  it("lets ordinary typing through", () => {
    expect(safeInsert(model("Some text.\n"), 4, 4, "X")).toBeNull();
  });

  it("allows deleting a block whole", () => {
    const text = `x\n\n${table}\ny\n`;
    const from = text.indexOf("| a");
    expect(safeInsert(model(text), from - 1, from + table.length, "")).toBeNull();
  });
});

describe("a copy closes the spans it cuts into", () => {
  const copy = (text: string, from: number, to: number) => copyText(text, parse(text), from, to);

  it("copies part of a bold word as bold", () => {
    const text = "A **bold** word";
    expect(copy(text, 5, 13)).toBe("**old** wo");
    expect(copy(text, 0, 6)).toBe("A **bo**");
  });

  it("copies part of a link's words as the link", () => {
    expect(copy("See [the plan](u) now", 9, 21)).toBe("[plan](u) now");
  });

  it("copies a whole span as it is", () => {
    expect(copy("A **bold** word", 2, 10)).toBe("**bold**");
  });

  it("leaves out the braces of a suggestion it cuts into", () => {
    expect(copy("A {++new++} x", 6, 13)).toBe("ew x");
    expect(copy("A {++new++} x", 0, 13)).toBe("A {++new++} x");
  });

  it("copies part of an autolink's address as plain text, and the whole autolink as it is", () => {
    const text = "See <https://example.org/x> now";
    expect(copy(text, text.indexOf("example"), text.indexOf("/x"))).toBe("example.org");
    expect(copy(text, 0, text.indexOf(".org"))).toBe("See https://example");
    expect(copy(text, 4, text.indexOf(" now"))).toBe("<https://example.org/x>");
  });
});

describe("what is hidden under the caret (hiddenAt)", () => {
  /** The kind and the address the tooltip shows, with the caret at `‸` (a
   *  wikilink holds a `|` of its own). */
  const under = (marked: string, bib?: BibLibrary) => {
    const pos = marked.indexOf("‸");
    const text = marked.replace("‸", "");
    const h = hiddenAt(text, parse(text), pos, bib);
    if (!h) return null;
    // The address is what Edit selects, so it must be the text at addressFrom.
    expect(text.slice(h.addressFrom, h.addressFrom + h.address.length)).toBe(h.address);
    return { kind: h.kind, address: h.address, shown: text.slice(h.from, h.to), ...(h.href ? { href: h.href } : {}) };
  };

  it("finds a link and its address, inside any angle brackets", () => {
    expect(under("See [the pl‸an](https://example.com/x) now.")).toEqual({
      kind: "link",
      address: "https://example.com/x",
      shown: "[the plan](https://example.com/x)",
      href: "https://example.com/x",
    });
    expect(under("S‸ee [the plan](https://example.com/x) now.")).toBeNull();
    expect(under("See [x‸](<a b.md>) now.")?.address).toBe("a b.md");
  });

  it("finds an autolink, in or against it, with its address to follow", () => {
    expect(under("See <https://exa‸mple.org/x> now.")).toEqual({
      kind: "link",
      address: "https://example.org/x",
      shown: "<https://example.org/x>",
      href: "https://example.org/x",
    });
    expect(under("See <https://example.org/x>‸ now.")?.address).toBe("https://example.org/x");
    // An email address goes to mail, as the rendered page links it.
    expect(under("Write to <name@exa‸mple.org>.")).toEqual({
      kind: "link",
      address: "name@example.org",
      shown: "<name@example.org>",
      href: "mailto:name@example.org",
    });
    expect(under("S‸ee <https://example.org/x> now.")).toBeNull();
    expect(under("A `<https://exa‸mple.org/>` here.")).toBeNull();
  });

  it("finds a bare address, with where the rendered page sends it", () => {
    expect(under("See https://exa‸mple.org/x, now.")).toEqual({
      kind: "link",
      address: "https://example.org/x",
      shown: "https://example.org/x",
      href: "https://example.org/x",
    });
    expect(under("Go to www.exa‸mple.org now.")?.href).toBe("http://www.example.org");
    expect(under("Write to name@exa‸mple.org.")?.href).toBe("mailto:name@example.org");
    // In a link's words, the link's own destination.
    expect(under("See [https://exa‸mple.org/s](https://example.org/t) now.")).toEqual({
      kind: "link",
      address: "https://example.org/t",
      shown: "[https://example.org/s](https://example.org/t)",
      href: "https://example.org/t",
    });
    expect(under("A `https://exa‸mple.org/` here.")).toBeNull();
  });

  it("finds a wikilink and its target, with or without an alias, and a ((id)) its Garden page", () => {
    const target = "882 Granularity, chunking ((granularity))";
    expect(under(`In [[${target}|an ex‸ample from our paper]], and more.`)).toEqual({
      kind: "wiki",
      address: target,
      shown: `[[${target}|an example from our paper]]`,
      href: "https://garden.causalmap.app/granularity/",
    });
    expect(under("A [[Pl‸ain page]].")).toEqual({ kind: "wiki", address: "Plain page", shown: "[[Plain page]]" });
    expect(under("In‸ [[Plain page]].")).toBeNull();
    expect(under("`[[not a ‸link]]`")).toBeNull();
  });

  it("finds a citation against the caret, with the library only", () => {
    const bib = parseBib("@article{powell2020causal,\n title = {Causal mapping},\n author = {Powell, Stephen},\n year = {2020}\n}");
    expect(under("As shown [@powell2020causal]‸ here.", bib)).toEqual({
      kind: "cite",
      address: "@powell2020causal",
      shown: "[@powell2020causal]",
    });
    expect(under("As ‸@powell2020causal shows.", bib)?.address).toBe("@powell2020causal");
    expect(under("As shown [@powell2020causal]‸ here.")).toBeNull();
  });

  it("finds a style: a span's classes, or an attribute block against the caret", () => {
    expect(under("A [tea‸l words]{.teal .bold} here.")).toEqual({
      kind: "style",
      address: ".teal .bold",
      shown: "[teal words]{.teal .bold}",
    });
    expect(under("## A heading {.dark}‸")).toEqual({ kind: "style", address: ".dark", shown: "{.dark}" });
    expect(under("![](pic.png){width=50%}‸")?.address).toBe("width=50%");
    expect(under("## A hea‸ding {.dark}")).toBeNull();
    expect(under("`code {.x}‸`")).toBeNull();
  });
});

describe("a line break at a span's edge (breakOutside)", () => {
  /** Where a break typed at `|` lands, shown as `|` in the text. */
  const at = (marked: string) => {
    const { text, pos } = caret(marked);
    const p = breakOutside(model(text), parse(text), pos);
    return text.slice(0, p) + "|" + text.slice(p);
  };

  it("goes after the hidden marks that close a span", () => {
    // End on a line ending in a span stops before its hidden `]{.word}`.
    expect(at("Try [phrase|]{.word}")).toBe("Try [phrase]{.word}|");
    expect(at("See [the site|](https://example.com)")).toBe("See [the site](https://example.com)|");
    expect(at("A **bold|** word")).toBe("A **bold**| word");
    expect(at("An {++added|++} end")).toBe("An {++added++}| end");
  });

  it("goes before the hidden marks that open one", () => {
    expect(at("[|the site](https://example.com) and more")).toBe("|[the site](https://example.com) and more");
    expect(at("A **|bold** word")).toBe("A |**bold** word");
  });

  it("leaves nested spans together", () => {
    expect(at("A **[link|](u)** end")).toBe("A **[link](u)**| end");
  });

  it("goes after an autolink's hidden closing bracket", () => {
    expect(at("See <https://example.org/x|> now")).toBe("See <https://example.org/x>| now");
    expect(at("See <|https://example.org/x> now")).toBe("See |<https://example.org/x> now");
  });

  it("stays between a span's words, outside a span, and where the marks show", () => {
    expect(at("A **bo|ld** word")).toBe("A **bo|ld** word");
    expect(at("A **bold**| word")).toBe("A **bold**| word");
    // A bare `[words]` keeps its brackets in view, so the caret is where it is drawn.
    expect(at("A [note|] here")).toBe("A [note|] here");
  });
});
