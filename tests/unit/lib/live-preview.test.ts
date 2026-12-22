import { describe, it, expect } from "vitest";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { boxAt, editCaret, hideRanges, liveBlocks, livePreview } from "~/lib/cm-live-preview";

/** The caret an edit left at `pos`, as the shown stretch. */
const at = (pos: number) => ({ from: pos, to: pos });
import { parseBib } from "~/lib/citations";

/** The text each range hidden with nothing in its place covers, which is
 *  easier to read than offsets. */
function hidden(text: string, opts: Parameters<typeof hideRanges>[1] = {}): string[] {
  return hideRanges(text, opts)
    .filter((r) => !r.show)
    .map((r) => text.slice(r.from, r.to));
}

describe("live view hides the inline marks", () => {
  it("hides a heading's hashes and the space after them, as the line's prefix", () => {
    const text = "## Heading\n\nBody text.\n";
    const [r] = hideRanges(text);
    expect(text.slice(r.from, r.to)).toBe("## ");
    expect(r.prefix).toBe(true);
  });

  it("hides a closing hash run with the space before it, which is not a prefix", () => {
    const ranges = hideRanges("### Heading ###\n");
    expect(ranges.map((r) => [r.from, r.to, !!r.prefix])).toEqual([
      [0, 4, true],
      [11, 15, false],
    ]);
  });

  it("hides emphasis, strong, inline code and strikethrough marks", () => {
    const text = "A **bold** and _thin_ and `code` and ~~gone~~ word.\n";
    expect(hidden(text)).toEqual(["**", "**", "_", "_", "`", "`", "~~", "~~"]);
  });

  it("hides a link's brackets and URL as one run, leaving the text", () => {
    // The trailing run is ONE range: the caret must not be able to sit at a
    // boundary inside it, which would put typed text into the URL.
    expect(hidden("See [the plan](https://example.com/x) for detail.\n")).toEqual(["[", "](https://example.com/x)"]);
  });

  it("gives a link's words, and only those, the link colour", () => {
    const text = "See [the plan](https://example.com/x) and [the notes](https://example.com/n \"Notes\").\n";
    const links = hideRanges(text).filter((r) => r.show && "mark" in r.show);
    expect(links.map((r) => text.slice(r.from, r.to))).toEqual(["the plan", "the notes"]);
    expect(links.every((r) => (r.show as { mark: string }).mark === "cm-lp-link")).toBe(true);
  });

  it("shows an autolink's address as a link's words, without its angle brackets", () => {
    const text = "See <https://example.org/page/> or write to <name@example.org>.\n";
    expect(hidden(text)).toEqual(["<", ">", "<", ">"]);
    const links = hideRanges(text).filter((r) => r.show && "mark" in r.show);
    expect(links.map((r) => [text.slice(r.from, r.to), (r.show as { mark: string }).mark])).toEqual([
      ["https://example.org/page/", "cm-lp-link"],
      ["name@example.org", "cm-lp-link"],
    ]);
  });

  it("shows a bare address as a link's words, as GFM links it", () => {
    const text = "See https://example.org/page/, www.example.org or name@example.org.\n";
    expect(hidden(text)).toEqual([]);
    const links = hideRanges(text).filter((r) => r.show && "mark" in r.show);
    expect(links.map((r) => [text.slice(r.from, r.to), (r.show as { mark: string }).mark])).toEqual([
      ["https://example.org/page/", "cm-lp-link"],
      ["www.example.org", "cm-lp-link"],
      ["name@example.org", "cm-lp-link"],
    ]);
    expect(hidden("A `https://example.org/` here.\n")).toEqual(["`", "`"]);
    expect(hideRanges("[ref]: https://example.org/r\n")).toEqual([]);
  });

  it("keeps an address that is a link's words, and hides only the link's destination", () => {
    // The parser reads an address in a link's words as a URL too.
    const text = "A [https://example.org/s](https://example.org/s) and [see https://example.org/in](https://example.org/out).\n";
    expect(hidden(text)).toEqual(["[", "](https://example.org/s)", "[", "](https://example.org/out)"]);
    const links = hideRanges(text).filter((r) => r.show && "mark" in r.show);
    expect(links.map((r) => text.slice(r.from, r.to))).toEqual(["https://example.org/s", "see https://example.org/in"]);
    // A span's words are text, so an address in them is a link of its own.
    const span = "A [https://example.org/x]{.teal} here.\n";
    expect(hidden(span)).toEqual(["[", "]{.teal}"]);
    // An image's description is not shown at all: the picture is.
    const image = "![https://example.org/alt](pic.png)\n";
    expect(hideRanges(image).map((r) => [image.slice(r.from, r.to), r.show && "image" in r.show])).toEqual([
      ["![https://example.org/alt](pic.png)", true],
    ]);
  });

  it("leaves an autolink in code as typed, and an address that is not one", () => {
    expect(hidden("A `<https://example.org/>` here.\n")).toEqual(["`", "`"]);
    expect(hideRanges("```\n<https://example.org/>\n```\n").filter((r) => r.show && "mark" in r.show)).toEqual([]);
    // A link reference definition draws nothing on the page, so it shows as typed.
    expect(hideRanges("[ref]: <https://example.org/r>\n")).toEqual([]);
  });

  it("merges touching hidden marks into one range", () => {
    expect(hidden("A _**both**_ word.\n")).toEqual(["_**", "**_"]);
  });

  it("keeps a heading's prefix apart from a mark that follows it", () => {
    // Backspace at the start removes `## ` and must not take the `**` with it.
    const ranges = hideRanges("## **Bold** heading\n");
    expect(ranges.map((r) => [r.from, r.to, !!r.prefix])).toEqual([
      [0, 3, true],
      [3, 5, false],
      [9, 11, false],
    ]);
  });

  it("shows a bullet list's dash, and the space after it, as one bullet prefix", () => {
    const text = "- one\n- two\n\n1. first\n2. second\n";
    const marks = hideRanges(text);
    expect(marks.map((r) => text.slice(r.from, r.to))).toEqual(["- ", "- "]);
    expect(marks.every((r) => r.prefix && r.show && "bullet" in r.show)).toBe(true);
  });

  it("turns a task's box into a checkbox and keeps its state", () => {
    const text = "- [ ] open\n- [x] done\n";
    const tasks = hideRanges(text).filter((r) => r.show && "task" in r.show);
    expect(tasks.map((r) => text.slice(r.from, r.to))).toEqual(["- [ ] ", "- [x] "]);
    expect(tasks.map((r) => (r.show as { task: boolean }).task)).toEqual([false, true]);
  });

  it("hides a blockquote's markers as prefixes and styles the line", () => {
    const text = "> A quoted line.\n> A second one.\n";
    const marks = hideRanges(text);
    expect(hidden(text)).toEqual(["> ", "> "]);
    expect(marks.filter((r) => r.show && "line" in r.show).length).toBe(2);
  });

  it("colours a callout by its type and drops the [!tip] token with the >", () => {
    const text = "> [!tip] Worth knowing\n> The body of the tip.\n";
    const marks = hideRanges(text);
    const lines = marks.filter((r) => r.show && "line" in r.show);
    expect((lines[0].show as { line: string }).line).toContain("cm-lp-callout-tip");
    expect(marks.some((r) => r.prefix && text.slice(r.from, r.to) === "> [!tip] ")).toBe(true);
  });

  it("hides Pandoc attributes and a span's brackets", () => {
    expect(hidden("### Our approach {.rounded}\n")).toEqual(["### ", " {.rounded}".trim()]);
    expect(hidden("A [word]{.yellow .hl} here.\n")).toEqual(["[", "]{.yellow .hl}"]);
    // Its words are text, not a link: they keep the line's colour.
    expect(hideRanges("A [word]{.yellow} here.\n").filter((r) => r.show && "mark" in r.show)).toEqual([]);
  });

  it("keeps a bare [label]'s brackets, since the reader's page prints them, as text", () => {
    const text = "A mark[^1], a [!tip]-free line and an uncited [@key].\n";
    expect(hidden(text)).toEqual([]);
    // Not links, so they take the line's colour rather than the link colour.
    expect(hideRanges(text).filter((r) => r.show && "mark" in r.show)).toEqual([]);
  });

  it("hides an escape's backslash and inline HTML tags, and shows an entity as its character", () => {
    const text = "A \\* star, x<br>y, <span class=\"a\">kept</span> &amp; more\n";
    expect(hidden(text)).toEqual(["\\", "<br>", '<span class="a">', "</span>"]);
    const entity = hideRanges(text).find((r) => r.show && "text" in r.show);
    expect(entity?.show).toEqual({ text: { value: "&", cls: "" } });
  });

  it("draws a known icon shortcode as the icon and leaves anything else", () => {
    const text = "A :rocket: at 12:30 and :not-an-icon-name:\n";
    const icons = hideRanges(text).filter((r) => r.show && "icon" in r.show);
    expect(icons.map((r) => text.slice(r.from, r.to))).toEqual([":rocket:"]);
  });

  it("hides an Obsidian highlight's equals signs and marks the words", () => {
    const text = "A ==really== good point.\n";
    expect(hidden(text)).toEqual(["==", "=="]);
  });

  it("replaces an image with the picture", () => {
    const text = "![alt text](img/pic.png)\n";
    const [r] = hideRanges(text);
    expect(text.slice(r.from, r.to)).toBe(text.trim());
    expect(r.show).toEqual({ image: { alt: "alt text", src: "img/pic.png" } });
    expect(hideRanges("![](<img/a pic.png>)\n")[0].show).toEqual({ image: { alt: "", src: "img/a pic.png" } });
  });

  it("shows a wikilink's words, not its target", () => {
    const text = "See [[Some page|the words to show]] and [[Another page]].\n";
    expect(hidden(text)).toEqual(["[[Some page|", "]]", "[[", "]]"]);
  });

  it("shows a citation as its reference, and wins over the link brackets", () => {
    const bib = parseBib(
      "@article{powell2020causal,\n title = {Causal mapping},\n author = {Powell, Stephen and Copestake, James},\n year = {2020}\n}",
    );
    const text = "In brackets [@powell2020causal] and bare @powell2020causal here.\n";
    const cites = hideRanges(text, { bib }).filter((r) => r.show && "text" in r.show);
    expect(cites.map((c) => (c.show as { text: { value: string } }).text.value)).toEqual([
      "(Powell & Copestake 2020)",
      "Powell & Copestake (2020)",
    ]);
    expect(hidden(text, { bib })).toEqual([]);
  });

  it("treats marks inside code as code", () => {
    expect(hidden("Text.\n\n```py\n# not a heading **x**\n```\n\n## Real heading\n")).toEqual(["## "]);
    expect(hidden("A `{++x++} and **y**` here.\n")).toEqual(["`", "`"]);
  });

  it("hides nothing in a plain paragraph", () => {
    expect(hideRanges("Just a sentence with no marks at all.\n")).toEqual([]);
  });

  it("does not depend on the selection: there is none to give it", () => {
    // The old reveal rule took the selection; the rule now has no such input.
    expect(hideRanges.length).toBeLessThanOrEqual(2);
  });
});

