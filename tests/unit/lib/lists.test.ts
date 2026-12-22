// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { ensureSyntaxTree } from "@codemirror/language";
import { hideRanges } from "~/lib/cm-live-preview";
import { editorMarkdown, editorParser } from "~/lib/cm-markdown";
import { listItemMark, listLabel, markLists } from "~/lib/lists";
import { renderDocumentHtml } from "~/lib/render-document";
import { livePreview } from "~/lib/cm-live-preview";

/** The marker each list item in `text` has, in order; items that are no list's are left out. */
function labels(text: string): string[] {
  const out: string[] = [];
  editorParser.parse(text).iterate({
    enter: (n) => {
      const m = listItemMark(n.node, (a, b) => text.slice(a, b));
      if (m) out.push(m.label);
    },
  });
  return out;
}

const html = (md: string, critic: "suggestions" | "final" | "original" = "suggestions") => {
  const div = document.createElement("div");
  div.innerHTML = renderDocumentHtml(md, { drive: null, origin: "", driveToken: "", bibLib: null, critic });
  return div;
};
/** Each list on the page: its start, how its markers print, and its number of items. */
const lists = (md: string, critic?: "final" | "original") =>
  [...html(md, critic).querySelectorAll("ol")].map((ol) => {
    const cls = [...ol.querySelectorAll('[class^="ol-"]')].find((s) => s.closest("ol") === ol)?.className ?? "";
    return [ol.start, cls, [...ol.children].filter((c) => c.tagName === "LI").length];
  });

describe("the number each list item has", () => {
  it("counts on from the first item, whatever the later ones are typed as", () => {
    expect(labels("1) foobar\n1) barfoo\n6) faz\n")).toEqual(["1)", "2)", "3)"]);
    expect(labels("4. a\n4. b\n\n9. c\n")).toEqual(["4.", "5.", "6."]);
    expect(labels("a. foo\na. bar\nm. baz\n")).toEqual(["a.", "b.", "c."]);
    expect(labels("c) foo\n\na) bar\n")).toEqual(["c)", "d)"]);
    expect(labels("A) foo\nA) bar\n")).toEqual(["A)", "B)"]);
    expect(listLabel(28, "lower", ".")).toBe("ab.");
  });

  it("starts a new list where the delimiter or the case changes", () => {
    expect(labels("1. a\n2) b\n2) c\n")).toEqual(["1.", "2)", "3)"]);
    expect(labels("a. a\na. b\nc) c\nc) d\n")).toEqual(["a.", "b.", "c)", "d)"]);
  });

  it("counts nested lists apart from the list they are in", () => {
    expect(labels("1. x\n   a. y\n   a. z\n1. w\n")).toEqual(["1.", "a.", "b.", "2."]);
    expect(labels("a. x\n   1) y\n   1) z\nb. w\n")).toEqual(["a.", "1)", "2)", "b."]);
  });

  it("counts an item a suggestion opens with the rest", () => {
    expect(labels("1) foo\n{++1) bar++}\n1) baz\n")).toEqual(["1)", "2)", "3)"]);
    expect(labels("a. foo\n{--a. bar--}\na. baz\n")).toEqual(["a.", "b.", "c."]);
    const skipping = hideRanges("a. foo\n{--a. bar--}\na. baz\n", { reading: "final" });
    expect(skipping.flatMap((r) => (r.show && "number" in r.show ? [r.show.number] : [])).pop()).toBe("b.");
  });

  it("leaves prose alone: a lone letter, initials, a line within a paragraph, code", () => {
    expect(labels("a. foo\n\nWords.\n")).toEqual([]);
    expect(labels("B. Russell\nA. Whitehead\n")).toEqual([]);
    expect(labels("The plan has a part\nb) and a part\nc) too\n")).toEqual([]);
    expect(labels("```\na. foo\na. bar\n```\n")).toEqual([]);
    expect(labels("B.  one\nB.  two\n")).toEqual(["B.", "C."]);
  });
});

describe("lists on the rendered page", () => {
  it("prints letters and brackets, and leaves an ordinary list as it was", () => {
    expect(lists("1. a\n1. b\n")).toEqual([[1, "", 2]]);
    expect(markLists("1. a\n1. b\n")).toBe("1. a\n1. b\n");
    expect(lists("1) foobar\n1) barfoo\n6) faz\n")).toEqual([[1, "ol-decimal-paren", 3]]);
    expect(lists("a. foo\na. bar\nm. baz\n")).toEqual([[1, "ol-lower", 3]]);
    expect(lists("c) foo\n\na) bar\n")).toEqual([[3, "ol-lower-paren", 2]]);
    expect(lists("Intro:\na. foo\nb. bar\n")).toEqual([[1, "ol-lower", 2]]);
  });

  it("keeps what is indented under an item in it", () => {
    expect(lists("a. foo\n   - x\n   - y\nb. bar\n\n   more\n")).toEqual([[1, "ol-lower", 2]]);
    expect(lists("1. x\n   a. y\n   a. z\n1. w\n")).toEqual([[1, "", 2], [1, "ol-lower", 2]]);
    expect(lists("- x\n  1) y\n  1) z\n")).toEqual([[1, "ol-decimal-paren", 2]]);
  });

  it("reads a list in a suggestion, a quote and a box", () => {
    expect(lists("a. foo\n{++a. bar++}\n")).toEqual([[1, "ol-lower", 2]]);
    expect(lists("> a. foo\n> a. bar\n")).toEqual([[1, "ol-lower", 2]]);
    expect(lists("::: {.box}\na. foo\na. bar\n:::\n")).toEqual([[1, "ol-lower", 2]]);
  });

  it("keeps the words as they were", () => {
    expect(html("a. foo **bar**\na. baz\n").textContent!.replace(/\s+/g, " ").trim()).toBe("foo bar baz");
    expect(html("```\na. foo\na. bar\n```\n").querySelector("code")!.textContent).toBe("a. foo\na. bar\n");
  });
});

describe("lists in Live view", () => {
  const numbers = (text: string) => hideRanges(text).flatMap((r) => (r.show && "number" in r.show ? [r.show.number] : []));

  it("shows each later item's own number, the first staying as typed", () => {
    expect(numbers("1) foobar\n1) barfoo\n6) faz\n")).toEqual(["2)", "3)"]);
    expect(numbers("a. foo\na. bar\nm. baz\n")).toEqual(["b.", "c."]);
  });
});

describe("Enter in a lettered list", () => {
  const enter = (doc: string, ext: unknown[] = []) => {
    const pos = doc.indexOf("|");
    const text = doc.replace("|", "");
    const state = EditorState.create({ doc: text, selection: { anchor: pos }, extensions: [editorMarkdown(), ...(ext as [])] });
    ensureSyntaxTree(state, text.length, 5000);
    const view = new EditorView({ state, parent: document.body });
    runScopeHandlers(view, new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }), "editor");
    const head = view.state.selection.main.head;
    const s = view.state.doc.toString();
    view.destroy();
    return `${s.slice(0, head)}|${s.slice(head)}`;
  };

  it("starts the next item, and an empty item ends the list", () => {
    expect(enter("a. foo|")).toBe("a. foo\nb. |");
    expect(enter("a. foo|", [livePreview()])).toBe("a. foo\nb. |");
    expect(enter("- x\n  a) foo|")).toBe("- x\n  a) foo\n  b) |");
    expect(enter("a. foo\nb. |")).toBe("a. foo\n|");
    expect(enter("a. foo\nb. |", [livePreview()])).toBe("a. foo\n|");
  });

  it("does not start a list from an initial", () => {
    expect(enter("e. coli|")).toBe("e. coli|");
  });
});
