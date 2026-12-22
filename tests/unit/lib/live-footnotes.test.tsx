// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { forceParsing } from "@codemirror/language";
import { hideRanges } from "~/lib/cm-live-preview";
import { livePreview } from "~/lib/cm-live-preview";
import { criticMarkup } from "~/lib/cm-criticmarkup";
import { editorMarkdown, editorParser } from "~/lib/cm-markdown";
import { scanNotes } from "~/lib/footnotes";
import { hiddenAt } from "~/lib/live-edit";
import { readingExt } from "~/lib/reading";
import { renderDocumentHtml } from "~/lib/render-document";
import { FOOTNOTE_PAPER as PAPER } from "../../fixtures/footnotes";

type Range = ReturnType<typeof hideRanges>[number];
const textOf = (r: Range) => (r.show && "text" in r.show ? r.show.text : null);
/** Each footnote number Live view draws, with the text it stands for. */
function drawn(text: string, cls: "cm-lp-fnref" | "cm-lp-fndef", opts: Parameters<typeof hideRanges>[1] = {}) {
  return hideRanges(text, opts)
    .filter((r) => textOf(r)?.cls === cls)
    .map((r) => [text.slice(r.from, r.to), textOf(r)!.value]);
}

describe("a footnote in Live view", () => {
  it("draws each reference as its note's number: after a full stop and bracket, before a citation, several in a paragraph", () => {
    expect(drawn(PAPER, "cm-lp-fnref")).toEqual([
      ["[^open-format]", "1"],
      ["[^github]", "2"],
      ["[^quip-health]", "3"],
      ["[^mecc-plain]", "4"],
      ["[^ai-at-work]", "5"],
      ["[^added]", "6"],
      ["[^open-format]", "1"],
    ]);
    // The number takes the reference's place exactly, so `).` and ` (` stay.
    const first = hideRanges(PAPER).find((r) => textOf(r)?.cls === "cm-lp-fnref")!;
    expect(PAPER.slice(first.from - 2, first.from)).toBe(").");
  });

  it("shows the numbers the rendered page shows", () => {
    const page = document.createElement("div");
    page.innerHTML = renderDocumentHtml(PAPER, { origin: "https://x.test", drive: null, driveToken: null } as never);
    const onPage = [...page.querySelectorAll("sup.footnote-ref a")].map((a) => a.textContent);
    expect(drawn(PAPER, "cm-lp-fnref").map(([, n]) => n)).toEqual(onPage);
    // And each note opens with the number the page lists it under.
    const listed = [...page.querySelectorAll(".footnotes li")].map((li) => li.id.replace("fn-", ""));
    expect(drawn(PAPER, "cm-lp-fndef").map(([, n]) => n).sort()).toEqual(listed);
  });

  it("keeps a note where it is written: its label becomes the number, as the line's prefix, and its lines are set as a note", () => {
    expect(drawn(PAPER, "cm-lp-fndef")).toEqual([
      ["[^open-format]: ", "1"],
      ["[^github]: ", "2"],
      ["[^quip-health]: ", "3"],
      ["[^mecc-plain]: ", "4"],
      ["[^ai-at-work]: ", "5"],
      ["[^added]: ", "6"],
    ]);
    const ranges = hideRanges(PAPER);
    expect(ranges.filter((r) => textOf(r)?.cls === "cm-lp-fndef").every((r) => r.prefix)).toBe(true);
    const noteLines = ranges.filter((r) => r.show && "line" in r.show && r.show.line === "cm-lp-fnline").map((r) => r.from);
    expect(noteLines).toEqual(scanNotes(PAPER).defs.filter((d) => d.n !== null).map((d) => d.from));
    // A note's own words stay in the text, to be edited there.
    const text = "Text.[^a]\n\n[^a]: First line\nand its second.\n";
    const lines = hideRanges(text).filter((r) => r.show && "line" in r.show);
    expect(lines.map((r) => r.from)).toEqual([text.indexOf("[^a]:"), text.indexOf("and its")]);
  });

  it("leaves a reference without a note, and a note without a reference, as typed", () => {
    const text = "A reference without a note[^nowhere] stays.\n\n[^unused]: A note the text never refers to.\n";
    expect(hideRanges(text)).toEqual([]);
    // A reference written without a definition yet: its brackets are not a link's.
    expect(hideRanges("A mark[^1] alone.\n")).toEqual([]);
  });

  it("shows a reference as typed while an edit leaves the caret in it", () => {
    const text = "Text.[^a] More.\n\n[^a]: The note.\n";
    const inside = text.indexOf("[^a]") + 2;
    expect(drawn(text, "cm-lp-fnref", { shown: { from: inside, to: inside } })).toEqual([]);
    expect(drawn(text, "cm-lp-fnref", { shown: { from: 1, to: 1 } })).toEqual([["[^a]", "1"]]);
  });

  it("numbers the notes of the text Final and Original show", () => {
    const text = "One{--[^a]--} two[^b] three[^a].\n\n[^a]: A.\n\n[^b]: B.\n";
    expect(drawn(text, "cm-lp-fnref").map(([, n]) => n)).toEqual(["1", "2", "1"]);
    expect(drawn(text, "cm-lp-fnref", { reading: "final" })).toEqual([
      ["[^b]", "1"],
      ["[^a]", "2"],
    ]);
    expect(drawn(text, "cm-lp-fndef", { reading: "final" })).toEqual([
      ["[^a]: ", "2"],
      ["[^b]: ", "1"],
    ]);
    expect(drawn(PAPER, "cm-lp-fnref", { reading: "original" }).map(([, n]) => n)).toEqual(["1", "2", "3", "4", "5", "1"]);
  });

  it("draws a note that is only an address as the number and the address, as a link", () => {
    // The parser reads `[^name]: <address>` as a link reference definition.
    const text = "On GitHub.[^github]\n\n[^github]: <https://example.org/plugins>\n";
    const shown = hideRanges(text).map((r) => [text.slice(r.from, r.to), r.show && "mark" in r.show ? r.show.mark : !!r.show]);
    expect(shown).toEqual([
      ["[^github]", true],
      ["", true], // the note's line style
      ["[^github]: ", true],
      ["<", false],
      ["https://example.org/plugins", "cm-lp-link"],
      [">", false],
    ]);
    // In the paper: a note that is only an address, one that opens with one, and one that ends with one.
    const links = hideRanges(PAPER).filter((r) => r.show && "mark" in r.show).map((r) => PAPER.slice(r.from, r.to));
    expect(links).toEqual([
      "https://example.org/open-format/",
      "https://example.org/plugins",
      "https://example.org/examples/health/",
      "https://example.org/examples/ai-at-work/",
    ]);
  });

  it("draws a note that is only a bare address as a link, leaving out a full stop after it as the page does", () => {
    const text = "On GitHub.[^github]\n\n[^github]: https://example.org/plugins.\n";
    const marks = hideRanges(text).filter((r) => r.show && "mark" in r.show);
    // The full stop is the note's own text, out of the muted colour the parser's URL would give it.
    expect(marks.map((r) => [text.slice(r.from, r.to), (r.show as { mark: string }).mark])).toEqual([
      ["https://example.org/plugins", "cm-lp-link"],
      [".", "cm-lp-plain"],
    ]);
    const page = document.createElement("div");
    page.innerHTML = renderDocumentHtml(text, { origin: "https://x.test", drive: null, driveToken: null } as never);
    expect(page.querySelector(".footnotes a[href^='https']")?.textContent).toBe("https://example.org/plugins");
    // A note of one word is not an address.
    expect(hideRanges("Text.[^a]\n\n[^a]: word\n").filter((r) => r.show && "mark" in r.show)).toEqual([]);
  });

  it("draws the address of a note the text never refers to as a link too, as the rendered page does", () => {
    const text = "[^unused]: <https://example.org/u>\n";
    expect(hideRanges(text).map((r) => text.slice(r.from, r.to))).toEqual(["<", "https://example.org/u", ">"]);
  });

  it("draws none in a deck, whose slides have no foot to list them at", () => {
    const deck = "---\nformat: revealjs\n---\n\n## Slide\n\nA point.[^a]\n\n[^a]: Its note.\n";
    expect(hideRanges(deck).filter((r) => textOf(r))).toEqual([]);
  });
});

