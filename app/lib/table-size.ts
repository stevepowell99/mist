/**
 * A document's tables set their own type size by how much they hold (Steve,
 * 1 December 2026): a table of more than 30 words takes a smaller font on
 * screen and in print, a larger one smaller again, never below 9pt (`app.css`,
 * `table.table-small`). Words are counted by the platform's word segmenter, so
 * a table in any language is measured the same way. Documents only: a deck's
 * tables are reveal's, and fitting a slide is the author's call.
 */

/** Words above which each size applies, largest first. */
const STEPS: [number, string][] = [
  [250, "table-smallest"],
  [100, "table-smaller"],
  [30, "table-small"],
];

let segmenter: Intl.Segmenter | null = null;

export function wordCount(text: string): number {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: "word" });
  let n = 0;
  for (const s of segmenter.segment(text)) if (s.isWordLike) n++;
  return n;
}

/** The size class for a table of `words` words, or null for the normal size. */
export function tableSizeClass(words: number): string | null {
  for (const [min, cls] of STEPS) if (words > min) return cls;
  return null;
}

/** Rendered HTML with each `<table>` given its size class. */
export function sizeTables(html: string): string {
  return html.replace(/<table\b([^>]*)>([\s\S]*?)<\/table>/gi, (whole, attrs: string, inner: string) => {
    const cls = tableSizeClass(wordCount(inner.replace(/<[^>]*>|&[#\w]+;/g, " ")));
    if (!cls) return whole;
    const classed = /\bclass\s*=\s*"/i.test(attrs)
      ? attrs.replace(/\bclass\s*=\s*"/i, `class="${cls} `)
      : `${attrs} class="${cls}"`;
    return `<table${classed}>${inner}</table>`;
  });
}
