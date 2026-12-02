// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { assetsChanged, livePreview } from "~/lib/cm-live-preview";
import { deckLiveCss, slideSection } from "~/lib/slides-build";
import { slideLiveHtml } from "~/lib/slide-thumb";

/**
 * A deck's slide in Live view is drawn as the deck draws it: a section on a
 * `.reveal` stage, with the heading's classes and background, the deck's foot
 * band, and images through the document's asset proxy. A slide's picture was
 * missing from Live view because its relative src never reached the proxy.
 */
const resolve = (src: string) => (/^https?:/.test(src) ? src : `https://x.dev/drive/asset?path=${src}&token=T`);

function mount(doc: string, resolveSrc = resolve): EditorView {
  return new EditorView({
    state: EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), livePreview({ resolveSrc })] }),
    parent: document.body,
  });
}

const DECK = [
  "---",
  "format: revealjs",
  "footer: A talk · 3 December 2026",
  "---",
  "",
  "## Take the interview {.align-middle .dark}",
  "",
  "![](img/qr.png)",
  "",
  "## Pictured {background-image=\"img/bg.jpg\"}",
  "",
  "words",
  "",
  "# A divider",
  "",
].join("\n");

describe("a deck's slide in Live view", () => {
  it("is a section on a .reveal stage, carrying the heading's classes", () => {
    const view = mount(DECK);
    try {
      // jsdom's viewport is short, so only the first cards are drawn.
      const sections = view.dom.querySelectorAll(".cm-lp-slide > .reveal > .slides > section");
      expect(sections.length).toBeGreaterThanOrEqual(2);
      expect(sections[0].classList.contains("present")).toBe(true);
      expect(sections[0].classList.contains("align-middle")).toBe(true);
      expect(sections[0].classList.contains("dark")).toBe(true);
    } finally {
      view.destroy();
    }
  });

  it("loads its images through the document's resolver", () => {
    const view = mount(DECK);
    try {
      const img = view.dom.querySelector<HTMLImageElement>(".cm-lp-slide img");
      expect(img?.getAttribute("src")).toBe("https://x.dev/drive/asset?path=img/qr.png&token=T");
      const pictured = view.dom.querySelectorAll<HTMLElement>(".cm-lp-slide section")[1];
      expect(pictured.style.backgroundImage).toContain("drive/asset?path=img/bg.jpg");
    } finally {
      view.destroy();
    }
  });

  it("gives a divider the theme's divider colour, as the deck does", () => {
    const view = mount("---\nformat: revealjs\n---\n\n# A divider\n\n## Next\n\ntext\n");
    try {
      const divider = view.dom.querySelector<HTMLElement>(".cm-lp-slide section")!;
      expect(divider.style.backgroundColor).toBe("var(--divider-bg, var(--slide-bg))");
    } finally {
      view.destroy();
    }
  });

  it("keeps the deck's foot band and shows its footer", () => {
    const view = mount(DECK);
    try {
      const stage = view.dom.querySelector(".cm-lp-slide > .reveal");
      expect(stage?.classList.contains("has-deck-foot")).toBe(true);
      expect(stage?.querySelector(".deck-footer")?.textContent).toBe("A talk · 3 December 2026");
    } finally {
      view.destroy();
    }
  });

  it("redraws its images when the asset context changes", () => {
    let token = "OLD";
    const view = mount(DECK, (src) => `https://x.dev/drive/asset?path=${src}&token=${token}`);
    try {
      expect(view.dom.querySelector(".cm-lp-slide img")?.getAttribute("src")).toContain("token=OLD");
      token = "NEW";
      view.dispatch({ effects: assetsChanged.of(null) });
      expect(view.dom.querySelector(".cm-lp-slide img")?.getAttribute("src")).toContain("token=NEW");
    } finally {
      view.destroy();
    }
  });

  it("draws no card for a <style> block before the first slide, as the deck has none", () => {
    const view = mount("---\nformat: revealjs\n---\n\n<style>\n.reveal h2 { color: red; }\n</style>\n\n## First\n\ntext\n");
    try {
      const cards = view.dom.querySelectorAll(".cm-lp-slide");
      expect(cards).toHaveLength(1);
      expect(cards[0].querySelector("h2")?.textContent).toBe("First");
    } finally {
      view.destroy();
    }
  });

  it("keeps a hidden slide in view, dimmed, without the class that would hide it", () => {
    const view = mount("---\nformat: revealjs\n---\n\n## Spare {.hidden}\n\nnot shown in the deck\n");
    try {
      const card = view.dom.querySelector(".cm-lp-slide");
      expect(card?.classList.contains("cm-lp-slide-hidden")).toBe(true);
      expect(card?.querySelector("section")?.classList.contains("hidden")).toBe(false);
    } finally {
      view.destroy();
    }
  });
});

describe("slideSection", () => {
  it("reads a heading behind a CriticMarkup opener", () => {
    expect(slideSection("{++## Added {.center}\n\ntext\n", resolve).classes).toEqual(["center"]);
  });

  it("reads nothing from a slide without a heading", () => {
    expect(slideSection("just text\n", resolve)).toEqual({ classes: [], background: [], hidden: false });
  });
});

describe("slideLiveHtml with a resolver", () => {
  it("resolves images without moving the click anchors", () => {
    const src = "## A\n\n![](img/a.png)\n\nafter\n";
    const html = slideLiveHtml(src, null, resolve);
    expect(html).toContain("https://x.dev/drive/asset?path=img/a.png&amp;token=T");
    const plain = slideLiveHtml(src);
    const positions = (h: string) => [...h.matchAll(/data-pos="(\d+)"/g)].map((m) => m[1]);
    expect(positions(html)).toEqual(positions(plain));
  });
});

describe("deckLiveCss", () => {
  it("nests the deck's own <style> under the card, with any @import first", () => {
    const md = "---\nformat: revealjs\n---\n\n<style>\n@import url(x.css);\n.reveal h2 { font-size: 1.1em; }\n</style>\n\n## A\n";
    const css = deckLiveCss(md);
    expect(css).toMatch(/\.cm-lp-slide \{\s*\n\s*\.reveal h2 \{ font-size: 1\.1em; \}/);
    expect(css.indexOf("@import url(x.css)")).toBeLessThan(css.indexOf(".cm-lp-slide {"));
    expect(css.slice(css.indexOf(".cm-lp-slide {"))).not.toContain("@import");
  });
});
