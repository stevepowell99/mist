// @vitest-environment jsdom
// (DOMPurify, which both renders go through, needs a DOM.)
import { describe, it, expect } from "vitest";
import { slideLiveHtml, slideThumbHtml } from "~/lib/slide-thumb";

/**
 * A slide heading's Pandoc attributes are read by the slides build, which puts
 * them on the slide. A slide drawn anywhere else (a Live view card, a library
 * thumbnail, the presenter rail) shows the heading without them, as the
 * document Preview does.
 */
describe("a slide drawn outside the deck", () => {
  const renders = (md: string) => [slideLiveHtml(md), slideThumbHtml(md)];

  it("does not show a heading that is only attributes", () => {
    for (const html of renders("## {.title-page .center .align-middle}\n\nA friendly tour.\n")) {
      expect(html).not.toContain("{.");
      expect(html).toContain("A friendly tour.");
    }
  });

  it("keeps a heading's words and drops its attributes", () => {
    for (const html of renders("## Our approach {.rounded #plan}\n\nText.\n")) {
      expect(html).toContain("Our approach");
      expect(html).not.toContain("rounded");
    }
  });

  it("leaves attributes inside code alone", () => {
    expect(slideLiveHtml("## Code\n\n```\n## x {.y}\n```\n")).toContain("{.y}");
  });
});
