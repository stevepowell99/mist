// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView, showTooltip } from "@codemirror/view";
import { formatsAt, toggleFormat, type Format } from "~/lib/cm-format";
import { editorMarkdown } from "~/lib/cm-markdown";
import { livePreview } from "~/lib/cm-live-preview";
import { selectionToolbar } from "~/lib/cm-selection-toolbar";
import { suggestMode } from "~/lib/cm-suggest";

/** `‹` and `›` mark the selection. */
function open(marked: string, ext: unknown[] = []) {
  const from = marked.indexOf("‹");
  const to = marked.indexOf("›") - 1;
  const doc = marked.replace(/[‹›]/g, "");
  return new EditorView({
    state: EditorState.create({ doc, selection: { anchor: from, head: to }, extensions: [editorMarkdown(), ...(ext as [])] }),
  });
}
function show(view: EditorView): string {
  const s = view.state.doc.toString();
  const { from, to } = view.state.selection.main;
  return `${s.slice(0, from)}‹${s.slice(from, to)}›${s.slice(to)}`;
}
function toggle(marked: string, format: Format = "bold", ext: unknown[] = [livePreview()]): string {
  const view = open(marked, ext);
  toggleFormat(view, format);
  const out = show(view);
  view.destroy();
  return out;
}

describe("toggleFormat", () => {
  it("puts each format on and takes it off, the words staying selected", () => {
    for (const [f, m] of [["bold", "**"], ["italic", "*"], ["code", "`"], ["highlight", "=="]] as const) {
      expect(toggle("un ‹mot› ici", f)).toBe(`un ${m}‹mot›${m} ici`);
      expect(toggle(`un ${m}‹mot›${m} ici`, f)).toBe("un ‹mot› ici");
      expect(toggle(`un ‹${m}mot${m}› ici`, f)).toBe("un ‹mot› ici");
    }
  });

  it("takes it off the selected words only", () => {
    expect(toggle("**un ‹deux› trois**")).toBe("**un** ‹deux› **trois**");
    expect(toggle("**‹un› deux**")).toBe("‹un› **deux**");
    expect(toggle("__un ‹deux›__")).toBe("**un** ‹deux›");
    expect(toggle("==un ‹deux›==", "highlight")).toBe("==un== ‹deux›");
  });

  it("merges a selection that is partly in it", () => {
    expect(toggle("‹un **deux** trois›")).toBe("**‹un deux trois›**");
    expect(toggle("‹un **deux› trois**")).toBe("**‹un deux› trois**");
  });

  it("leaves the space at the ends outside the marks", () => {
    expect(toggle("un‹ deux ›trois")).toBe("un **‹deux›** trois");
  });

  it("keeps bold and italic apart", () => {
    expect(toggle("***‹mot›***", "italic")).toBe("**‹mot›**");
    expect(toggle("***‹mot›***", "bold")).toBe("*‹mot›*");
    expect(toggle("**‹mot›**", "italic")).toBe("***‹mot›***");
  });

  it("never cuts a link, another mark or a suggestion in half", () => {
    expect(toggle("‹voir [le› plan](x.md) ici")).toBe("**‹voir [le› plan](x.md)** ici");
    expect(toggle("**un *deux ‹trois›* fin**")).toBe("**un** *deux ‹trois›* **fin**");
    expect(toggle("‹un {++deux› trois++}")).toBe("**‹un {++deux› trois++}**");
    expect(toggle("un `co‹de›` ici")).toBe("un **`co‹de›`** ici");
    expect(toggle("‹un **deux**›", "code")).toBe("`‹un deux›`");
  });

  it("takes several paragraphs one at a time, past a line's own marks", () => {
    expect(toggle("‹# Titre\n\nUn mot\n\n- item›")).toBe("# **‹Titre**\n\n**Un mot**\n\n- **item›**");
    expect(toggle("‹**Un**\n\n**deux**›")).toBe("‹Un\n\ndeux›");
    expect(toggle("‹un\ndeux›", "highlight")).toBe("==‹un==\n==deux›==");
  });

  it("is a direct edit in suggest mode, and nothing in a code block", () => {
    expect(toggle("**‹mot›**", "bold", [suggestMode(() => "suggest")])).toBe("‹mot›");
    expect(toggle("```\n‹mot›\n```")).toBe("```\n‹mot›\n```");
  });
});

describe("the toolbar's formatting buttons", () => {
  const pressed = (marked: string) => {
    const view = open(marked, [selectionToolbar(() => true)]);
    const tip = view.state.facet(showTooltip).find(Boolean)!;
    const out = [...tip.create(view).dom.querySelectorAll('button:not(.cm-sel-level)[aria-pressed="true"]')].map((b) => b.textContent);
    view.destroy();
    return out;
  };

  it("are pressed while all the selected words have the format", () => {
    expect(pressed("un ‹mot›")).toEqual([]);
    expect(pressed("**un ‹mot›**")).toEqual(["B"]);
    expect(pressed("***‹mot›***")).toEqual(["B", "I"]);
    expect(pressed("==‹mot›== `x`")).toEqual(["Highlight"]);
    expect(pressed("‹un **mot**›")).toEqual([]);
    const view = open("`‹x›`");
    expect([...formatsAt(view.state, 1, 2)]).toEqual(["code"]);
    view.destroy();
  });
});
