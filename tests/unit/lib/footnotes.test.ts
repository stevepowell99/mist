// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { followLink } from "~/lib/external-links";
import { convertFootnotes, markNotes, noteKey, noteNumbers, scanNotes } from "~/lib/footnotes";
import { renderDocumentHtml } from "~/lib/render-document";
import { anchoredBlock } from "~/lib/source-anchors";
import { FOOTNOTE_PAPER as PAPER } from "../../fixtures/footnotes";

const ctx = { origin: "https://x.test", drive: null, driveToken: null } as never;

function dom(text: string, critic: "suggestions" | "final" | "original" = "suggestions"): HTMLElement {
  const el = document.createElement("div");
  el.className = "preview";
  el.innerHTML = renderDocumentHtml(text, { ...(ctx as object), critic } as never);
  return el;
}
const texts = (el: Element, selector: string) => [...el.querySelectorAll(selector)].map((x) => x.textContent);

describe("the footnote scan", () => {
  it("numbers the notes in the order the text first refers to them", () => {
    const notes = scanNotes(PAPER);
    expect(notes.count).toBe(6);
    expect([...noteNumbers(notes)]).toEqual([
      ["open-format", 1],
      ["github", 2],
      ["quip-health", 3],
      ["mecc-plain", 4],
      ["ai-at-work", 5],
      ["added", 6],
    ]);
  });

  it("gives every reference its note's number, a repeat the same one, and an undefined one none", () => {
    const refs = scanNotes(PAPER).refs.map((r) => [PAPER.slice(r.from, r.to), r.n]);
    expect(refs).toEqual([
      ["[^open-format]", 1],
      ["[^github]", 2],
      ["[^quip-health]", 3],
      ["[^mecc-plain]", 4],
      ["[^ai-at-work]", 5],
      ["[^added]", 6],
      ["[^open-format]", 1],
      ["[^nowhere]", null],
    ]);
  });

  it("reads a definition as whole lines, its label apart from its words", () => {
    const defs = scanNotes(PAPER).defs;
    const github = defs.find((d) => d.name === "github")!;
    expect(PAPER.slice(github.from, github.to)).toBe("[^github]: <https://example.org/plugins>");
    expect(PAPER.slice(github.label.from, github.label.to)).toBe("[^github]: ");
    // Behind the CriticMarkup that opens its line, as a heading is.
    const added = defs.find((d) => d.name === "added")!;
    expect(PAPER.slice(added.from, added.to)).toBe("{++[^added]: The note the reviewer added.++}");
    expect(PAPER.slice(added.label.from, added.label.to)).toBe("[^added]: ");
    expect(defs.find((d) => d.name === "unused")!.n).toBeNull();
  });

  it("takes the lines that continue a definition's paragraph, and a definition straight after one", () => {
    const text = "Text.[^a][^b]\n\n[^a]: First line\nand its second.\n[^b]: Another.\n\nMore.\n";
    const defs = scanNotes(text).defs.map((d) => [text.slice(d.from, d.to), d.n]);
    expect(defs).toEqual([
      ["[^a]: First line\nand its second.", 1],
      ["[^b]: Another.", 2],
    ]);
  });

  it("does not read a definition part-way down a paragraph, as Pandoc does not", () => {
    const text = "A paragraph.[^tight]\n[^tight]: Written on the very next line.\n";
    const notes = scanNotes(text);
    expect(notes.defs).toEqual([]);
    expect(notes.refs.map((r) => r.n)).toEqual([null, null]);
  });

  it("finds nothing in code, in a comment, or in a name with a space", () => {
    const text =
      "Code `[^a]` and a comment{>>see [^a]<<} and [^two words].\n\n```\n[^a]: not a note\n```\n\n[^a]: A note.\n";
    const notes = scanNotes(text);
    expect(notes.refs).toEqual([]);
    expect(notes.defs.map((d) => [d.name, d.n])).toEqual([["a", null]]);
  });

  it("keeps the first definition of a name and leaves a later one as typed", () => {
    const text = "Text.[^a]\n\n[^a]: The first.\n\n[^a]: The second.\n";
    expect(scanNotes(text).defs.map((d) => d.n)).toEqual([1, null]);
  });

  it("numbers nothing from a reference inside a note, though it is drawn", () => {
    const text = "Text.[^a]\n\n[^a]: See also.[^b]\n\n[^b]: Only a note refers here.\n\n[^c]: And see.[^a]\n";
    const notes = scanNotes(text);
    expect(notes.count).toBe(1);
    expect(notes.refs.map((r) => [r.name, r.n])).toEqual([
      ["a", 1],
      ["b", null],
      ["a", 1],
    ]);
  });

  describe("in Final and Original", () => {
    it("numbers the notes of the text the view shows, with positions in the text as written", () => {
      const final = scanNotes(PAPER, "final");
      expect(final.count).toBe(6);
      const original = scanNotes(PAPER, "original");
      expect(original.count).toBe(5);
      expect(original.refs.some((r) => r.name === "added")).toBe(false);
      expect(original.defs.some((d) => d.name === "added")).toBe(false);
      // A definition inside an addition is again the whole line as written.
      const added = final.defs.find((d) => d.name === "added")!;
      expect(PAPER.slice(added.from, added.to)).toBe("{++[^added]: The note the reviewer added.++}");
      expect(PAPER.slice(added.label.from, added.label.to)).toBe("[^added]: ");
    });

    it("leaves out a reference a deletion holds, so the later numbers move up", () => {
      const text = "One{--[^a]--} two[^b] three[^a].\n\n[^a]: A.\n\n[^b]: B.\n";
      expect([...noteNumbers(scanNotes(text))]).toEqual([["a", 1], ["b", 2]]);
      expect([...noteNumbers(scanNotes(text, "original"))]).toEqual([["a", 1], ["b", 2]]);
      expect([...noteNumbers(scanNotes(text, "final"))]).toEqual([["a", 2], ["b", 1]]);
    });
  });
});

