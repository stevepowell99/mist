import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import { classSource } from "~/lib/cm-classes";

// "§" marks the cursor.
function offers(text: string): boolean {
  const pos = text.indexOf("§");
  const state = EditorState.create({ doc: text.replace("§", "") });
  return classSource(() => ["card"])(new CompletionContext(state, pos, false)) !== null;
}

describe("classSource", () => {
  it("offers classes inside a Pandoc attribute", () => {
    expect(offers("# Heading {.§}")).toBe(true);
    expect(offers("[span]{.§}")).toBe(true);
    expect(offers("::: {.§")).toBe(true);
    expect(offers("{++ added [x]{.§}++}")).toBe(true);
  });

  it("stays quiet at a full stop in prose", () => {
    expect(offers("Plain prose.§")).toBe(false);
    expect(offers("[a]{.b} then prose.§")).toBe(false);
  });

  it("stays quiet at a full stop inside a suggestion or comment", () => {
    expect(offers("{++ Reviewer addition.§++}")).toBe(false);
    expect(offers("We {++ add.§")).toBe(false);
    expect(offers("x {-- gone.§--}")).toBe(false);
    expect(offers("We {~~old~>new.§~~}")).toBe(false);
    expect(offers("{>>a note.§<<}")).toBe(false);
    expect(offers("{==marked.§==}")).toBe(false);
    expect(offers("[a]{.b} {++ text.§++}")).toBe(false);
  });
});
