// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { livePreview } from "~/lib/cm-live-preview";
import { bibField, setBib } from "~/lib/cm-citations";
import { parseBib } from "~/lib/citations";

const BIB = parseBib(
  "@book{axelrod1976, title = {Structure of Decision}, author = {Axelrod, Robert}, year = {1976}, publisher = {Princeton}}",
);

function mount(doc: string) {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [markdown({ base: markdownLanguage }), bibField, livePreview({ openSource: () => {}, getMode: () => "edit" })],
    }),
    parent: document.body,
  });
  view.dispatch({ effects: setBib.of(BIB) });
  return view;
}

describe("Live view's reference list", () => {
  it("ends a document that cites a work with the list the Preview shows", () => {
    const view = mount("# Paper\n\nMaps help [@axelrod1976].\n");
    try {
      const refs = view.dom.querySelector(".cm-lp-refs");
      expect(refs).toBeTruthy();
      expect(refs!.querySelector(".reference")!.textContent).toContain("Structure of Decision");
      // The block widget sits in a margin-free root, like every drawn block.
      expect(refs!.parentElement!.className).toBe("cm-lp-blockroot");
    } finally {
      view.destroy();
    }
  });

  it("draws no list for a document that cites nothing, or for a deck", () => {
    for (const doc of ["# Paper\n\nNo citations here.\n", "---\nformat: revealjs\n---\n\n## Slide\n\nMaps [@axelrod1976].\n"]) {
      const view = mount(doc);
      try {
        expect(view.dom.querySelector(".cm-lp-refs")).toBeNull();
      } finally {
        view.destroy();
      }
    }
  });
});
