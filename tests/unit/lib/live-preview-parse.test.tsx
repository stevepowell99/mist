// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { livePreview } from "~/lib/cm-live-preview";
import { suggestMode } from "~/lib/cm-suggest";

/**
 * Live preview against the markdown parser's own laziness.
 *
 * The parser does not read the document when the state is made. It reads the
 * first three thousand characters and leaves the rest to a background worker,
 * which catches up over idle callbacks and announces each chunk in a
 * transaction that changes neither the document, nor the selection, nor the
 * viewport. Anything that rebuilds decorations only on those three therefore
 * stops at whatever the tree happened to cover, which showed as raw `##` and
 * `**` down most of a real document until a keystroke happened to rebuild it.
 */

/** Count the block widgets (a rendered table or diagram) the state carries. */
/** Press an item of the menu a click on a drawn component opens. */
function chooseFromMenu(view: EditorView, label: string): void {
  const item = Array.from(view.dom.querySelectorAll(".cm-lp-editmenu button")).find((b) => b.textContent === label);
  expect(item).toBeTruthy();
  item!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
}

function blockWidgets(view: EditorView): number {
  let n = 0;
  for (const src of view.state.facet(EditorView.decorations)) {
    if (typeof src === "function") continue; // the view plugins' own sets
    const it = src.iter();
    while (it.value) {
      if ((it.value.spec as { widget?: unknown }).widget) n++;
      it.next();
    }
  }
  return n;
}

const padding = (lines: number) =>
  Array.from({ length: lines }, (_, i) => `Padding line ${i} with some words in it.\n\n`).join("");

describe("live preview and the lazy parse", () => {
  it("a long document is only partly parsed when its state is made", () => {
    const doc = padding(300);
    const state = EditorState.create({
      doc,
      extensions: [markdown({ base: markdownLanguage })],
    });
    expect(doc.length).toBeGreaterThan(4000);
    expect(syntaxTree(state).length).toBeLessThan(doc.length);
  });

  it("renders a table that the first parse did not reach", async () => {
    const doc = `${padding(100)}\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nEnd.\n`;
    const view = new EditorView({
      state: EditorState.create({
        doc,
        extensions: [markdown({ base: markdownLanguage }), livePreview()],
      }),
      parent: document.body,
    });
    try {
      // The table sits past the first parse, so nothing is rendered for it yet.
      expect(syntaxTree(view.state).length).toBeLessThan(doc.length);
      expect(blockWidgets(view)).toBe(0);

      // The background parse finishes and says so in a transaction that changes
      // nothing else. That has to be enough to rebuild. It runs on idle time, so
      // under a loaded machine (a full run with coverage) it takes longer: wait
      // for it, up to a limit, rather than for a fixed time.
      for (let i = 0; i < 100 && syntaxTree(view.state).length < doc.length; i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(syntaxTree(view.state).length).toBe(doc.length);
      expect(blockWidgets(view)).toBe(1);
    } finally {
      view.destroy();
    }
  });
});

describe("live preview over a deck", () => {
  const deck = (
    "---\nformat: revealjs\n---\n\n# Slide one\n\nfirst\n\n## Slide two\n\nsecond\n"
  );

  it("renders each slide as a card, hiding its raw markdown", () => {
    const view = new EditorView({
      state: EditorState.create({
        doc: deck,
        selection: { anchor: 0 },
        extensions: [markdown({ base: markdownLanguage }), livePreview()],
      }),
      parent: document.body,
    });
    try {
      expect(view.dom.querySelectorAll(".cm-lp-slide")).toHaveLength(2);
      expect(view.dom.textContent).not.toContain("# Slide one");
      expect(view.dom.textContent).not.toContain("## Slide two");
    } finally {
      view.destroy();
    }
  });

  it("never drops back to source, wherever the cursor is, and takes no typing", () => {
    const view = new EditorView({
      state: EditorState.create({
        doc: deck,
        selection: { anchor: deck.indexOf("first") },
        extensions: [markdown({ base: markdownLanguage }), livePreview()],
      }),
      parent: document.body,
    });
    try {
      expect(view.dom.querySelectorAll(".cm-lp-slide")).toHaveLength(2);
      // A deck in Live view is all drawn slides: nothing there to type into.
      expect(view.state.readOnly).toBe(true);
    } finally {
      view.destroy();
    }
  });

  it("a click inside a fenced-div panel lands on the paragraph it hit, not the slide start", () => {
    const panelDeck =
      "---\nformat: revealjs\n---\n\n# Slide one\n\n::: {.panel .navy .light}\n\n" +
      "First para.\n\nSecond para.\n\n:::\n";
    const view = new EditorView({
      state: EditorState.create({
        doc: panelDeck,
        selection: { anchor: 0 },
        extensions: [markdown({ base: markdownLanguage }), livePreview()],
      }),
      parent: document.body,
    });
    // jsdom does no layout, so every real rect is zero; fake one block per
    // anchor stepping down the page, the one thing `slideClickPos` relies on
    // (later blocks sit lower than earlier ones), so a click's y can be made
    // to land on a specific block the way a real click would.
    const blockTop = new Map<Element, number>();
    let y = 0;
    for (const a of view.dom.querySelectorAll("br[data-pos]")) {
      if (a.nextElementSibling) blockTop.set(a.nextElementSibling, y);
      y += 20;
    }
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const top = blockTop.get(this) ?? 0;
      return { top, bottom: top + 20, left: 0, right: 0, width: 0, height: 20, x: 0, y: top, toJSON() {} } as DOMRect;
    };
    try {
      const target = Array.from(view.dom.querySelectorAll("p")).find(
        (p) => p.textContent === "Second para.",
      )!;
      expect(target).toBeTruthy();
      // A click at the paragraph's own y, but landing on its parent (the
      // panel div) rather than the paragraph itself: exactly what a click on
      // the blank padding around real rendered text does, and the case that
      // broke when this matched the click's DOM target instead of its y.
      const clientY = target.getBoundingClientRect().top;
      target.parentElement!.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientY }),
      );
      // The click offers a menu; with no Split to open, its Split item puts the
      // cursor there.
      chooseFromMenu(view, "Edit in Split View");
      const head = view.state.selection.main.head;
      const secondParaAt = panelDeck.indexOf("Second para.");
      const closer = panelDeck.indexOf(":::", secondParaAt);
      // Landed in (or right at the start of) the second paragraph, not back at
      // the slide's own heading, which `posAtDOM` on the widget root alone
      // would have given.
      expect(head).toBeGreaterThanOrEqual(secondParaAt);
      expect(head).toBeLessThan(closer);
    } finally {
      Element.prototype.getBoundingClientRect = original;
      view.destroy();
    }
  });

});

