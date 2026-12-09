// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { fenceBody, livePreview } from "~/lib/cm-live-preview";

/**
 * A drawn code block or diagram in Live view shows the fence's contents, not
 * the fence. A diagram handed its own ```mermaid and ``` lines does not parse,
 * so every diagram in Live view showed as its source text.
 */
const DIAGRAM = [
  "%%{init: {'theme':'base','themeVariables':{'fontFamily':'Helvetica, Arial, sans-serif','fontSize':'15px'}}}%%",
  "flowchart LR",
  '  a("Went to the group") --> b("Felt better")',
  "  b --> a",
].join("\n");

function mount(doc: string): EditorView {
  return new EditorView({
    state: EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), livePreview()] }),
    parent: document.body,
  });
}

describe("a fence's contents", () => {
  it("drops the fence lines, and keeps the last line of an unclosed fence", () => {
    expect(fenceBody("```mermaid\nflowchart LR\n  a --> b\n```")).toBe("flowchart LR\n  a --> b");
    expect(fenceBody("~~~py\nx = 1\n~~~")).toBe("x = 1");
    expect(fenceBody("```py\nx = 1\ny = 2")).toBe("x = 1\ny = 2");
    expect(fenceBody("```")).toBe("");
  });

  it("is what Live view hands mermaid, and what a code block shows", () => {
    const view = mount(`Before.\n\n\`\`\`mermaid\n${DIAGRAM}\n\`\`\`\n\n\`\`\`py\nx = 1\n\`\`\`\n`);
    try {
      // runMermaid swaps the code block for a div holding the source it parses.
      const diagram = view.dom.querySelector(".cm-lp-mermaid .mermaid, .cm-lp-mermaid code");
      expect(diagram?.textContent?.trim()).toBe(DIAGRAM);
      expect(view.dom.querySelector(".cm-lp-code code")?.textContent).toBe("x = 1");
    } finally {
      view.destroy();
    }
  });
});