describe("what the caret's tooltip offers at a footnote (hiddenAt)", () => {
  const text = "The plugin is on GitHub[^github] now.\n\n[^github]: <https://example.org/plugins>\nand a second line.\n";
  const tree = editorParser.parse(text);
  const notes = scanNotes(text);

  it("shows the note's words at its reference, and selects the name for Edit", () => {
    const h = hiddenAt(text, tree, text.indexOf("[^github]") + "[^github]".length, null, notes)!;
    expect(h.kind).toBe("note");
    expect(text.slice(h.from, h.to)).toBe("[^github]");
    expect(h.address).toBe("github");
    expect(text.slice(h.addressFrom, h.addressFrom + h.address.length)).toBe("github");
    expect(h.label).toBe("<https://example.org/plugins> and a second line.");
  });

  it("shows a note's name at its label", () => {
    const h = hiddenAt(text, tree, text.indexOf("[^github]:"), null, notes)!;
    expect([h.kind, h.address, text.slice(h.from, h.to)]).toEqual(["note", "github", "[^github]: "]);
    expect(text.slice(h.addressFrom, h.addressFrom + h.address.length)).toBe("github");
  });

  it("offers the address of a note that is only one, to follow and to edit as a link", () => {
    const end = text.indexOf("plugins>") + "plugins>".length;
    for (const pos of [text.indexOf("example.org/plugins"), end]) {
      const h = hiddenAt(text, tree, pos, null, notes)!;
      expect([h.kind, h.address, h.href, text.slice(h.from, h.to)]).toEqual([
        "link",
        "https://example.org/plugins",
        "https://example.org/plugins",
        "<https://example.org/plugins>",
      ]);
      expect(text.slice(h.addressFrom, h.addressFrom + h.address.length)).toBe(h.address);
    }
    // Not where the document has no such note: an ordinary reference definition shows as typed.
    const ref = "[ref]: <https://example.org/r>\n";
    expect(hiddenAt(ref, editorParser.parse(ref), ref.indexOf("example"), null, scanNotes(ref))).toBeNull();
    const bareRef = "[ref]: https://example.org/r\n";
    expect(hiddenAt(bareRef, editorParser.parse(bareRef), bareRef.indexOf("example"), null, scanNotes(bareRef))).toBeNull();
  });

  it("offers the address of a note that is only a bare one, with the address as written", () => {
    const bare = "On www.example.org.[^w]\n\n[^w]: www.example.org\n";
    const h = hiddenAt(bare, editorParser.parse(bare), bare.lastIndexOf("example"), null, scanNotes(bare))!;
    expect([h.kind, h.address, h.href, bare.slice(h.from, h.to)]).toEqual([
      "link",
      "www.example.org",
      "http://www.example.org",
      "www.example.org",
    ]);
    expect(h.addressFrom).toBe(bare.lastIndexOf("www."));
  });

  it("offers nothing at a footnote that shows as typed", () => {
    const typed = "A mark[^nowhere] here.\n";
    expect(hiddenAt(typed, editorParser.parse(typed), typed.indexOf("]") + 1, null, scanNotes(typed))).toBeNull();
  });
});

