import { describe, it, expect } from "vitest";
import { bibLibrary, parseBib, convertCitations, formatReferenceList } from "~/lib/citations";

const BIB = `
@article{powell2025,
  title = {A workflow for collecting stories},
  author = {Powell, Stephen and Smith, Jane},
  journal = {Evaluation},
  volume = {31},
  pages = {394-411},
  year = {2025},
  doi = {10.1177/example},
}

@book{friese2019single,
  title = {Qualitative Data Analysis},
  author = {Friese, Susanne},
  publisher = {Sage},
  year = {2019},
}
`;

describe("parseBib", () => {
  const lib = parseBib(BIB);
  it("indexes keys with family names and year", () => {
    expect(lib.get("powell2025")?.authors).toEqual(["Powell", "Smith"]);
    expect(lib.get("powell2025")?.year).toBe("2025");
    expect(lib.get("friese2019single")?.authors).toEqual(["Friese"]);
  });
  it("captures fields for the reference list", () => {
    expect(lib.get("powell2025")?.journal).toBe("Evaluation");
    expect(lib.get("powell2025")?.doi).toBe("10.1177/example");
  });
  it("reads a bare year, as Zotero exports it", () => {
    const z = parseBib("@article{k,\n  title = {T},\n  year = 2005,\n  journal = {J}\n}");
    expect(z.get("k")?.year).toBe("2005");
  });
  it("does not read urldate as date", () => {
    const z = parseBib("@misc{k,\n  urldate = {2023-01-02},\n  date = {2019-05}\n}");
    expect(z.get("k")?.year).toBe("2019");
  });
});

describe("bibLibrary", () => {
  it("is null for text without entries, so citations stay as typed", () => {
    expect(bibLibrary("")).toBeNull();
    expect(bibLibrary("  \n")).toBeNull();
    expect(bibLibrary("% a comment, and no entry")).toBeNull();
  });
  it("is the parsed library otherwise", () => {
    expect(bibLibrary(BIB)?.get("friese2019single")?.year).toBe("2019");
  });
  it("is what keeps an empty lookup from rendering every citation as (n.d.)", () => {
    expect(convertCitations("[@k]", parseBib("")).text).toBe("(n.d.)");
    expect(bibLibrary("")).toBeNull();
  });
});

describe("convertCitations", () => {
  const lib = parseBib(BIB);
  it("converts a bracket citation to parenthetical APA (two authors)", () => {
    const { text, usedKeys } = convertCitations("see [@powell2025]", lib);
    expect(text).toBe("see ([Powell & Smith 2025](https://doi.org/10.1177/example))");
    expect(usedKeys.has("powell2025")).toBe(true);
  });
  it("handles a locator and author suppression", () => {
    const { text } = convertCitations("[-@friese2019single, p. 5]", lib);
    expect(text).toBe("(2019, p. 5)");
  });
  it("3+ authors use et al.", () => {
    const lib3 = parseBib("@misc{k,author={A, X and B, Y and C, Z},year={2020}}");
    expect(convertCitations("[@k]", lib3).text).toBe("(A et al. 2020)");
  });
  it("converts a bare @key to narrative style", () => {
    const { text } = convertCitations("As @friese2019single shows", lib);
    expect(text).toBe("As Friese (2019) shows");
  });
  it("renders an unknown key as (n.d.)", () => {
    expect(convertCitations("[@nope]", lib).text).toBe("(n.d.)");
  });
});

describe("formatReferenceList", () => {
  const lib = parseBib(BIB);
  it("renders an APA reference list for used keys", () => {
    const html = formatReferenceList(new Set(["powell2025"]), lib);
    expect(html).toContain("<h2>References</h2>");
    expect(html).toContain("Powell, &amp; Smith (2025).");
    expect(html).toContain("<em>A workflow for collecting stories</em>");
    expect(html).toContain("https://doi.org/10.1177/example");
  });
  it("returns empty when nothing is cited", () => {
    expect(formatReferenceList(new Set(), lib)).toBe("");
  });
});
