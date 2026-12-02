// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { renderDocumentHtml } from "~/lib/render-document";
import { anchoredBlock } from "~/lib/source-anchors";

const ctx = { origin: "https://x.test", drive: null, driveToken: null } as never;

describe("document preview: CriticMarkup", () => {
  it("renders a one-line suggestion", () => {
    const html = renderDocumentHtml("Safe to {--delete--}{++ok++}.", ctx);
    expect(html).not.toContain("{++");
  });
  it("renders a suggestion that runs over several lines", () => {
    const html = renderDocumentHtml("Safe.{++ [A1] a0 a1\nB line b0\nC line c0++}\n\nNext para.", ctx);
    expect(html).not.toContain("{++");
    expect(html).not.toContain("++}");
  });
  it("renders a suggestion that starts with a bracketed word", () => {
    const html = renderDocumentHtml("Safe.{++ [A1] a0++} end", ctx);
    expect(html).not.toContain("{++");
  });

  describe("the Suggestions / Final / Original views", () => {
    const text = "We {++**warmly** ++}welcome {--all --}{~~guests~>visitors~~}{>>a note<<}.";
    const plain = (html: string) => html.replace(/<[^>]+>/g, "").trim();

    it("Suggestions marks both sides up and drops the comment", () => {
      const html = renderDocumentHtml(text, ctx);
      expect(html).toContain('class="cm-addition"');
      expect(html).toContain('class="cm-deletion"');
      expect(html).not.toContain("a note");
    });

    it("Final shows every suggestion accepted, as plain rendered text", () => {
      const html = renderDocumentHtml(text, { ...ctx, critic: "final" });
      expect(html).not.toMatch(/cm-addition|cm-deletion/);
      expect(html).toContain("<strong>warmly</strong>");
      expect(plain(html)).toBe("We warmly welcome visitors.");
    });

    it("Original shows every suggestion rejected", () => {
      const html = renderDocumentHtml(text, { ...ctx, critic: "original" });
      expect(html).not.toMatch(/cm-addition|cm-deletion|warmly/);
      expect(plain(html)).toBe("We welcome all guests.");
    });
  });

  describe("a suggestion that opens or closes on a heading's line", () => {
    const text =
      "Intro.\n\n{++# Mapping three ways {#opposites}\n\nBody.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n++}# Positioning\n\nEnd.\n";
    const dom = (view: "suggestions" | "final" | "original") => {
      const el = document.createElement("div");
      el.innerHTML = renderDocumentHtml(text, { ...ctx, critic: view });
      return el;
    };
    const headings = (el: HTMLElement) => [...el.querySelectorAll("h1")].map((h) => h.textContent);

    it("reads both headings as headings in Suggestions, with the added blocks marked", () => {
      const el = dom("suggestions");
      expect(headings(el)).toEqual(["Mapping three ways", "Positioning"]);
      const added = el.querySelector("div.cm-addition")!;
      expect(added.querySelector("h1")?.textContent).toBe("Mapping three ways");
      expect(added.querySelector("table")).not.toBeNull();
      expect(el.textContent).not.toMatch(/\{\+\+|\+\+\}|#/);
    });

    it("gives every block after the suggestion an anchor that finds it", () => {
      const el = dom("suggestions");
      const marks = [...el.querySelectorAll("br[data-pos]")].map((br) => [
        Number(br.getAttribute("data-pos")),
        anchoredBlock(br, el)?.textContent,
      ]);
      expect(marks).toContainEqual([text.indexOf("++}# Positioning"), "Positioning"]);
    });

    it("keeps the headings in Final and drops the added section in Original", () => {
      expect(headings(dom("final"))).toEqual(["Mapping three ways", "Positioning"]);
      expect(headings(dom("original"))).toEqual(["Positioning"]);
    });
  });
});