describe("live view hides CriticMarkup delimiters", () => {
  it("hides an addition's and a deletion's braces and keeps their words", () => {
    expect(hidden("A {++new++} and {--old--} word.\n")).toEqual(["{++", "++}", "{--", "--}"]);
  });

  it("hides a substitution's braces and its arrow", () => {
    expect(hidden("A {~~old~>new~~} word.\n")).toEqual(["{~~", "~>", "~~}"]);
  });

  it("hides a highlight's braces and shows its comment as a marker", () => {
    const text = "A {==flagged==}{>>why?<<} point.\n";
    // The highlight's closer and the comment touch, but a marker is drawn, so
    // the two stay apart: the closer hides, the comment is the marker.
    expect(hidden(text)).toEqual(["{==", "==}"]);
    const noteRange = hideRanges(text).find((r) => r.show && "note" in r.show)!;
    expect(text.slice(noteRange.from, noteRange.to)).toBe("{>>why?<<}");
  });

  it("keeps a comment's words where they are its only copy", () => {
    expect(hidden("A note{>>check this<<} here.\n", { inlineComments: true })).toEqual(["{>>", "<<}"]);
  });

  it("shows a construct as written where an edit left the caret inside it", () => {
    // The toolbar's Insert leaves `{++++}` with the caret between the marks.
    const insert = "An {++++} insert and {++kept++} word.\n";
    expect(hidden(insert)).toEqual(["{++++}", "{++", "++}"]);
    expect(hidden(insert, { shown: at(6) })).toEqual(["{++", "++}"]);
    // `/span` leaves the caret in the attributes, after the bare dot.
    const span = "A [word]{.hl .} here.\n";
    expect(hidden(span)).toEqual(["[", "]{.hl .}"]);
    expect(hidden(span, { shown: at(14) })).toEqual(["["]);
    // At a hidden run's edge the caret is outside it, and nothing shows.
    expect(hidden(span, { shown: at(15) })).toEqual(["[", "]{.hl .}"]);
    // `/image` leaves the caret in the address: the markup shows, not the picture.
    const picture = "See ![alt](pic.png) now.\n";
    const drawn = (caret: number | null) => hideRanges(picture, { shown: caret == null ? null : at(caret) }).some((r) => !!r.show && "image" in r.show);
    expect(drawn(null)).toBe(true);
    expect(drawn(11)).toBe(false);
  });

  it("hides the marks inside a suggestion too, merged with its braces", () => {
    expect(hidden("A {++**bold** insert++} here.\n")).toEqual(["{++**", "**", "++}"]);
  });

  it("leaves the marks of a construct that crosses a suggestion's edge", () => {
    // The strong opens outside the addition and closes inside it: the two
    // grammars disagree, so its asterisks stay and only the braces go.
    expect(hidden("**bo{++ld** x++} y\n")).toEqual(["{++", "++}"]);
  });

  it("never hides inside a long suggestion only partly in the range decorated", () => {
    // The spans come from the whole text, so a closer far below still pairs.
    const text = `{++${"word ".repeat(200)}++}\n`;
    expect(hidden(text)).toEqual(["{++", "++}"]);
  });
});

