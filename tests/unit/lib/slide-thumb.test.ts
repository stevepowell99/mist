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

describe("a slide in Live view whose suggestion the slide split cut", () => {
  const el = (html: string) => {
    const d = document.createElement("div");
    d.innerHTML = html;
    return d;
  };

  it("marks up its own share and shows no stray delimiter", () => {
    // `{++## Two … ++}## Three` is one addition over a slide break.
    const opens = el(slideLiveHtml("{++## Two\n\nadded\n\n"));
    expect(opens.querySelector(".cm-addition h2")?.textContent).toBe("Two");
    const closes = el(slideLiveHtml("more added\n\n++}## Three\n\nbody\n"));
    expect(closes.querySelector(".cm-addition")?.textContent).toContain("more added");
    expect(closes.querySelector("h2")?.textContent).toBe("Three");
    for (const d of [opens, closes]) expect(d.textContent).not.toMatch(/\{\+\+|\+\+\}/);
  });

  it("keeps every anchor's position inside the slide", () => {
    const positions = [...el(slideLiveHtml("x++}## Three\n\nbody\n")).querySelectorAll("br[data-pos]")].map((b) =>
      Number(b.getAttribute("data-pos")),
    );
    expect(positions).toContain("x++}## Three\n\n".length);
    expect(positions.every((p) => p >= -3)).toBe(true);
  });
});
