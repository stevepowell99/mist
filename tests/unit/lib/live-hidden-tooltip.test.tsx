// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { forceParsing } from "@codemirror/language";
import { livePreview } from "~/lib/cm-live-preview";
import { editorMarkdown } from "~/lib/cm-markdown";
import { bibField, setBib } from "~/lib/cm-citations";
import { parseBib } from "~/lib/citations";

/**
 * Live view draws a citation as its reference, and a click on it used to place
 * no caret at all, so the key could only be reached from Split. A click now
 * puts the caret after it, and the tooltip over it offers Edit citation.
 */
const BIB = parseBib("@article{powell2020causal,\n title = {Causal mapping},\n author = {Powell, Stephen},\n year = {2020}\n}");
const DOC = "As shown [@powell2020causal] here.";

describe("a citation in Live view", () => {
  it("takes the caret after it on a click, and offers its key to edit", async () => {
    const view = new EditorView({
      state: EditorState.create({ doc: DOC, extensions: [markdown({ base: markdownLanguage }), bibField, livePreview()] }),
      parent: document.body,
    });
    try {
      view.dispatch({ effects: setBib.of(BIB) });
      const cite = view.dom.querySelector(".cm-lp-cite");
      expect(cite?.textContent).toBe("(Powell 2020)");
      cite!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      expect(view.state.selection.main.head).toBe(DOC.indexOf(" here"));
      // The tooltip is mounted on the next measure.
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const tip = view.dom.querySelector(".cm-lp-linktip");
      expect(tip?.textContent).toContain("@powell2020causal");
      expect(tip?.querySelector("button")?.textContent).toBe("Edit citation");
    } finally {
      view.destroy();
    }
  });
});

describe("an address in Live view", () => {
  it("draws a bare address, and a link whose words are one, as links, and offers the bare one to follow", async () => {
    const doc = "See www.example.org and [https://example.org/s](https://example.org/s) now.";
    const view = new EditorView({
      state: EditorState.create({ doc, extensions: [editorMarkdown(), livePreview()] }),
      parent: document.body,
    });
    try {
      forceParsing(view, doc.length, 5000);
      expect(view.dom.querySelector(".cm-line")?.textContent).toBe("See www.example.org and https://example.org/s now.");
      expect([...view.dom.querySelectorAll(".cm-lp-link")].map((e) => e.textContent)).toEqual([
        "www.example.org",
        "https://example.org/s",
      ]);
      view.dispatch({ selection: { anchor: doc.indexOf("example.org and") } });
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const tip = view.dom.querySelector(".cm-lp-linktip");
      expect(tip?.textContent).toBe("www.example.orgEdit link");
      expect(tip?.querySelector("a")?.getAttribute("href")).toBe("http://www.example.org");
      tip!.querySelector("button")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      const sel = view.state.selection.main;
      expect(view.state.sliceDoc(sel.from, sel.to)).toBe("www.example.org");
    } finally {
      view.destroy();
    }
  });
});

describe("a box in Live view", () => {
  it("offers its classes from anywhere inside it, and Edit shows its fence", async () => {
    const doc = "Intro.\n\n::: {.panel .teal}\nInside the box.\n:::\n\nAfter.\n";
    const view = new EditorView({
      state: EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), livePreview()] }),
      parent: document.body,
    });
    const lines = () => [...view.dom.querySelectorAll(".cm-line")].map((l) => l.textContent);
    try {
      expect(lines()).not.toContain("::: {.panel .teal}");
      view.dispatch({ selection: { anchor: doc.indexOf("the box") } });
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const tip = view.dom.querySelector(".cm-lp-linktip");
      expect(tip?.textContent).toBe(".panel .tealEdit style");
      tip!.querySelector("button")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      expect(lines()).toContain("::: {.panel .teal}");
      const sel = view.state.selection.main;
      expect(view.state.sliceDoc(sel.from, sel.to)).toBe(".panel .teal");
    } finally {
      view.destroy();
    }
  });
});
