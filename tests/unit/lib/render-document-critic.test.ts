// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { renderDocumentHtml } from "~/lib/render-document";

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
});
