import { describe, it, expect } from "vitest";
import {
  asCriticView,
  criticCloserLength,
  criticSpanAt,
  criticSpans,
  hasSuggestion,
  renderCriticHtml,
  renderCriticView,
  stripCritic,
} from "~/lib/critic";
import { listSuggestions } from "~/lib/cm-suggestion-actions";

describe("renderCriticHtml", () => {
  it("renders additions, deletions and highlights, and drops comments", () => {
    expect(renderCriticHtml("a {++new++} b")).toBe('a <span class="cm-addition">new</span> b');
    expect(renderCriticHtml("a {--old--} b")).toBe('a <span class="cm-deletion">old</span> b');
    expect(renderCriticHtml("a {==hi==} b")).toBe('a <span class="cm-highlight">hi</span> b');
    expect(renderCriticHtml("a {>>note<<} b")).toBe("a  b");
  });

  it("renders a substitution as old + new, leaving no delimiters for markdown", () => {
    // The `~~` used to reach marked and render as strikethrough, leaving the
    // braces and `~>` visible in the preview.
    const html = renderCriticHtml("would {~~like~>likely~~} code");
    expect(html).toBe(
      'would <span class="cm-deletion">like</span><span class="cm-addition">likely</span> code',
    );
    expect(html).not.toMatch(/[{}]|~[>~]/);
  });

  it("handles a substitution spanning lines", () => {
    expect(renderCriticHtml("x {~~a\nb~>c\nd~~} y")).toBe(
      'x <span class="cm-deletion">a\nb</span><span class="cm-addition">c\nd</span> y',
    );
  });

  it("opens a span after the block syntax of the line it opens", () => {
    expect(renderCriticHtml("{++# Added heading++}")).toBe('# <span class="cm-addition">Added heading</span>');
    expect(renderCriticHtml("{>>why<<}{--- item--}")).toBe('- <span class="cm-deletion">item</span>');
    expect(renderCriticHtml("{~~## Old~>New~~}")).toBe(
      '## <span class="cm-deletion">Old</span><span class="cm-addition">New</span>',
    );
    // A span inside a line's text stays where it is.
    expect(renderCriticHtml("# A {++b++}")).toBe('# A <span class="cm-addition">b</span>');
  });

  it("wraps a suggestion over whole blocks in a div, so its heading and table stay blocks", () => {
    const text = "Intro.\n\n{++# Mapping {#x}\n\n| a |\n|---|\n| 1 |\n\n++}# Positioning\n";
    expect(renderCriticHtml(text)).toBe(
      'Intro.\n\n<div class="cm-addition">\n\n# Mapping {#x}\n\n| a |\n|---|\n| 1 |\n\n</div>\n\n\n\n# Positioning\n',
    );
    expect(renderCriticHtml("Intro.\n\n{--- one\n- two--}\n\nEnd.")).toBe(
      'Intro.\n\n<div class="cm-deletion">\n\n- one\n- two\n\n</div>\n\n\n\nEnd.',
    );
  });

  it("keeps a span for a paragraph the suggestion only partly covers", () => {
    expect(renderCriticHtml("Keep {++added\n\nmore\n\nend++} rest")).toBe(
      'Keep <span class="cm-addition">added</span>\n\n<div class="cm-addition">\n\nmore\n\n</div>\n\n\n\n<span class="cm-addition">end</span> rest',
    );
    // Whole lines inside a paragraph are still part of it.
    expect(renderCriticHtml("Line one\n{++added\nmore++}\nLine three")).toBe(
      'Line one\n<span class="cm-addition">added\nmore</span>\nLine three',
    );
  });
});

describe("stripCritic", () => {
  it("accepts suggestions and drops comments", () => {
    expect(stripCritic("a {++new++} {--old--} {==hi==} {>>note<<}b")).toBe("a new  hi b");
    expect(stripCritic("would {~~like~>likely~~} code")).toBe("would likely code");
  });

  it("for Original, rejects suggestions and drops comments", () => {
    expect(stripCritic("a {++new++} {--old--} {==hi==} {>>note<<}b", "original")).toBe("a  old hi b");
    expect(stripCritic("would {~~like~>likely~~} code", "original")).toBe("would like code");
    expect(stripCritic("x {~~a\nb~>c\nd~~} y", "original")).toBe("x a\nb y");
  });

  it("Final and Original are each other's mirror on every kind of span", () => {
    const text = "p {++A++} q {--D--} r {~~O~>N~~} s {==H==} t {>>C<<} u";
    expect(stripCritic(text, "final")).toBe("p A q  r N s H t  u");
    expect(stripCritic(text, "original")).toBe("p  q D r O s H t  u");
  });
});

describe("criticSpanAt and criticCloserLength", () => {
  it("reads the span criticSpans finds, from its own start only", () => {
    const text = "x {~~a~>b~~} y {++c++}";
    expect(criticSpanAt(text, 2)).toEqual(criticSpans(text)[0]);
    expect(criticSpanAt(text, 15, 100)).toEqual(criticSpans(text, 100)[1]);
    expect(criticSpanAt(text, 0)).toBeNull();
    expect(criticSpanAt(text, 3)).toBeNull();
  });

  it("finds nothing for an opener that does not close in the text", () => {
    expect(criticSpanAt("a {~~b~>c", 2)).toBeNull();
  });

  it("measures closers and the separator", () => {
    expect(["++}", "--}", "~~}", "==}", "<<}", "~>", "~~", "+}"].map((d) => criticCloserLength(d, 0))).toEqual([
      3, 3, 3, 3, 3, 2, 0, 0,
    ]);
  });
});

describe("hasSuggestion and asCriticView", () => {
  it("counts additions, deletions and substitutions as suggestions, not comments or highlights", () => {
    expect(hasSuggestion("a {++b++}")).toBe(true);
    expect(hasSuggestion("a {--b--}")).toBe(true);
    expect(hasSuggestion("a {~~b~>c~~}")).toBe(true);
    expect(hasSuggestion("a {>>b<<} {==c==}")).toBe(false);
  });

  it("takes only the three view names", () => {
    expect(asCriticView("final")).toBe("final");
    expect(asCriticView("Final")).toBeNull();
    expect(asCriticView(undefined)).toBeNull();
  });
});

describe("renderCriticView", () => {
  it("marks up for Suggestions and gives plain text for Final and Original", () => {
    const text = "We {++warmly ++}welcome {--all --}visitors{>>why<<}.";
    expect(renderCriticView(text, "suggestions")).toBe(renderCriticHtml(text));
    expect(renderCriticView(text, "final")).toBe("We warmly welcome visitors.");
    expect(renderCriticView(text, "original")).toBe("We welcome all visitors.");
  });
});

describe("listSuggestions", () => {
  it("pairs an edit with the comment written beside it, either side", () => {
    const items = listSuggestions("a {--old--}{>>why<<} b {>>because<<} {++new++} c");
    expect(items.map((i) => [i.type, i.commentText])).toEqual([
      ["deletion", "why"],
      ["addition", "because"],
    ]);
  });

  it("does not pair a comment that is not touching the edit", () => {
    expect(listSuggestions("{--old--} some text {>>unrelated<<}")[0].commentText).toBeUndefined();
  });
});