describe("live view draws the blocks", () => {
  const blocks = (text: string) =>
    liveBlocks(text, markdownLanguage.parser.parse(text)).blocks.map((b) => [b.kind, text.slice(b.from, b.to)]);

  it("draws a table, a code block, a diagram and a rule, each over whole lines", () => {
    const text =
      "Intro.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```js\nlet x;\n```\n\n```mermaid\nflowchart LR\nA-->B\n```\n\n---\n\nEnd.\n";
    expect(blocks(text)).toEqual([
      ["table", "| a | b |\n| --- | --- |\n| 1 | 2 |"],
      ["code", "```js\nlet x;\n```"],
      ["mermaid", "```mermaid\nflowchart LR\nA-->B\n```"],
      ["rule", "---"],
    ]);
  });

  it("draws a fenced div and an SVG as parts, owning what is inside them", () => {
    const text = "::: {.card}\n| a |\n| - |\n:::\n\n<svg viewBox=\"0 0 1 1\">\n\n<rect/>\n</svg>\n\nAfter.\n";
    expect(blocks(text)).toEqual([
      ["part", "::: {.card}\n| a |\n| - |\n:::"],
      ["part", '<svg viewBox="0 0 1 1">\n\n<rect/>\n</svg>'],
    ]);
  });

  it("edits a box of prose in place: its fences hidden, its lines painted as the box", () => {
    const text = "Intro.\n\n::: {.panel .yellow .light}\n**Note** this.\n\n- a point\n:::\n\nAfter.\n";
    expect(blocks(text)).toEqual([
      ["hide", "::: {.panel .yellow .light}"],
      ["hide", ":::"],
    ]);
    const { boxes } = liveBlocks(text, markdownLanguage.parser.parse(text));
    expect(boxes).toHaveLength(1);
    expect(boxes[0].lines.map((l) => text.slice(l.from, text.indexOf("\n", l.from)))).toEqual(["**Note** this.", "", "- a point"]);
    expect(boxes[0].lines.map((l) => l.cls)).toEqual([
      "cm-lp-box cm-lp-box-bar cm-lp-box-first",
      "cm-lp-box cm-lp-box-bar",
      "cm-lp-box cm-lp-box-bar cm-lp-box-last",
    ]);
    expect(boxes[0].style).toContain("--box-fill:var(--c-yellow-pale)");
    expect(boxes[0].style).toContain("--box-bar:var(--c-yellow)");
  });

  it("offers a box's classes to the caret anywhere inside it (boxAt)", () => {
    const text = "Intro.\n\n::: {.panel .yellow .light}\n**Note** this.\n\n- a point\n:::\n\nAfter.\n";
    const { boxes } = liveBlocks(text, markdownLanguage.parser.parse(text));
    const h = boxAt(boxes, text, text.indexOf("a point") + 2);
    expect(h).toMatchObject({ kind: "style", address: ".panel .yellow .light", anchor: text.indexOf("**Note**") });
    expect(text.slice(h!.from, h!.to)).toBe("::: {.panel .yellow .light}");
    expect(text.slice(h!.addressFrom, h!.addressFrom + h!.address.length)).toBe(h!.address);
    expect(boxAt(boxes, text, text.indexOf("Intro"))).toBeNull();
    expect(boxAt(boxes, text, text.indexOf("After"))).toBeNull();
    // The bare form, `::: panel`, and a box that never closes.
    const bare = "::: panel\nText to the end";
    const b = liveBlocks(bare, markdownLanguage.parser.parse(bare)).boxes;
    expect(boxAt(b, bare, bare.length)).toMatchObject({ address: "panel", addressFrom: 4 });
  });

  it("still draws a div that is more than a box of prose", () => {
    const kinds = (text: string) => blocks(text).map((b) => b[0]);
    // a grid, a box holding a table, a box with a style of its own, a plain colour
    expect(kinds("::: {.cards}\n- a\n:::\n")).toEqual(["part"]);
    expect(kinds("::: {.panel}\n| a |\n| - |\n:::\n")).toEqual(["part"]);
    expect(kinds('::: {.panel style="width:50%"}\nText\n:::\n')).toEqual(["part"]);
    expect(kinds("::: {.yellow}\nText\n:::\n")).toEqual(["part"]);
    expect(kinds("::: {.bg-teal .solid}\nText\n:::\n")).toEqual(["hide", "hide"]);
  });

  it("shows a block as written where an edit left the caret inside it", () => {
    const parse = (t: string) => markdownLanguage.parser.parse(t);
    // `/panel` leaves the caret after the bare dot in the fence, to pick a colour.
    const panel = "::: {.panel .}\n\ncontent\n\n:::\n";
    expect(liveBlocks(panel, parse(panel)).blocks.map((b) => panel.slice(b.from, b.to))).toEqual(["::: {.panel .}", ":::"]);
    expect(liveBlocks(panel, parse(panel), at(13)).blocks.map((b) => panel.slice(b.from, b.to))).toEqual([":::"]);
    // A snippet's field inside a drawn div: the div shows as written.
    const cards = "::: {.cards}\n- a\n:::\n";
    expect(liveBlocks(cards, parse(cards), at(15)).blocks).toEqual([]);
    // At the block's edge the caret is outside it, and the div stays drawn.
    expect(liveBlocks(cards, parse(cards), at(0)).blocks).toHaveLength(1);
  });

  it("hides frontmatter, style blocks, HTML comments and the Garden's callout markers", () => {
    const text = "---\ntitle: x\n---\n\n<!-- a note -->\n\n<style>\n.a{}\n</style>\n\n--{.tip}\nThe tip.\n--\n\nText.\n";
    expect(blocks(text)).toEqual([
      ["hide", "---\ntitle: x\n---"],
      ["hide", "<!-- a note -->"],
      ["hide", "<style>\n.a{}\n</style>"],
      ["hide", "--{.tip}"],
      ["hide", "--"],
    ]);
  });

  it("draws every slide of a deck as a card, and hides what is between them", () => {
    const text = "---\nformat: revealjs\n---\n\n## One\n\nA.\n\n---\n\n## Two\n\n| a |\n| - |\n";
    const { deck } = liveBlocks(text, markdownLanguage.parser.parse(text));
    expect(deck).toBe(true);
    expect(blocks(text).map((b) => b[0])).toEqual(["hide", "slide", "hide", "slide"]);
  });
});

