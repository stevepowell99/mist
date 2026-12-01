// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { applyChoice, modeChoice, readingExt, readingView } from "~/lib/reading";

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
