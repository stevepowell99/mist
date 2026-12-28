import { describe, it, expect } from "vitest";
import { rewriteImages } from "~/lib/asset-urls";

const ctx = {
  drive: { fileId: "F1", folderId: "D1", name: "doc.md" } as never,
  origin: "https://x.dev",
  driveToken: "T",
};

describe("rewriteImages", () => {
  it("resolves a plain relative image", () => {
    expect(rewriteImages("![a](img/x.png)", ctx)).toContain("/drive/asset?deck=F1&path=img/x.png&token=T");
  });

  it("resolves an angle-bracket path (the only way to write spaces)", () => {
    // The old pattern demanded a space-free src, so these stayed relative and 404ed.
    const out = rewriteImages("![a](<../600 How to/img/y.png>)", ctx);
    expect(out).toContain("path=../600%20How%20to/img/y.png");
  });

  it("renders an Obsidian image embed, which used to come out as plain text", () => {
    const out = rewriteImages("![[001 Papers/img/z.jpg]]", ctx);
    expect(out).toContain("![](");
    expect(out).toContain("path=001%20Papers/img/z.jpg");
  });

  it("keeps an embed alias as the alt text, and leaves a note embed alone", () => {
    expect(rewriteImages("![[img/z.jpg|a caption]]", ctx)).toContain("![a caption](");
    expect(rewriteImages("![[Some note]]", ctx)).toBe("![[Some note]]");
  });

  it("reads a percent-encoded path as the name it encodes, once", () => {
    // Obsidian writes a space as %20; the proxy must look up "Clipboard image.png".
    expect(rewriteImages("![](Clipboard%20image.png)", ctx)).toContain("path=Clipboard%20image.png&");
    expect(rewriteImages("![](<100% done.png>)", ctx)).toContain("path=100%25%20done.png&");
  });

  it("leaves absolute URLs untouched", () => {
    expect(rewriteImages("![a](https://e.com/i.png)", ctx)).toBe("![a](https://e.com/i.png)");
  });

  it("resolves a raw HTML image and keeps its other attributes", () => {
    // These were left relative, so a sized picture 404ed against the app origin.
    const out = rewriteImages('<img src="my%20pics/Bible%201.JPG" alt="a > b" style="max-width:330px;">', ctx);
    expect(out).toBe(
      '<img src="https://x.dev/drive/asset?deck=F1&amp;path=my%20pics/Bible%201.JPG&amp;token=T" alt="a > b" style="max-width:330px;">',
    );
    expect(rewriteImages("<IMG alt='x' src='img/x.png'/>", ctx)).toContain("path=img/x.png&amp;token=T");
    expect(rewriteImages("<img src=img/x.png>", ctx)).toContain("path=img/x.png&amp;token=T");
  });

  it("leaves an HTML image alone when its src needs no resolving", () => {
    for (const tag of ['<img src="https://e.com/i.png?a=1&b=2">', '<img src="/logo.png">', '<img data-src="img/x.png">', "<img alt='none'>"])
      expect(rewriteImages(tag, ctx)).toBe(tag);
  });

  it("leaves image syntax inside code as written", () => {
    const code = "Write `![a](img/x.png)` or:\n\n```html\n<img src=\"img/x.png\">\n```\n";
    expect(rewriteImages(code, ctx)).toBe(code);
  });
});