describe("a document with footnotes, in the editor", () => {
  function mount(doc: string, view: "suggestions" | "final" | "original" = "suggestions") {
    const ed = new EditorView({
      state: EditorState.create({ doc, extensions: [editorMarkdown(), criticMarkup, livePreview(), readingExt(view)] }),
      parent: document.body,
    });
    // The first parse has a 20ms budget, which a busy test run can exceed.
    forceParsing(ed, doc.length, 5000);
    return ed;
  }
  const lines = (ed: EditorView) => [...ed.dom.querySelectorAll(".cm-line")].map((l) => l.textContent);

  it("reads as the page does: numbers in the text, each note under its number where it was written", () => {
    const ed = mount(PAPER);
    try {
      expect(lines(ed)).toContain("The bundle's format is open (Causal Map Ltd, 2026a).1");
      expect(lines(ed)).toContain("1A longer account of the format: https://example.org/open-format/");
      expect(lines(ed)).toContain("2https://example.org/plugins");
      // Each address is a link's words, which take the link colour over the address's own.
      expect([...ed.dom.querySelectorAll(".cm-lp-link .cm-lp-url")].map((e) => e.textContent)).toContain(
        "https://example.org/plugins",
      );
      expect(lines(ed)).toContain("A reference without a note[^nowhere] stays as typed.");
      expect(lines(ed)).toContain("[^unused]: A note the text never refers to.");
      expect([...ed.dom.querySelectorAll(".cm-lp-fnref")].map((e) => e.textContent)).toEqual(["1", "2", "3", "4", "5", "6", "1"]);
      expect(ed.dom.querySelectorAll(".cm-line.cm-lp-fnline")).toHaveLength(6);
      // The suggestion's delimiters are hidden as anywhere else; its note keeps the addition's colour.
      expect(lines(ed)).toContain("6The note the reviewer added.");
    } finally {
      ed.destroy();
    }
  });

  it("offers the note at a reference, and Edit shows the reference as typed with its name selected", async () => {
    const ed = mount(PAPER);
    try {
      ed.dispatch({ selection: { anchor: PAPER.indexOf("[^github]") + "[^github]".length } });
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const tip = ed.dom.querySelector(".cm-lp-linktip");
      expect(tip?.textContent).toBe("<https://example.org/plugins>Edit footnote");
      tip!.querySelector("button")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      expect(lines(ed).some((l) => l?.startsWith("The plugin is on GitHub[^github] (Causal Map Ltd, 2026b)"))).toBe(true);
      const sel = ed.state.selection.main;
      expect(ed.state.sliceDoc(sel.from, sel.to)).toBe("github");
    } finally {
      ed.destroy();
    }
  });

  it("offers a note's address at the caret, and Edit link shows it as typed with the address selected", async () => {
    const ed = mount(PAPER);
    try {
      ed.dispatch({ selection: { anchor: PAPER.indexOf("example.org/plugins") } });
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const tip = ed.dom.querySelector(".cm-lp-linktip");
      expect(tip?.textContent).toBe("https://example.org/pluginsEdit link");
      expect(tip?.querySelector("a")?.getAttribute("href")).toBe("https://example.org/plugins");
      tip!.querySelector("button")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      expect(lines(ed)).toContain("2<https://example.org/plugins>");
      const sel = ed.state.selection.main;
      expect(ed.state.sliceDoc(sel.from, sel.to)).toBe("https://example.org/plugins");
    } finally {
      ed.destroy();
    }
  });

  it("renumbers as the text changes", () => {
    const doc = "First.[^a] Second.[^b]\n\n[^a]: A.\n\n[^b]: B.\n";
    const ed = mount(doc);
    const refs = () => [...ed.dom.querySelectorAll(".cm-lp-fnref")].map((e) => e.textContent);
    try {
      expect(refs()).toEqual(["1", "2"]);
      // A new first reference, to the second note: it becomes note 1.
      ed.dispatch({ changes: { from: 0, insert: "Opening.[^b] " }, userEvent: "input.type" });
      forceParsing(ed, ed.state.doc.length, 5000);
      expect(refs()).toEqual(["1", "2", "1"]);
      expect([...ed.dom.querySelectorAll(".cm-lp-fndef")].map((e) => e.textContent)).toEqual(["2", "1"]);
    } finally {
      ed.destroy();
    }
  });

  it("numbers by the reading view it is in", () => {
    const doc = "One{--[^a]--} two[^b] three[^a].\n\n[^a]: A.\n\n[^b]: B.\n";
    const ed = mount(doc, "final");
    try {
      expect([...ed.dom.querySelectorAll(".cm-lp-fnref")].map((e) => e.textContent)).toEqual(["1", "2"]);
      expect(lines(ed)).toContain("One two1 three2.");
    } finally {
      ed.destroy();
    }
  });

  it("gives a drawn table's cell the document's number", () => {
    const doc = "Text.[^a] More.[^b]\n\n| Item | Note |\n|---|---|\n| One | see[^b] |\n\n[^a]: A.\n\n[^b]: B.\n";
    const ed = mount(doc);
    try {
      expect(ed.dom.querySelector(".cm-lp-table sup.footnote-ref")?.textContent).toBe("2");
      expect(ed.dom.querySelector(".cm-lp-table")?.textContent).not.toContain("[^b]");
    } finally {
      ed.destroy();
    }
  });
});
