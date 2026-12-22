// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView, showTooltip } from "@codemirror/view";
import { ensureSyntaxTree } from "@codemirror/language";
import { headingLineAt, setHeadingLevel } from "~/lib/cm-heading";
import { selectionToolbar } from "~/lib/cm-selection-toolbar";
import { livePreview } from "~/lib/cm-live-preview";
import { editorMarkdown } from "~/lib/cm-markdown";
import { suggestMode } from "~/lib/cm-suggest";

function state(doc: string, extra: unknown[] = []): EditorState {
  const s = EditorState.create({ doc, extensions: [editorMarkdown(), ...(extra as [])] });
  ensureSyntaxTree(s, doc.length, 5000);
  return s;
}

/** The text and the text left of the caret, after setting the level at `word`. */
function set(doc: string, word: string, level: number, extra: unknown[] = [livePreview()]): [string, string] {
  const at = doc.indexOf(word);
  const view = new EditorView({ state: state(doc, extra) });
  view.dispatch({ selection: { anchor: at } });
  setHeadingLevel(view, level);
  const out = view.state.doc.toString();
  const left = out.slice(0, view.state.selection.main.head);
  view.destroy();
  return [out, left];
}

describe("setHeadingLevel", () => {
  it("changes a heading's level and leaves the caret by its word", () => {
    expect(set("a\n\n## Mots clés\n\nb", "Mots", 3)).toEqual(["a\n\n### Mots clés\n\nb", "a\n\n### "]);
    expect(set("#### Mots clés", "clés", 1)).toEqual(["# Mots clés", "# Mots "]);
  });

  it("makes a heading ordinary text, its closing hashes included, and back", () => {
    expect(set("##  Mots ##", "Mots", 0)).toEqual(["Mots", ""]);
    expect(set("Mots clés", "Mots", 2)).toEqual(["## Mots clés", "## "]);
  });

  it("keeps the markup around a heading or a line", () => {
    expect(set("> ## Mots", "Mots", 3)[0]).toBe("> ### Mots");
    expect(set("{++## Mots\n\nb++}", "Mots", 3)[0]).toBe("{++### Mots\n\nb++}");
    expect(set("{++Mots++} b", "b", 2)[0]).toBe("## {++Mots++} b");
    expect(set("{++Mots\n\nb++}", "Mots", 2)[0]).toBe("{++## Mots\n\nb++}");
  });

  it("is a direct edit in suggest mode, like bold", () => {
    expect(set("## Mots", "Mots", 3, [suggestMode(() => "suggest")])[0]).toBe("### Mots");
  });
});

describe("headingLineAt", () => {
  it("offers nothing where a level would break the block", () => {
    for (const [doc, word] of [
      ["- item", "item"],
      ["> quote", "quote"],
      ["```\n# code\n```", "code"],
      ["| a | b |\n|---|---|\n| c | d |", "c"],
      ["---\ntitle: x\nauthor: y\n---\n\ntext", "title"],
      ["::: {.box}\n\nwords\n\n:::", "box"],
    ]) {
      expect(headingLineAt(state(doc), doc.indexOf(word)), doc).toBeNull();
    }
    expect(headingLineAt(state("## a\n\nb"), 3, 7)).toBeNull();
  });
});

describe("the toolbar over a heading", () => {
  const doc = "## Mots\n\nprose";
  const bars = (pos: number, userEvent: string, canEdit = true) =>
    state(doc, [selectionToolbar(() => canEdit)])
      .update({ selection: { anchor: pos }, userEvent })
      .state.facet(showTooltip)
      .filter(Boolean);

  it("opens on a click into a heading, for an edit link only", () => {
    expect(bars(4, "select.pointer")).toHaveLength(1);
    expect(bars(4, "select")).toHaveLength(0);
    expect(bars(4, "select.pointer", false)).toHaveLength(0);
    expect(bars(10, "select.pointer")).toHaveLength(0);
  });

  it("offers only the levels, the present one pressed", () => {
    const view = new EditorView({ state: state(doc, [selectionToolbar(() => true)]) });
    view.dispatch({ selection: { anchor: 4 }, userEvent: "select.pointer" });
    const tip = view.state.facet(showTooltip).find(Boolean)!;
    const buttons = [...tip.create(view).dom.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Text", "H1", "H2", "H3", "H4"]);
    expect(buttons.filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent)).toEqual(["H2"]);
    view.destroy();
  });
});
