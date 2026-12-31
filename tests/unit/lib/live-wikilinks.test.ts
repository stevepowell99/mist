// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { livePreview } from "~/lib/cm-live-preview";
import { editorMarkdown } from "~/lib/cm-markdown";
import { slideLiveHtml } from "~/lib/slide-thumb";

/**
 * A wikilink in a part of a document that Live view draws (a table, a box
 * holding one) is a link there, as in the document Preview. A deck's slide
 * keeps it as written, since the slides build does not resolve wikilinks.
 */

// The Garden's form in a table: the alias's pipe is escaped, so it does not
// end the cell.
const LINK = String.raw`[[005 X ((x))\|words]]`;
const TABLE = `| Claim | Note |\n| --- | --- |\n| see ${LINK} here | second |\n| ${LINK} | last |\n`;
const HREF = "https://garden.causalmap.app/x/";

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});

function mount(doc: string, opened: number[] = []): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [editorMarkdown(), livePreview({ openSource: (pos) => opened.push(pos) })] }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

const press = (el: Element) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));

/** Where Edit in Split View opens after a press on `el`. */
function openedAt(view: EditorView, opened: number[], el: Element): number {
  press(el);
  const items = [...view.dom.querySelectorAll(".cm-lp-editmenu button")];
  press(items.find((b) => b.textContent === "Edit in Split View")!);
  return opened[opened.length - 1];
}

describe("a wikilink in a part of a document drawn in Live view", () => {
  it("is a link in a table, with its alias as its words", () => {
    const view = mount(`Intro.\n\n${TABLE}\nEnd.\n`);
    const links = view.dom.querySelectorAll(".cm-lp-table a.md-wikilink");
    expect(links).toHaveLength(2);
    expect(links[0].textContent).toBe("words");
    expect(links[0].getAttribute("href")).toBe(HREF);
    expect(view.dom.querySelector(".cm-lp-table")!.textContent).not.toContain("[[");
  });

  it("is a link in a table inside a panel", () => {
    const view = mount(`Intro.\n\n::: {.panel}\n\nSee ${LINK.replace("\\", "")}.\n\n${TABLE}\n:::\n\nEnd.\n`);
    const part = view.dom.querySelector(".cm-lp-part")!;
    expect([...part.querySelectorAll("a.md-wikilink")].map((a) => a.textContent)).toEqual(["words", "words", "words"]);
    expect(part.textContent).not.toContain("[[");
  });

  it("stays as written inside code", () => {
    const view = mount("Intro.\n\n| a |\n| --- |\n| `[[Page]]` |\n\nEnd.\n");
    expect(view.dom.querySelector(".cm-lp-table code")!.textContent).toBe("[[Page]]");
  });

  it("moves no click anchor", () => {
    const src = `First.\n\n${TABLE}\nLast [[Page]].\n`;
    const positions = (html: string) => [...html.matchAll(/data-pos="(\d+)"/g)].map((m) => Number(m[1]));
    const drawn = positions(slideLiveHtml(src, null, undefined, null, true));
    expect(drawn).toEqual([0, src.indexOf("| Claim"), src.indexOf("Last")]);
    expect(drawn).toEqual(positions(slideLiveHtml(src)));
  });
});

describe("a click in a table holding wikilinks", () => {
  const doc = `Intro.\n\n${TABLE}\nEnd.\n`;
  const cell = (view: EditorView, row: number, col: number) =>
    view.dom.querySelectorAll(".cm-lp-table tbody tr")[row].children[col];

  it("opens the cell clicked, past an escaped pipe in the cell before", () => {
    const opened: number[] = [];
    const view = mount(doc, opened);
    expect(openedAt(view, opened, cell(view, 0, 0))).toBe(doc.indexOf("see [["));
    expect(openedAt(view, opened, cell(view, 0, 1))).toBe(doc.indexOf("second"));
    expect(openedAt(view, opened, cell(view, 1, 1))).toBe(doc.indexOf("last"));
  });
});

describe("a wikilink on a deck's slide", () => {
  it("stays as written, as the slides build leaves it", () => {
    const view = mount(`---\nformat: revealjs\n---\n\n## One\n\nSee [[005 X ((x))|words]].\n\n${TABLE}`);
    const card = view.dom.querySelector(".cm-lp-slide section")!;
    expect(card.querySelector(".md-wikilink")).toBeNull();
    expect(card.querySelector("p")!.textContent).toBe("See [[005 X ((x))|words]].");
    expect(card.querySelector("td")!.textContent).toBe("see [[005 X ((x))|words]] here");
  });
});
