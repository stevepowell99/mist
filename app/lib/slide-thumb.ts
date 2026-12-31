import { marked } from "marked";
import DOMPurify from "dompurify";
import { applyGrammar, stripFrontmatter, stripPandocAttrs } from "~/lib/slides-build";
import { closeCutSpans, renderCriticHtml } from "~/lib/critic";
import { insertPosAnchors } from "~/lib/source-anchors";
import { convertCitations, type BibLibrary } from "~/lib/citations";
import { rewriteImagesWith } from "~/lib/asset-urls";
import { markNotes } from "~/lib/footnotes";

/** Render a slide fragment's markdown to styled HTML for a thumbnail, the same
 *  way the document Preview does: the house grammar is global CSS, so a `.preview`
 *  box renders panels/cards/colours without a reveal iframe. Shared by the library
 *  gallery thumbnails and the presenter rail's next-slide preview. */
export function slideThumbHtml(md: string): string {
  const converted = applyGrammar(stripFrontmatter(md).body, { afterConvert: stripPandocAttrs });
  return DOMPurify.sanitize(marked.parse(converted, { async: false }) as string);
}

/** Render a slide for the live-preview widget: the same grammar as
 *  `slideThumbHtml`, plus a `data-pos` marker before each top-level block (so a
 *  click on the rendered slide can be mapped back to the source it replaces,
 *  the same anchors the split-view scroll sync uses) and CriticMarkup rendered
 *  as styled spans rather than left as literal `{++ ++}` braces, since a slide
 *  can carry a pending suggestion or comment while some other slide is the one
 *  being edited. `source` is already slide-relative (a `slideSpans` span's own
 *  text), so the anchors need no frontmatter offset. Citations become inline
 *  APA from `bib`, at the same point in the pipeline as the document preview
 *  (render-document.ts); the deck's References slide is reveal's alone. Images
 *  take their src from `resolve` (the document's asset proxy), after the
 *  anchors are placed, so a long URL moves no anchor. A part of a document
 *  shows its footnotes by the document's numbers (`notes`, `noteNumbers`) and
 *  resolves its wikilinks (`wikilinks`), as the document Preview does; a deck's
 *  slide is given neither, since a deck does not render them. */
export function slideLiveHtml(
  source: string,
  bib: BibLibrary | null = null,
  resolve: (src: string) => string = (s) => s,
  notes: ReadonlyMap<string, number> | null = null,
  wikilinks = false,
): string {
  // A suggestion the slide split cut shows its share on each slide, marked up.
  const { text, shift } = closeCutSpans(source);
  const anchored = rewriteImagesWith(insertPosAnchors(text, -shift), resolve);
  const converted = applyGrammar(notes ? markNotes(anchored, notes) : anchored, {
    wikilinks,
    afterConvert: stripPandocAttrs,
  });
  const cited = bib ? convertCitations(converted, bib).text : converted;
  const withCritic = renderCriticHtml(cited);
  return DOMPurify.sanitize(marked.parse(withCritic, { async: false }) as string);
}

/** The text of a slide's `::: {.notes}` block (speaker notes), or "" if none. */
export function slideNotes(raw: string): string {
  const m = raw.match(/:{3,}\s*\{[^}]*\.notes\b[^}]*\}\s*\n([\s\S]*?)\n\s*:{3,}/);
  return m ? m[1].trim() : "";
}
