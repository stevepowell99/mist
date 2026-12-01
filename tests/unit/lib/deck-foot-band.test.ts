import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSlidesHtml } from "~/lib/slides-build";

/**
 * A deck with a footer or slide numbers reserves the foot band at the bottom of
 * every slide, so content never runs down to the footer line or under it; a deck
 * with neither keeps the whole slide. The geometry itself needs a browser (it was
 * measured live and in print); these guard the two halves it rests on.
 */
const opts = { drive: null, origin: "", driveToken: "", bust: "t" };
const revealDiv = (fm: string) =>
  buildSlidesHtml(`---\n${fm}\n---\n\n## A slide\n\nText.\n`, opts).match(/<div class="reveal[^"]*">/)?.[0];
const css = readFileSync(fileURLToPath(new URL("../../../app/styles/deck-base.css", import.meta.url)), "utf8");

describe("the foot band", () => {
  it("is switched on by a footer or slide numbers, and only by them", () => {
    expect(revealDiv("footer: Course 001")).toBe('<div class="reveal has-deck-foot">');
    expect(revealDiv("slide-number: true")).toBe('<div class="reveal has-deck-foot">');
    expect(revealDiv("slide-number: c/t")).toBe('<div class="reveal has-deck-foot">');
    expect(revealDiv("theme: causal-map")).toBe('<div class="reveal">');
    expect(revealDiv("slide-number: false")).toBe('<div class="reveal">');
  });

  it("is bottom padding, on screen and in print, and nothing that moves the clip or .place boxes", () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").split("}").map((r) => r.replace(/\s+/g, " ").trim());
    const band = rules.find((r) => /^\.reveal\.has-deck-foot \.slides section:not\(\.stack\)/.test(r));
    expect(band, "deck-base.css must reserve the band on .reveal.has-deck-foot slides").toBeTruthy();
    expect(band).toMatch(/padding-bottom: calc\(1\.2em \+ var\(--foot-band, \d+px\)\) !important/);
    // reveal's print sheet zeroes slide padding; the base rule restores it with
    // html.reveal-print, which outranks a selector without it
    expect(band).toContain("html.reveal-print .reveal.has-deck-foot .slides section:not(.stack)");
    // a border or height on the slide would clip overfull text above the footer
    // across the whole width and shift every pinned box
    for (const r of rules.filter((r) => r.includes("has-deck-foot"))) expect(r).not.toMatch(/border|height|overflow/);
  });
});
