// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { forceParsing, syntaxTree } from "@codemirror/language";
import type { Tree } from "@lezer/common";
import { editorMarkdown, editorParser } from "~/lib/cm-markdown";
import { criticMarkup } from "~/lib/cm-criticmarkup";
import { hideRanges, livePreview } from "~/lib/cm-live-preview";
import { markdownLineStyle } from "~/lib/cm-markdown-style";

/** Every node in `tree` as `name: text`, in document order. */
function nodes(tree: Tree, text: string): string[] {
  const out: string[] = [];
  tree.iterate({ enter: (n) => void out.push(`${n.name}: ${text.slice(n.from, n.to)}`) });
  return out;
}

const named = (text: string, name: string) =>
  nodes(editorParser.parse(text), text)
    .filter((n) => n.startsWith(`${name}: `))
    .map((n) => n.slice(name.length + 2));

describe("the editor's markdown parse and CriticMarkup", () => {
  it("reads a substitution as a node of its own, never as strikethrough", () => {
    const text = "A {~~old~>new~~} word.\n";
    expect(named(text, "CriticSubstitution")).toEqual(["{~~old~>new~~}"]);
    expect(named(text, "CriticMark")).toEqual(["{~~", "~>", "~~}"]);
    expect(named(text, "Strikethrough")).toEqual([]);
  });

  it("still reads a real strikethrough outside CriticMarkup", () => {
    const text = "Keep ~~this~~ and {~~old~>new~~}.\n";
    expect(named(text, "Strikethrough")).toEqual(["~~this~~"]);
    expect(named(text, "CriticSubstitution")).toEqual(["{~~old~>new~~}"]);
  });

  it("parses the markdown inside a span, each half of a substitution on its own", () => {
    const text = "{++**bold**++} and {~~*a*~>*b*~~} and {>>a `code` note<<}\n";
    expect(named(text, "CriticAddition")).toEqual(["{++**bold**++}"]);
    expect(named(text, "StrongEmphasis")).toEqual(["**bold**"]);
    expect(named(text, "Emphasis")).toEqual(["*a*", "*b*"]);
    expect(named(text, "InlineCode")).toEqual(["`code`"]);
    expect(named(text, "CriticComment")).toEqual(["{>>a `code` note<<}"]);
  });

  it("takes all five span types", () => {
    const text = "{++a++} {--b--} {~~c~>d~~} {==e==} {>>f<<}\n";
    expect(
      ["CriticAddition", "CriticDeletion", "CriticSubstitution", "CriticHighlight", "CriticComment"].map(
        (n) => named(text, n).length,
      ),
    ).toEqual([1, 1, 1, 1, 1]);
  });

  it("keeps markdown off the delimiters of a span that crosses paragraphs", () => {
    // `{~~` and `one~~` would otherwise pair as strikethrough in the first
    // paragraph, and `~>four~` read as subscript in the second.
    const text = "{~~one~~ two\n\nthree~>four~~}\n";
    expect(named(text, "Strikethrough")).toEqual([]);
    expect(named(text, "Subscript")).toEqual([]);
    expect(named(text, "CriticMark")).toEqual(["{~~", "~>", "~~}"]);
  });

  it("leaves code alone", () => {
    expect(named("Type `{~~a~>b~~}` as written.\n", "CriticSubstitution")).toEqual([]);
  });

  it("emphasis around a whole span still parses", () => {
    expect(named("**{++added++}**\n", "StrongEmphasis")).toEqual(["**{++added++}**"]);
  });
});

describe("block syntax behind a CriticMarkup delimiter", () => {
  it("reads a heading that opens or closes a long suggestion as a heading", () => {
    const text = "{++# Mapping three ways {#x}\n\nBody.\n\n++}# Positioning\n";
    expect(named(text, "ATXHeading1")).toEqual(["# Mapping three ways {#x}", "# Positioning"]);
    expect(named(text, "CriticMark")).toEqual(["{++", "++}"]);
  });

  it("looks through a whole comment before the delimiter", () => {
    const text = "{>> note <<}{--# Annex\n\nx --}\n";
    expect(named(text, "CriticComment")).toEqual(["{>> note <<}"]);
    expect(named(text, "ATXHeading1")).toEqual(["# Annex"]);
  });

  it("reads lists and quotes behind a delimiter, and a heading that ends a paragraph", () => {
    expect(named("{--- one\n- two--}\n", "ListItem")).toEqual(["- one", "- two--}"]);
    expect(named("{++> quoted++}\n", "Blockquote")).toEqual(["> quoted++}"]);
    expect(named("Para line\n++}# Heading\n", "ATXHeading1")).toEqual(["# Heading"]);
  });

  it("keeps a span that only starts a paragraph whole, inside the paragraph", () => {
    const text = "{++Added sentence.++} Then more.\n";
    expect(named(text, "Paragraph")).toEqual([text.trimEnd()]);
    expect(named(text, "CriticAddition")).toEqual(["{++Added sentence.++}"]);
  });

  it("hides the delimiter and the heading's hashes in Live view", () => {
    const text = "{>> note <<}{++## Added\n";
    const hides = hideRanges(text).map((r) => [text.slice(r.from, r.to), !!r.prefix]);
    expect(hides).toContainEqual(["## ", true]);
  });

  it("gives the line its heading style", () => {
    const view = new EditorView({
      state: EditorState.create({ doc: "{++## Added heading\n\n++}### Next\n", extensions: [editorMarkdown(), markdownLineStyle] }),
      parent: document.body,
    });
    try {
      const lines = [...view.contentDOM.querySelectorAll(".cm-line")];
      expect(lines[0].classList.contains("cm-h2")).toBe(true);
      expect(lines[2].classList.contains("cm-h3")).toBe(true);
    } finally {
      view.destroy();
    }
  });
});

describe("a substitution in Live view", () => {
  /** The classes on the element that holds `word` in the rendered editor. */
  const classesOf = (view: EditorView, word: string): string[] => {
    const walker = document.createTreeWalker(view.contentDOM, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent?.includes(word)) continue;
      const out: string[] = [];
      for (let el = n.parentElement; el && el !== view.contentDOM; el = el.parentElement) out.push(...el.classList);
      return out;
    }
    throw new Error(`${word} not rendered`);
  };

  it("draws the replacement unstruck, while a real strikethrough is struck", () => {
    const doc = "Keep ~~struck~~ and {~~oldtext~>newtext~~} here.\n";
    const view = new EditorView({
      state: EditorState.create({ doc, extensions: [editorMarkdown(), criticMarkup, livePreview()] }),
      parent: document.body,
    });
    // The first parse has a 20ms budget, which a busy test run can exceed.
    forceParsing(view, doc.length, 5000);
    try {
      expect(syntaxTree(view.state).length).toBe(doc.length);
      // The class the live highlight gives strikethrough, read off the real one.
      const struck = classesOf(view, "struck").filter((c) => !classesOf(view, "here").includes(c));
      expect(struck.length).toBeGreaterThan(0);
      const added = classesOf(view, "newtext");
      expect(added).toContain("cm-addition");
      expect(added.filter((c) => struck.includes(c))).toEqual([]);
      expect(classesOf(view, "oldtext").filter((c) => struck.includes(c))).toEqual([]);
      expect(classesOf(view, "oldtext")).toContain("cm-deletion");
    } finally {
      view.destroy();
    }
  });
});