describe("a document's rendered page", () => {
  it("draws a superscript number at each reference, linked to its note", () => {
    const el = dom(PAPER);
    expect(texts(el, "sup.footnote-ref a")).toEqual(["1", "2", "3", "4", "5", "6", "1"]);
    const first = el.querySelector("sup.footnote-ref a")!;
    expect(first.getAttribute("href")).toBe("#fn-1");
    expect(el.querySelector("#fn-1")?.tagName).toBe("LI");
  });

  it("puts the number where the reference was: after a full stop and bracket, before a citation", () => {
    const paras = texts(dom(PAPER), "p");
    expect(paras).toContain("The bundle's format is open (Causal Map Ltd, 2026a).1");
    expect(paras.some((p) => p?.startsWith("The plugin is on GitHub2 (Causal Map Ltd, 2026b), with a health example3, a plain answer4"))).toBe(true);
  });

  it("lists the notes at the foot in number order, each with its words and a way back", () => {
    const el = dom(PAPER);
    const notes = [...el.querySelectorAll(".footnotes > ol > li")];
    expect(notes.map((li) => li.id)).toEqual(["fn-1", "fn-2", "fn-3", "fn-4", "fn-5", "fn-6"]);
    expect(el.lastElementChild?.className).toBe("footnotes");
    // An autolink in a note, and a note that is only one, are links.
    expect(notes[0].textContent).toContain("A longer account of the format:");
    expect(notes[0].querySelector('a[href="https://example.org/open-format/"]')).not.toBeNull();
    expect(notes[1].querySelector('a[href="https://example.org/plugins"]')?.textContent).toBe("https://example.org/plugins");
    expect(notes[2].textContent).toContain("It uses the same transcripts.");
    expect(notes[3].querySelector("em")?.textContent).toBe("unedited");
    // Back to the first reference, whose id is the only one of that name.
    expect(notes[0].querySelector("a.footnote-back")?.getAttribute("href")).toBe("#fnref-1");
    expect(el.querySelectorAll("#fnref-1")).toHaveLength(1);
    expect(el.querySelector("#fnref-1-2")).not.toBeNull();
  });

  it("takes the definitions out of the text, wherever they were written", () => {
    const body = dom(PAPER);
    body.querySelector(".footnotes")!.remove();
    expect(body.textContent).not.toMatch(/\[\^(open-format|github|quip-health|mecc-plain|ai-at-work|added)\]/);
    expect(body.textContent).not.toContain("A longer account of the format");
    // The only-an-autolink definition did not become a link definition: its
    // references are numbers, not links reading `^github`.
    expect(body.textContent).not.toContain("^github");
  });

  it("leaves a reference without a note, and a note without a reference, as typed", () => {
    const paras = texts(dom(PAPER), "p");
    expect(paras).toContain("A reference without a note[^nowhere] stays as typed.");
    expect(paras).toContain("[^unused]: A note the text never refers to.");
    // Also where the unused note is only an address, which markdown would read
    // as a link's definition and print nothing for.
    expect(texts(dom("Text.\n\n[^spare]: <https://example.org/spare>\n"), "p")).toContain("[^spare]: https://example.org/spare");
  });

  it("marks up a reference and a note that a suggestion adds", () => {
    const el = dom(PAPER);
    expect(el.querySelector(".cm-addition sup.footnote-ref a")?.textContent).toBe("6");
    expect(el.querySelector("#fn-6 .cm-addition")?.textContent).toBe("The note the reviewer added.");
    expect(el.textContent).not.toMatch(/\{\+\+|\+\+\}/);
  });

  it("follows Final and Original", () => {
    const final = dom(PAPER, "final");
    expect(final.querySelectorAll(".footnotes li")).toHaveLength(6);
    expect(final.querySelector(".cm-addition")).toBeNull();
    expect(final.querySelector("#fn-6")?.textContent).toContain("The note the reviewer added.");
    const original = dom(PAPER, "original");
    expect(original.querySelectorAll(".footnotes li")).toHaveLength(5);
    expect(texts(original, "sup.footnote-ref a")).toEqual(["1", "2", "3", "4", "5", "1"]);
    expect(original.textContent).not.toContain("reviewer added");
  });

  it("keeps a suggestion paired when a note is taken out of the middle or the end of it", () => {
    const inside = dom("Kept.\n\n{++Added text.[^n]\n\n[^n]: Its note.\n\nMore added.++}\n\nEnd.\n");
    expect(inside.textContent).not.toMatch(/\{\+\+|\+\+\}/);
    expect(inside.querySelector("#fn-1 .cm-addition")?.textContent).toBe("Its note.");
    expect(texts(inside, ".cm-addition p, p .cm-addition").join(" ")).toContain("More added.");
    const atEnd = dom("Kept.\n\n{++Added text.[^n]\n\n[^n]: Its note.++}\n\nEnd.\n");
    expect(atEnd.textContent).not.toMatch(/\{\+\+|\+\+\}/);
    expect(atEnd.querySelector("#fn-1 .cm-addition")?.textContent).toBe("Its note.");
    expect(texts(atEnd, "p")).toContain("End.");
    expect(atEnd.querySelector("p:not(.footnotes p) .cm-addition, div.cm-addition")).not.toBeNull();
  });

  it("gives no scroll anchor to a note it moved, and keeps every other block's", () => {
    const el = dom(PAPER);
    const marks = [...el.querySelectorAll("br[data-pos]")];
    for (const br of marks) expect(anchoredBlock(br, el)?.tagName).not.toBe("BR");
    const at = (needle: string) => PAPER.indexOf(needle);
    const positions = marks.map((br) => Number(br.getAttribute("data-pos")));
    expect(positions).toContain(at("The plugin is on GitHub"));
    expect(positions).toContain(at("[^unused]:"));
    expect(positions).not.toContain(at("[^github]:"));
    expect(el.querySelector(".footnotes br[data-pos]")).toBeNull();
  });

  it("is unchanged where a document has no footnotes", () => {
    const text = "A paragraph with a [link](https://example.org) and a caret ^ alone.\n";
    expect(convertFootnotes(text)).toBe(text);
  });
});