describe("live view over a document: blocks stay drawn and open Split", () => {
  const doc =
    "# Title\n\nIntro words.\n\n::: {.card}\nIn the card.\n:::\n\n" +
    '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>\n\n' +
    "| a | b |\n| --- | --- |\n| 1 | 2 |\n\nEnd.\n";

  const mount = (text: string, anchor: number, opened: number[] = [], mode = "edit") =>
    new EditorView({
      state: EditorState.create({
        doc: text,
        selection: { anchor },
        extensions: [
          markdown({ base: markdownLanguage }),
          suggestMode(() => mode as "edit" | "suggest"),
          livePreview({ openSource: (pos) => opened.push(pos), getMode: () => mode }),
        ],
      }),
      parent: document.body,
    });

  const press = (view: EditorView, key: string) =>
    runScopeHandlers(view, new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }), "editor");

  it("draws the card, the SVG and the table wherever the cursor is", () => {
    const view = mount(doc, doc.indexOf("In the card"));
    try {
      expect(view.dom.querySelector(".cm-lp-part .card")).toBeTruthy();
      expect(view.dom.querySelector(".cm-lp-part svg")).toBeTruthy();
      expect(view.dom.querySelectorAll(".cm-lp-table table")).toHaveLength(1);
      expect(view.dom.textContent).not.toContain(":::");
      expect(view.dom.textContent).not.toContain("| --- |");
    } finally {
      view.destroy();
    }
  });

  it("each drawn block is the child of a margin-free root, so its margins count in the measured height", () => {
    const view = mount(doc, doc.indexOf("End"));
    try {
      const drawn = view.dom.querySelectorAll(".cm-lp-part, .cm-lp-slide, .cm-lp-block");
      expect(drawn.length).toBeGreaterThan(0);
      for (const el of drawn) {
        const root = el.parentElement!;
        expect(root.className).toBe("cm-lp-blockroot");
        expect(root.parentElement!.classList.contains("cm-content")).toBe(true);
      }
    } finally {
      view.destroy();
    }
  });

  it("a click on a table, a card or an SVG offers Split at that block", () => {
    const opened: number[] = [];
    const view = mount(doc, doc.indexOf("End"), opened);
    try {
      const cell = Array.from(view.dom.querySelectorAll(".cm-lp-table td")).find((td) => td.textContent === "2")!;
      cell.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      chooseFromMenu(view, "Edit in Split View");
      view.dom.querySelector(".cm-lp-part .card")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientY: 0 }));
      chooseFromMenu(view, "Edit in Split View");
      view.dom.querySelector(".cm-lp-part svg")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientY: 0 }));
      chooseFromMenu(view, "Edit in Split View");
      // The table at the cell clicked; the card and the SVG at their first line.
      expect(opened).toEqual([doc.indexOf("2 |"), doc.indexOf("::: {.card}"), doc.indexOf("<svg")]);
      // Live view itself did not move the cursor into the block.
      expect(view.state.selection.main.head).toBe(doc.indexOf("End"));
    } finally {
      view.destroy();
    }
  });

  it("a click on a part lands at its source after text was typed above it", () => {
    const opened: number[] = [];
    const view = mount(doc, doc.indexOf("Intro"), opened);
    try {
      const before = view.dom.querySelector(".cm-lp-part")!;
      view.dispatch({ changes: { from: doc.indexOf("Intro"), insert: "More. " } });
      // The part's DOM is kept across the edit (its source did not change), so
      // only a position read at click time is still right.
      const part = view.dom.querySelector(".cm-lp-part")!;
      expect(part).toBe(before);
      part.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientY: 0 }));
      chooseFromMenu(view, "Edit in Split View");
      expect(opened).toEqual([view.state.doc.toString().indexOf("::: {.card}")]);
    } finally {
      view.destroy();
    }
  });

  it("a table inside a drawn part is drawn by the part, never twice", () => {
    const text = "Words.\n\n::: {.panel}\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n:::\n";
    const view = mount(text, text.indexOf("| a"));
    try {
      expect(view.dom.querySelectorAll(".cm-lp-part table")).toHaveLength(1);
      expect(view.dom.querySelectorAll(".cm-lp-table")).toHaveLength(0);
    } finally {
      view.destroy();
    }
  });

  it("moves a caret placed inside a block out of it, and refuses typing there", () => {
    const view = mount(doc, doc.indexOf("End"));
    try {
      view.dispatch({ selection: { anchor: doc.indexOf("| 1 |") } });
      // It came from below, so it rests on the blank line above the table.
      expect(view.state.selection.main.head).toBe(doc.indexOf("| a |") - 1);
      const at = doc.indexOf("| 1 |");
      view.dispatch({ changes: { from: at, insert: "X" }, userEvent: "input.type" });
      expect(view.state.doc.toString()).toBe(doc);
    } finally {
      view.destroy();
    }
  });

  it("Backspace after a bold word deletes its last letter, and the empty word goes whole", () => {
    const text = "A **ab** c\n";
    const view = mount(text, text.indexOf(" c"));
    try {
      press(view, "Backspace");
      expect(view.state.doc.toString()).toBe("A **a** c\n");
      press(view, "Backspace");
      expect(view.state.doc.toString()).toBe("A  c\n");
    } finally {
      view.destroy();
    }
  });

  it("in suggest mode, Backspace after a hidden ++} shrinks that addition", () => {
    const text = "x {++ab++} y\n";
    const view = mount(text, text.indexOf(" y"), [], "suggest");
    try {
      press(view, "Backspace");
      expect(view.state.doc.toString()).toBe("x {++a++} y\n");
      press(view, "Backspace");
      // The last letter of a suggestion goes with its braces.
      expect(view.state.doc.toString()).toBe("x  y\n");
    } finally {
      view.destroy();
    }
  });

  it("in suggest mode, Backspace after struck text steps over it and strikes the next letter", () => {
    const text = "ab{--cd--} y\n";
    const view = mount(text, text.indexOf(" y"), [], "suggest");
    try {
      press(view, "Backspace");
      expect(view.state.doc.toString()).toBe(text);
      press(view, "Backspace");
      expect(view.state.doc.toString()).toBe("a{--bcd--} y\n");
    } finally {
      view.destroy();
    }
  });

  it("in suggest mode, typing at either edge of hidden braces lands in the right span", () => {
    const cases: [number, string][] = [
      ["x {++ab++}".length, "x {++abZ++} y\n"], // after the hidden ++}
      ["x {++ab".length, "x {++abZ++} y\n"], // before it
      ["x ".length, "x {++Zab++} y\n"], // before the hidden {++
    ];
    for (const [at, want] of cases) {
      const text = "x {++ab++} y\n";
      const view = mount(text, at, [], "suggest");
      try {
        view.dispatch({ changes: { from: at, insert: "Z" }, selection: { anchor: at + 1 }, userEvent: "input.type" });
        expect(view.state.doc.toString()).toBe(want);
      } finally {
        view.destroy();
      }
    }
  });

  it("Left and Right cross a hidden mark or a bullet in one press", () => {
    const text = "- one\n- two\n\nA **b** c\n";
    const view = mount(text, text.indexOf("two"));
    try {
      press(view, "ArrowLeft");
      expect(view.state.selection.main.head).toBe(text.indexOf("\n"));
      view.dispatch({ selection: { anchor: text.indexOf("**") } });
      press(view, "ArrowRight");
      // Past the hidden `**` and the letter after it: the press moved the caret.
      expect(view.state.selection.main.head).toBe(text.indexOf("b**") + 1);
    } finally {
      view.destroy();
    }
  });

  it("Ctrl+B with nothing selected bolds the word under the caret, and a second press unbolds it", () => {
    const text = "Some words here\n";
    const view = mount(text, text.indexOf("ords"));
    const ctrlB = () =>
      runScopeHandlers(view, new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true }), "editor");
    try {
      ctrlB();
      expect(view.state.doc.toString()).toBe("Some **words** here\n");
      view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf("ords") } });
      ctrlB();
      expect(view.state.doc.toString()).toBe(text);
    } finally {
      view.destroy();
    }
  });

  it("draws a hidden mark whole after a change to part of it", () => {
    const view = mount("Para\n\n## Heading\n", 0);
    try {
      view.dispatch({ changes: { from: 6, to: 8, insert: "###" } });
      const line = view.dom.querySelectorAll(".cm-line")[2];
      expect(line.textContent).toBe("Heading");
      expect([...line.querySelectorAll("span")].filter((e) => !e.textContent)).toHaveLength(1);
    } finally {
      view.destroy();
    }
  });

  it("Backspace at the start of a heading takes a level off, then makes it a paragraph", () => {
    const text = "Para\n\n## Heading\n";
    const view = mount(text, text.indexOf("Heading"));
    try {
      press(view, "Backspace");
      expect(view.state.doc.toString()).toBe("Para\n\n# Heading\n");
      press(view, "Backspace");
      expect(view.state.doc.toString()).toBe("Para\n\nHeading\n");
    } finally {
      view.destroy();
    }
  });
});

