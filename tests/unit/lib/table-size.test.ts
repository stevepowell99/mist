import { describe, expect, it } from "vitest";
import { sizeTables, tableSizeClass, wordCount } from "~/lib/table-size";

const table = (cells: string[]) =>
  `<table>\n<thead><tr><th>A</th></tr></thead>\n<tbody>${cells.map((c) => `<tr><td>${c}</td></tr>`).join("")}</tbody></table>`;

describe("a table's size by its words (sizeTables)", () => {
  it("counts words in any script, not by spaces alone", () => {
    expect(wordCount("one two, three")).toBe(3);
    expect(wordCount("un deux trois quatre")).toBe(4);
    // Chinese has no spaces between words; the segmenter still finds them.
    expect(wordCount("我们今天去学校学习中文")).toBeGreaterThan(3);
  });

  it("steps down at 30, 100 and 250 words", () => {
    expect(tableSizeClass(30)).toBeNull();
    expect(tableSizeClass(31)).toBe("table-small");
    expect(tableSizeClass(101)).toBe("table-smaller");
    expect(tableSizeClass(251)).toBe("table-smallest");
  });

  it("classes each table by its own words and leaves a short one alone", () => {
    const short = table(["a few words"]);
    const long = table(Array.from({ length: 40 }, (_, i) => `word${i}`));
    const html = `<p>Before</p>${short}${long}`;
    const out = sizeTables(html);
    expect(out).toContain(short);
    expect(out).toContain('<table class="table-small">');
    expect(out.match(/<table/g)).toHaveLength(2);
  });

  it("adds to a table's own class and does not count markup or entities", () => {
    const words = Array.from({ length: 35 }, () => "w").join(" ");
    expect(sizeTables(`<table class="x"><tr><td>${words}</td></tr></table>`)).toContain('class="table-small x"');
    const marked = Array.from({ length: 20 }, () => '<span class="hl">w</span>&amp;').join(" ");
    expect(sizeTables(`<table><tr><td>${marked}</td></tr></table>`)).not.toContain("table-small");
  });
});
