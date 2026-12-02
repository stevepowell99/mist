// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { livePreview, showHere, shownSource } from "~/lib/cm-live-preview";
import { readingExt } from "~/lib/reading";

/**
 * A click on a drawn component offers Edit here or Edit in Split View (Steve,
 * 1 December 2026). Edit here shows the component's markdown in place while the
 * caret stays inside it.
 */

const table = "Intro.\n\n| A | B |\n|---|---|\n| x | y |\n\nAfter.\n";
const tableFrom = table.indexOf("| A");
const tableTo = table.indexOf("\n\nAfter");

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) {
    v.dom.parentElement?.remove();
    v.destroy();
  }
});

function open(doc: string, openSource?: (pos: number) => void): EditorView {
  const parent = document.createElement("div");
  document.body.append(parent);
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), livePreview({ openSource })] }),
    parent,
  });
  views.push(view);
  return view;
}

async function drawn(view: EditorView, selector: string): Promise<HTMLElement> {
  let el = view.dom.querySelector<HTMLElement>(selector);
  for (let i = 0; i < 100 && !el; i++) {
    await new Promise((r) => setTimeout(r, 20));
    el = view.dom.querySelector<HTMLElement>(selector);
  }
  expect(el).not.toBeNull();
  return el!;
}

const press = (el: Element) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));

describe("Edit here", () => {
  it("stays while the caret is inside, maps through typing, and ends when the caret leaves", () => {
    const view = open(table);
    showHere(view, { from: tableFrom, to: tableTo }, tableFrom + 2);
    expect(shownSource(view.state)).toEqual({ from: tableFrom, to: tableTo });
    expect(view.dom.querySelector(".cm-lp-table")).toBeNull();
    view.dispatch({ changes: { from: tableTo, insert: "\n| p | q |" }, selection: { anchor: tableTo + 10 }, userEvent: "input.type" });
    expect(shownSource(view.state)).toEqual({ from: tableFrom, to: tableTo + 10 });
    view.dispatch({ selection: { anchor: 0 }, userEvent: "select" });
    expect(shownSource(view.state)).toBeNull();
  });

  it("edits the shown markdown as plain text: typing over a link's address replaces it", () => {
    const doc = "See [the site](https://example.com) now.\n";
    const view = open(doc);
    const url = doc.indexOf("https");
    showHere(view, { from: doc.indexOf("["), to: doc.indexOf(" now") }, url, url + "https://example.com".length);
    view.dispatch({ ...view.state.replaceSelection("https://causalmap.app"), userEvent: "input.type" });
    expect(view.state.doc.toString()).toBe("See [the site](https://causalmap.app) now.\n");
  });

  it("lets a deck's slide be typed into while it is shown", () => {
    const deck = "---\nformat: revealjs\n---\n\n## One\n\nText\n\n---\n\n## Two\n\nMore\n";
    const view = open(deck);
    expect(view.state.readOnly).toBe(true);
    const from = deck.indexOf("## One");
    showHere(view, { from, to: deck.indexOf("\n\n---\n\n## Two") }, from);
    expect(view.state.readOnly).toBe(false);
  });
});

describe("the menu a click on a drawn component offers", () => {
  it("offers Edit here and Edit in Split View", async () => {
    const opened: number[] = [];
    const view = open(table, (pos) => opened.push(pos));
    press(await drawn(view, ".cm-lp-table td"));
    const items = [...view.dom.querySelectorAll(".cm-lp-editmenu button")].map((b) => b.textContent);
    expect(items).toEqual(["Edit here", "Edit in Split View"]);
    press(view.dom.querySelectorAll(".cm-lp-editmenu button")[1]);
    expect(opened).toHaveLength(1);
    expect(view.dom.querySelector(".cm-lp-editmenu")).toBeNull();
  });

  it("Edit here shows the table as written, with the caret inside", async () => {
    const view = open(table, () => {});
    press(await drawn(view, ".cm-lp-table td"));
    press(view.dom.querySelector(".cm-lp-editmenu button")!);
    expect(shownSource(view.state)).toEqual({ from: tableFrom, to: tableTo });
    expect(view.dom.querySelector(".cm-lp-table")).toBeNull();
    const head = view.state.selection.main.head;
    expect(head >= tableFrom && head <= tableTo).toBe(true);
  });

  it("does nothing in Final or Original, and never opens Split by itself", async () => {
    for (const reading of ["final", "original"] as const) {
      const opened: number[] = [];
      const parent = document.createElement("div");
      document.body.append(parent);
      const view = new EditorView({
        state: EditorState.create({
          doc: table,
          extensions: [markdown({ base: markdownLanguage }), livePreview({ openSource: (pos) => opened.push(pos) }), readingExt(reading)],
        }),
        parent,
      });
      views.push(view);
      press(await drawn(view, ".cm-lp-table td"));
      expect(view.dom.querySelector(".cm-lp-editmenu")).toBeNull();
      expect(opened).toEqual([]);
    }
  });

  it("closes on a click elsewhere", async () => {
    const view = open(table, () => {});
    press(await drawn(view, ".cm-lp-table td"));
    expect(view.dom.querySelector(".cm-lp-editmenu")).not.toBeNull();
    press(document.body);
    expect(view.dom.querySelector(".cm-lp-editmenu")).toBeNull();
  });
});
