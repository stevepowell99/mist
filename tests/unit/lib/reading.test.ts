// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { forceParsing } from "@codemirror/language";
import { applyChoice, droppedRanges, modeChoice, readingExt, readingView } from "~/lib/reading";
import { editorMarkdown } from "~/lib/cm-markdown";
import { criticMarkup } from "~/lib/cm-criticmarkup";
import { livePreview } from "~/lib/cm-live-preview";

describe("the Edit, Suggest, Final and Original row", () => {
  it("presses the mode while the text is marked up, and the reading view otherwise", () => {
    expect(modeChoice("edit", "suggestions", true)).toBe("edit");
    expect(modeChoice("suggest", "suggestions", true)).toBe("suggest");
    expect(modeChoice("suggest", "final", true)).toBe("final");
    expect(modeChoice("edit", "original", true)).toBe("original");
  });

  it("falls back to the mode once the text holds no suggestion, so it never presses a hidden button", () => {
    expect(readingView("final", false)).toBe("suggestions");
    expect(modeChoice("suggest", "final", false)).toBe("suggest");
  });

  it("returns Edit and Suggest to the marked-up text, and keeps the mode under Final and Original", () => {
    expect(applyChoice("edit")).toEqual({ mode: "edit", view: "suggestions" });
    expect(applyChoice("suggest")).toEqual({ mode: "suggest", view: "suggestions" });
    expect(applyChoice("final")).toEqual({ view: "final" });
    expect(applyChoice("original")).toEqual({ view: "original" });
  });
});

describe("a reading view in the editor", () => {
  function mount(view: "suggestions" | "final" | "original") {
    return new EditorView({
      // Ahead of a later editable value, as both editors place it.
      state: EditorState.create({ doc: "a {++b++} c", extensions: [readingExt(view), EditorView.editable.of(true)] }),
      parent: document.body,
    });
  }

  it("makes Final and Original read-only and classes the editor for the CSS that hides the dropped side", () => {
    for (const v of ["final", "original"] as const) {
      const ed = mount(v);
      try {
        expect(ed.state.readOnly).toBe(true);
        expect(ed.contentDOM.getAttribute("contenteditable")).toBe("false");
        expect(ed.dom.classList.contains(`critic-${v}`)).toBe(true);
      } finally {
        ed.destroy();
      }
    }
  });

  it("leaves the marked-up text editable and unclassed", () => {
    const ed = mount("suggestions");
    try {
      expect(ed.state.readOnly).toBe(false);
      expect(ed.contentDOM.getAttribute("contenteditable")).toBe("true");
      expect(ed.dom.className).not.toMatch(/critic-/);
    } finally {
      ed.destroy();
    }
  });
});

describe("what Final and Original remove", () => {
  const shown = (text: string, view: "final" | "original") =>
    droppedRanges(text, view).map((d) => [d.block ? "block" : "inline", text.slice(d.from, d.to)]);

  it("removes a suggestion within a line inline, delimiters and comments with it", () => {
    expect(shown("a {++b++} {--c--}{>>why<<} d", "final")).toEqual([
      ["inline", "{++"],
      ["inline", "++}"],
      ["inline", "{--c--}{>>why<<}"],
    ]);
    expect(shown("x {~~old~>new~~} y", "final")).toEqual([["inline", "{~~old~>"], ["inline", "~~}"]]);
    expect(shown("x {~~old~>new~~} y", "original")).toEqual([["inline", "{~~"], ["inline", "~>new~~}"]]);
  });

  it("removes whole lines as one block, with the blank line after it when one stands before it", () => {
    const text = "Intro.\n\n{--# Annex\n\n| a |\n|---|\n| 1 |\n\nLast.--}\n\nEnd.\n";
    expect(shown(text, "final")).toEqual([["block", "{--# Annex\n\n| a |\n|---|\n| 1 |\n\nLast.--}\n"]]);
    // A paragraph deleted whole goes with its line too.
    expect(shown("One.\n\n{--Two.--}\n\nThree.\n", "final")).toEqual([["block", "{--Two.--}\n"]]);
  });

  it("keeps the text beside a long suggestion on its own line", () => {
    const text = "Keep {++added\n\nmore\n\nend++}# Heading\n";
    expect(shown(text, "original")).toEqual([
      ["inline", "{++added"],
      ["block", "\nmore\n"],
      ["inline", "end++}"],
    ]);
  });
});

describe("Final and Original in Live view", () => {
  /** The editor's lines and drawn blocks, top to bottom. */
  function rows(doc: string, view: "suggestions" | "final" | "original"): string[] {
    const ed = new EditorView({
      state: EditorState.create({ doc, extensions: [editorMarkdown(), criticMarkup, livePreview(), readingExt(view)] }),
      parent: document.body,
    });
    // The first parse has a 20ms budget, which a busy test run can exceed.
    forceParsing(ed, doc.length, 5000);
    try {
      return [...ed.contentDOM.children]
        .map((e) => (e.classList.contains("cm-line") ? e.textContent ?? "" : e.querySelector("table") ? "[table]" : null))
        .filter((r): r is string => r !== null);
    } finally {
      ed.destroy();
    }
  }

  it("draws nothing of a long deletion in Final, not its table and not its blank lines", () => {
    const doc = "Intro.\n\n{--# Annex\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nLast.--}\n\n| c | d |\n|---|---|\n| 3 | 4 |\n";
    expect(rows(doc, "suggestions")).toEqual(["Intro.", "", "Annex", "", "[table]", "", "Last.", "", "[table]", ""]);
    expect(rows(doc, "final")).toEqual(["Intro.", "", "[table]", ""]);
  });

  it("draws nothing of a long addition in Original, and the heading after it stays a line of its own", () => {
    const doc = "Intro.\n\n{++# Added\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n++}# Next\n\nBody.\n";
    expect(rows(doc, "original")).toEqual(["Intro.", "", "Next", "", "Body.", ""]);
    expect(rows(doc, "final")).toEqual(["Intro.", "", "Added", "", "[table]", "", "Next", "", "Body.", ""]);
  });
});