describe("a part of a document drawn on its own", () => {
  it("shows the document's numbers, and a definition where it is written", () => {
    const numbers = new Map([["a", 2]]);
    expect(markNotes("| Cell[^a] | Other[^z] |", numbers)).toBe('| Cell<sup class="footnote-ref">2</sup> | Other[^z] |');
    expect(markNotes("::: panel\n\n[^a]: The note.\n\n:::", numbers)).toContain('<sup class="footnote-ref">2</sup> The note.');
  });

  it("is drawn again only when a number it shows changes", () => {
    const cell = "| Cell[^a] | Other[^z] |";
    expect(noteKey(cell, new Map([["a", 2]]))).toBe(noteKey(cell, new Map([["a", 2], ["b", 1]])));
    expect(noteKey(cell, new Map([["a", 2]]))).not.toBe(noteKey(cell, new Map([["a", 3]])));
    expect(noteKey("| No notes |", new Map([["a", 2]]))).toBe("");
  });
});

describe("a click on a footnote's number", () => {
  it("scrolls to the note within the page, and leaves the address alone", () => {
    const el = dom(PAPER);
    document.body.appendChild(el);
    const note = el.querySelector<HTMLElement>("#fn-2")!;
    note.scrollIntoView = vi.fn();
    const link = el.querySelector('a[href="#fn-2"]')!;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    document.addEventListener("click", followLink);
    link.dispatchEvent(click);
    document.removeEventListener("click", followLink);
    el.remove();
    expect(note.scrollIntoView).toHaveBeenCalled();
    expect(click.defaultPrevented).toBe(true);
    expect(location.hash).toBe("");
  });
});