describe("live view with marks either side of a drawn block", () => {
  it("keeps the inline layer when the visible text is split around a one-line block", () => {
    // The viewport's visible ranges stop at each drawn block. Widened to whole
    // lines, the ranges either side of a block on one line (an inline SVG) both
    // take that line, and adding its marks twice, out of order, threw:
    // CodeMirror dropped the inline layer and every mark in the document showed.
    const doc =
      "# Blocks\n\nA **bold** word, a [link](https://example.com).\n\n" +
      "| a | b |\n| --- | --- |\n| 1 | 2 |\n\n" +
      '<svg viewBox="0 0 120 40" width="240"><rect x="2" y="2" width="116" height="36"/>' +
      '<text x="60" y="26">An **SVG** {.x}</text></svg>\n\nAfter the **svg**.\n';
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [markdown({ base: markdownLanguage }), livePreview()],
      }),
      parent: document.body,
    });
    try {
      expect(view.visibleRanges.length).toBeGreaterThan(1);
      const lines = [...view.dom.querySelectorAll(".cm-line")].map((l) => l.textContent).join("\n");
      expect(lines).not.toContain("# Blocks");
      expect(lines).not.toContain("**");
      expect(lines).not.toContain("](");
      expect(errors).toEqual([]);
    } finally {
      view.destroy();
      console.error = original;
    }
  });
});

describe("live preview over a document with an image", () => {
  it("keeps hiding marks rather than throwing the plugin away", async () => {
    const doc = "# Title\n\nSome **bold** text.\n\n![a picture](img/x.png)\n\nMore text.\n";
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: { anchor: doc.indexOf("More text") },
        extensions: [
          markdown({ base: markdownLanguage }),
          livePreview({ resolveSrc: (s) => `/proxy/${s}` }),
        ],
      }),
      parent: document.body,
    });
    try {
      // The plugin survived, so the heading's hashes are still hidden. A plugin
      // that threw is silently dropped by CodeMirror and every mark comes back.
      expect(view.dom.textContent).not.toContain("# Title");
      // The image markup was replaced too: either by the picture, or, where the
      // src will not load, by the widget's own missing-image note.
      expect(view.dom.textContent).not.toContain("![a picture]");
    } finally {
      view.destroy();
    }
  });
});