describe("the caret an edit leaves (editCaret)", () => {
  const start = () => EditorState.create({ doc: "Some text.\n", extensions: [livePreview()] });

  it("is the caret after an edit, and stays while the edits go on", () => {
    let s = start();
    expect(editCaret(s)).toBeNull();
    s = s.update({ changes: { from: 4, insert: " {++++}" }, selection: { anchor: 8 } }).state;
    expect(editCaret(s)).toBe(8);
    s = s.update({ changes: { from: 8, insert: "x" }, selection: { anchor: 9 }, userEvent: "input.type" }).state;
    expect(editCaret(s)).toBe(9);
  });

  it("goes when the keys or the mouse move the caret, or a jump places it", () => {
    const s = start().update({ changes: { from: 4, insert: " {++++}" }, selection: { anchor: 8 } }).state;
    expect(editCaret(s.update({ selection: { anchor: 2 }, userEvent: "select" }).state)).toBeNull();
    expect(editCaret(s.update({ selection: { anchor: 2 }, userEvent: "select.pointer" }).state)).toBeNull();
    // The outline, a comment card or a drawn block's click: a placement, not an edit.
    expect(editCaret(s.update({ selection: { anchor: 2 } }).state)).toBeNull();
  });
});

describe("Enter at a span's edge in Live view", () => {
  it("starts the new line after the span's hidden marks, not inside them", () => {
    const doc = "Try [phrase]{.word}\n";
    const s = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), livePreview()] });
    // Where End leaves the caret: before the hidden `]{.word}`.
    const pos = doc.indexOf("]");
    const after = s.update({ changes: { from: pos, insert: "\n" }, selection: { anchor: pos + 1 }, userEvent: "input" }).state;
    expect(after.doc.toString()).toBe("Try [phrase]{.word}\n\n");
    expect(after.selection.main.head).toBe(doc.indexOf("\n") + 1);
  });
});

describe("Edit here: a component shown as written in place", () => {
  const table = "Intro.\n\n| A | B |\n|---|---|\n| **x** | y |\n\nAfter.\n";
  const tableFrom = table.indexOf("| A");
  const tableTo = table.indexOf("\n\nAfter");

  it("draws the component again only outside the stretch shown", () => {
    const tree = markdownLanguage.parser.parse(table);
    expect(liveBlocks(table, tree).blocks.map((b) => b.kind)).toEqual(["table"]);
    expect(liveBlocks(table, tree, { from: tableFrom, to: tableTo }).blocks).toEqual([]);
    // Its cells' marks show too, as written.
    expect(hideRanges(table, { shown: { from: tableFrom, to: tableTo } }).filter((r) => !r.show)).toEqual([]);
  });
});

