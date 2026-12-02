import { describe, it, expect } from "vitest";
import { extractOutlineFromText, headingTitle, isHiddenHeading, moveSection, toggleHiddenText } from "~/lib/outline";

describe("outline hide/unhide", () => {
  it("detects hidden headings", () => {
    expect(isHiddenHeading('## Slide {visibility="hidden"}')).toBe(true);
    expect(isHiddenHeading("## Slide {.center .hidden}")).toBe(true);
    expect(isHiddenHeading("## Slide {.center}")).toBe(false);
    expect(isHiddenHeading("## Slide")).toBe(false);
  });

  it("reads the display title without the attribute block", () => {
    expect(headingTitle('Slide two {.center background-color="#000"}')).toBe("Slide two");
    expect(headingTitle("Plain heading")).toBe("Plain heading");
    expect(headingTitle("{.center .title-page}")).toBe("untitled");
  });

  it("hides a plain heading by appending the marker", () => {
    expect(toggleHiddenText("## Slide two")).toBe('## Slide two {visibility="hidden"}');
  });

  it("hides a heading that already has an attribute block", () => {
    expect(toggleHiddenText("# Title {.center .title-page}")).toBe(
      '# Title {.center .title-page visibility="hidden"}',
    );
  });

  it("unhides by removing the marker and any empty block", () => {
    expect(toggleHiddenText('## Slide two {visibility="hidden"}')).toBe("## Slide two");
    expect(toggleHiddenText('# Title {.center visibility="hidden"}')).toBe("# Title {.center}");
  });

  it("round-trips hide then unhide", () => {
    const orig = "## Slide {.center}";
    expect(toggleHiddenText(toggleHiddenText(orig))).toBe(orig);
  });
});

describe("headings behind CriticMarkup", () => {
  const text = "# Intro\n\n{++# Mapping three ways {#x}\n\nBody.\n\n++}# Positioning\n\n{++## Added++}\n";

  it("lists a heading that opens or closes a suggestion, titled as Final reads it", () => {
    const items = extractOutlineFromText(text);
    expect(items.map((i) => [i.level, i.title])).toEqual([
      [1, "Intro"],
      [1, "Mapping three ways"],
      [1, "Positioning"],
      [2, "Added"],
    ]);
    // The item still covers its whole line, for hide and unhide.
    expect(text.slice(items[2].pos, items[2].pos + items[2].len)).toBe("++}# Positioning");
  });

  it("refuses a move that would cut a suggestion in two", () => {
    const items = extractOutlineFromText(text);
    expect(moveSection(items, text, 1, 0)).toBeNull(); // Mapping's section ends inside its own addition
    expect(moveSection(items, text, 2, 0)).toBeNull(); // Positioning's starts inside it
    expect(moveSection(items, text, 3, items[2].pos)).toBeNull(); // dropping inside it
    const moved = moveSection(items, text, 3, 0);
    expect(moved?.startsWith("{++## Added++}\n# Intro")).toBe(true);
  });
});
