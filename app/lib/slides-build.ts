/**
 * Pure builder that turns deck markdown (Quarto/RevealJS syntax) into a complete
 * reveal.js HTML document. Shared by the inline SlidesView (iframe srcDoc) and
 * the server-rendered print route, so both produce identical decks. No React or
 * browser globals, so it runs on the worker too.
 */
import { markLists } from "./lists";
import { driveAssetUrl, resolveAssetSrc, rewriteImages, type AssetCtx } from "~/lib/asset-urls";
import { convertCitations, formatReferenceList, type BibLibrary } from "~/lib/citations";
import { renderWikiLinks } from "~/lib/wikilinks";
import { cleanPieces, markdownStart, plainCritic, stripCritic } from "~/lib/critic";
import { hasIcon, renderIcon } from "~/lib/icons";
import type { DriveMeta } from "~/shared/types";
// The house framework, served as the default stylesheet for every deck BEFORE
// any per-deck `css:`, so a deck anywhere renders correctly and a local file can
// override it via the cascade. Edited as a plain CSS file, not a TS string.
import DECK_BASE_CSS from "~/styles/deck-base.css?raw";
// gmist's own themes (replacing reveal.js themes): the resolved theme CSS is
// injected after deck-base and before any per-deck `css:`. See app/lib/themes.ts.
import { themeCss, resolveThemeName } from "~/lib/themes";
import { deckRuntimeScript } from "~/lib/slides-runtime";
import { APP_NAME } from "~/shared/constants";

/** A filesystem-friendly slug for a print page's <title>, which names the PDF
 *  (the browser's "Save as PDF" and the server PDF both take it), so a deck
 *  prints as `<file>-<theme>-gmist-<YYYY-MM-DD>.pdf` and a document, which has
 *  no theme in its name, as `<file>-gmist-<YYYY-MM-DD>.pdf`. */
export function pdfTitle(name: string | undefined, theme = ""): string {
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const file = slug((name ?? "untitled").replace(/\.[^./\\]+$/, "")) || "untitled";
  const date = new Date().toISOString().slice(0, 10); // YYYY-MM-DD, unambiguous
  return [file, slug(theme), APP_NAME, date].filter(Boolean).join("-");
}

/** The first heading in the text (frontmatter skipped), else "Untitled": the
 *  name of a shared room, which has no file name. */
export function firstHeading(text: string): string {
  const body = stripFrontmatter(text).body;
  const m = body.match(/^#{1,6}\s+(.+?)\s*#*\s*$/m);
  return m ? m[1].slice(0, 80) : "Untitled";
}

/** A document's title: a Drive file's name, else a room's first heading. */
export function docTitle(drive: { name?: string } | null, markdown: string): string {
  return fileTitle(drive, firstHeading(markdown));
}

/** A document's name as a reader sees it: the file name without its extension. */
export function fileTitle(drive: { name?: string } | null, fallback: string): string {
  const raw = drive?.name;
  if (!raw) return fallback;
  const name = raw.replace(/\.(md|qmd)$/i, "");
  return name || fallback;
}

export function stripFrontmatter(md: string): { frontmatter: string; body: string } {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  return m ? { frontmatter: m[1], body: md.slice(m[0].length) } : { frontmatter: "", body: md };
}

/**
 * True when the document should render as slides. A deck is identified by its
 * frontmatter declaring the format: `format: revealjs` (Quarto's name) or the
 * friendlier aliases `format: slide` / `format: slides`. Independent of the file
 * extension, so a `.md` deck is detected and a `.qmd` document is not misread.
 */
export function isSlideDeck(markdown: string, frontmatter = ""): boolean {
  const fm = frontmatter || stripFrontmatter(markdown).frontmatter;
  return /revealjs/i.test(fm) || /^\s*format:\s*['"]?slides?['"]?\s*$/im.test(fm);
}

/** Slide spans with their `body`-relative offsets: the same split as below, but
 *  keeping each slide's source range so a caller (the live-preview slide
 *  widget) can map a rendered slide back to the text it replaces. The one
 *  place this split is done; `splitSlides` is a thin wrapper over it. */
export function slideSpans(body: string): { from: number; to: number; text: string }[] {
  const lines = body.split("\n");
  const starts: number[] = [];
  for (let p = 0, i = 0; i < lines.length; i++) {
    starts.push(p);
    p += lines[i].length + 1;
  }
  const spans: { from: number; to: number; text: string }[] = [];
  let curFrom = -1;
  let cur: string[] = [];
  const flush = (lastIdx: number) => {
    if (curFrom !== -1 && cur.some((l) => l.trim() !== "")) {
      const to = lastIdx < lines.length - 1 ? starts[lastIdx + 1] - 1 : body.length;
      spans.push({ from: curFrom, to, text: cur.join("\n") });
    }
    curFrom = -1;
    cur = [];
  };
  lines.forEach((line, i) => {
    if (curFrom === -1) curFrom = starts[i];
    if (line.trim() === "---") {
      flush(i - 1);
      return;
    }
    // A heading behind leading CriticMarkup starts a slide too (`{++## Title`).
    if (/^#{1,2}\s/.test(line.slice(markdownStart(line))) && cur.some((l) => l.trim() !== "")) {
      flush(i - 1);
      curFrom = starts[i];
      cur = [line];
      return;
    }
    cur.push(line);
  });
  flush(lines.length - 1);
  return spans.length ? spans : [{ from: 0, to: body.length, text: body }];
}

/** Split into slides at level-1/2 headings and standalone `---` rules, Quarto-style. */
function splitSlides(body: string): string[] {
  return slideSpans(body).map((s) => s.text);
}

/** The heading level of a slide (1 for `#`, 2 for `##`, 0 for none), skipping
 *  any leading blank lines left by the frontmatter split. */
function headingLevel(slideMd: string): number {
  const lines = slideMd.split("\n");
  let h = 0;
  while (h < lines.length && lines[h].trim() === "") h++;
  const m = (lines[h] ?? "").match(/^(#{1,6})\s/);
  return m ? m[1].length : 0;
}

/** Split a whole deck into its per-slide RAW markdown (frontmatter dropped), with
 *  each slide's title: its first heading with text, else its first line of
 *  content. An attributes-only heading (`## {.title-page}`) and a `:::` fence name
 *  nothing. The library's "from a deck" tab uses this to offer one slide out of an
 *  existing deck, and the speaker notes to name the slides; the raw markdown is
 *  inserted as-is so the slide keeps its real source. */
export function deckSlides(md: string): { index: number; raw: string; title: string }[] {
  const { body } = stripFrontmatter(md);
  return splitSlides(body).map((raw, index) => ({ ...slideTitle(raw, index), index }));
}

/** A slide's trimmed source and its title, as `deckSlides` describes. */
export function slideTitle(raw: string, index: number): { raw: string; title: string } {
  // A slide's raw text can open or close a suggestion on its heading's line.
  const lines = raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const own = (l: string) => l.slice(markdownStart(l));
  const isHeading = (l: string) => /^#{1,6}\s/.test(own(l));
  const fromHeading = lines
    .filter(isHeading)
    .map((l) => plainCritic(own(l).replace(/^#{1,6}\s*/, "")).replace(/\s*\{[^}]*\}\s*$/, "").trim())
    .find(Boolean);
  const firstLine = lines.find((l) => !isHeading(l) && !l.startsWith(":::"))?.slice(0, 60);
  return { raw: raw.trim(), title: fromHeading || firstLine || `Slide ${index + 1}` };
}

/** A raw `<style>` block in a deck body (`extractStyleBlocks`). */
const STYLE_BLOCK_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;

/** True when the deck leaves this slide out: its heading carries Quarto's
 *  `{visibility="hidden"}` or a `.hidden` / `.hidden-slide` class. Leaving it
 *  out here, rather than in the deck's CSS, makes hide and unhide work in the
 *  preview whatever the theme. */
export function isHiddenSlide(slideMd: string): boolean {
  const heading = slideMd.match(/^(?:[ \t]*\n)*([^\n]*)/)![1];
  if (!/^#{1,6}\s/.test(heading)) return false;
  return /\bvisibility\s*=\s*"hidden"/.test(heading) || /\{[^}]*\.hidden(?:-slide)?\b[^}]*\}/.test(heading);
}

/** One slide of the deck's own split, placed in the source. */
export interface DeckSlide {
  /** Offset in the full markdown (frontmatter included) of the slide's first line. */
  start: number;
  /** Offset of the end of the slide's last line. */
  end: number;
  /** The deck leaves this slide out (`isHiddenSlide`). */
  hidden: boolean;
  /** Its index in the rendered deck, reveal's flat slide order: the `h` that
   *  `mist-slide` reports and `mist-goto` takes. A hidden slide carries the
   *  index of the shown slide before it (or 0), so a cursor in it keeps the
   *  deck where it was. */
  deck: number;
}

/** `text` with only `pieces` of it kept, and a map from a position in the
 *  result back to `text`. */
function keepPieces(text: string, pieces: { from: number; to: number }[]): { text: string; toSource: (i: number) => number } {
  if (pieces.length === 1 && pieces[0].from === 0 && pieces[0].to === text.length) return { text, toSource: (i) => i };
  const outStart: number[] = [];
  let out = "";
  for (const p of pieces) {
    outStart.push(out.length);
    out += text.slice(p.from, p.to);
  }
  const toSource = (i: number) => {
    let lo = 0;
    let hi = pieces.length - 1;
    if (hi < 0) return 0;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (outStart[mid] <= i) lo = mid;
      else hi = mid - 1;
    }
    return Math.min(pieces[lo].from + (i - outStart[lo]), pieces[lo].to);
  };
  return { text: out, toSource };
}

/** The offset of the first line of `text` that is not blank, or 0. */
export function firstContentLine(text: string): number {
  const m = text.match(/^(?:[ \t]*\n)*/);
  return m ? m[0].length : 0;
}

/**
 * Every slide of the deck's split, in order, with where it sits in the source,
 * hidden slides included and flagged. It splits the body exactly as
 * `buildSlideSections` does, after style blocks are hoisted and CriticMarkup is
 * accepted, so a slide whose source is all a suggested deletion is not counted
 * and a suggested new slide is. Citations and image paths are rewritten inside
 * a line, so they cannot move a split and are skipped. This is the one mapping
 * between the deck the reader sees and the text the editor holds: the deck
 * index of the cursor, the slide a deck index starts at, the notes of the
 * slide on screen.
 */
export function deckSlideLayout(md: string): DeckSlide[] {
  const { body } = stripFrontmatter(md);
  const fmLen = md.length - body.length;
  const styleFree: { from: number; to: number }[] = [];
  let last = 0;
  for (const m of body.matchAll(STYLE_BLOCK_RE)) {
    if (m.index! > last) styleFree.push({ from: last, to: m.index! });
    last = m.index! + m[0].length;
  }
  if (body.length > last) styleFree.push({ from: last, to: body.length });
  const noStyles = keepPieces(body, styleFree);
  const clean = keepPieces(noStyles.text, cleanPieces(noStyles.text));
  const toSource = (i: number) => fmLen + noStyles.toSource(clean.toSource(i));
  let shown = 0;
  return slideSpans(clean.text).map((s) => {
    const hidden = isHiddenSlide(s.text);
    const deck = hidden ? Math.max(0, shown - 1) : shown++;
    const start = toSource(s.from + firstContentLine(s.text));
    const end = s.to >= clean.text.length ? md.length : toSource(s.to);
    return { start, end: Math.max(start, end), hidden, deck };
  });
}

/** The slides the deck shows, in its order, in the shape `deckSlides` gives:
 *  the speaker notes and the next-slide card follow the deck index, so they
 *  must skip what the deck leaves out. */
export function shownSlides(md: string): { index: number; raw: string; title: string }[] {
  return deckSlideLayout(md)
    .filter((s) => !s.hidden)
    .map((s, index) => ({ ...slideTitle(md.slice(s.start, s.end), index), index }));
}

/**
 * Group the flat slide list into reveal vertical stacks, Quarto-style
 * (slide-level 2): a level-1 `#` starts a section that following deeper slides
 * nest under, so reveal renders a 2D grid (sections across, sub-slides down).
 * Slides before the first `#` stay top-level (horizontal). Order is preserved,
 * so a flat index still maps straight onto reveal's slide order.
 */
function groupSlides(flat: string[]): string[][] {
  const groups: string[][] = [];
  let stack: string[] | null = null;
  for (const s of flat) {
    if (headingLevel(s) === 1) {
      stack = [s];
      groups.push(stack);
    } else if (stack) {
      stack.push(s);
    } else {
      groups.push([s]);
    }
  }
  return groups;
}

export function classesFrom(attr: string): string[] {
  // Drop quoted values first so a path like "../img/a.png" inside
  // background-image="..." does not yield a bogus ".png" class.
  const noQuotes = attr.replace(/=\s*"[^"]*"/g, "");
  return [...noQuotes.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
}

/** A leading `# Heading {.cls background-color="..."}` becomes section attributes.
 *  Works with or without the `{ ... }` block, so a plain `# Title` divider is
 *  recognised too. */
function parseHeading(
  line: string,
  resolve: (src: string) => string,
): { heading: string; classes: string[]; bg: [string, string][] } {
  const hm = line.match(/^(#{1,6})\s+(.*)$/);
  if (!hm) return { heading: line, classes: [], bg: [] };
  const hashes = hm[1];
  const am = line.match(/^#{1,6}\s+(.*?)\s*\{([^}]*)\}\s*$/);
  const text = am ? am[1] : hm[2];
  const attr = am ? am[2] : "";
  const classes = classesFrom(attr);
  const bg: [string, string][] = [];
  for (const key of ["background-color", "background-image", "background-size", "background-position"]) {
    const v = attr.match(new RegExp(`${key}="([^"]+)"`));
    if (!v) continue;
    bg.push([key, key === "background-image" ? resolve(v[1]) : v[1]]);
  }
  const heading = text ? `${hashes} ${text}` : ""; // drop empty (e.g. .no-title) headings
  // A section-divider (lone #) or title-page slide with no background of its own
  // gets reveal's full-viewport background, from the theme's --divider-bg (it
  // falls back to --slide-bg, so a theme that does not set it is unaffected). This
  // is the ONE way a whole slide is coloured: reveal's background layer fills the
  // slide AND the letterbox, unlike a `background` on the section element (which
  // covers only the 16:9 area and leaves light gutters). So themes no longer paint
  // divider/title sections; they just set --divider-bg and the divider text colour.
  if (!bg.length && (hashes.length === 1 || classes.includes("title-page"))) {
    bg.push(["background-color", "var(--divider-bg, var(--slide-bg))"]);
  }
  return { heading, classes, bg };
}

/**
 * What the deck puts on one slide's section, for a renderer that draws a slide
 * outside reveal (Live view's cards): the heading's classes, and its background
 * as reveal's `background-*` settings (a lone `#` divider or a title page gets
 * the theme's divider colour, as in the deck). A heading behind a CriticMarkup
 * opener (`{++## Title`) is read from where its markdown starts.
 */
export function slideSection(
  slideMd: string,
  resolve: (src: string) => string,
): { classes: string[]; background: [string, string][]; hidden: boolean } {
  const first = slideMd.match(/^(?:[ \t]*\n)*([^\n]*)/)![1];
  const line = first.slice(markdownStart(first, 0));
  if (!/^#{1,6}\s/.test(line)) return { classes: [], background: [], hidden: false };
  const { classes, bg } = parseHeading(line, resolve);
  return { classes, background: bg, hidden: isHiddenSlide(line) };
}

/** Markup aliases: a friendly class name that expands to a set of standard
 *  composable classes, so it carries no bespoke CSS and every axis utility
 *  overrides it. Expanded in parseAttrs, so an alias works on a div, span or
 *  image, and a user-supplied utility (e.g. .bottom-20) just wins by being a
 *  later rule in the cascade. */
const CLASS_ALIAS: Record<string, string[]> = {
  // Caption bar over a full-bleed image: the theme's dark ink fill (light text),
  // pinned full-width to the bottom edge, small footer-sized text. Recolour with
  // .bg-teal, lift with .bottom-20, resize with .scale-*; it is just utilities.
  // .caption-bar is the clear name; .shot-cap stays as a back-compat alias.
  "caption-bar": ["bg-ink", "left-0", "right-0", "bottom-0", "footer"],
  "shot-cap": ["bg-ink", "left-0", "right-0", "bottom-0", "footer"],
};

/** CSS drops a unitless length, so a bare number in a size or coordinate attr
 *  takes a unit: `bare` for width/height (a percentage on a div or span, as in
 *  the column split `::: {width=60}`; pixels on an image, Pandoc's reading of
 *  `{width=300}`), and always a percentage for top/left/right/bottom. */
const withUnit = (v: string, bare: string) => (/^[\d.]+$/.test(v) ? `${v}${bare}` : v);

/** Parse a Pandoc attribute spec: .classes, #id, and key="value" pairs. */
function parseAttrs(attr: string, sizeUnit = "%"): { classes: string[]; id: string | null; style: string } {
  const classes = [
    ...new Set([...attr.matchAll(/\.([\w-]+)/g)].map((m) => m[1]).flatMap((c) => CLASS_ALIAS[c] ?? [c])),
  ];
  const idM = attr.match(/#([\w-]+)/);
  const styles: string[] = [];
  const styleM = attr.match(/\bstyle="([^"]*)"/);
  if (styleM) styles.push(styleM[1].replace(/;\s*$/, ""));
  const wM = attr.match(/\bwidth="?([\d.]+(?:%|px|em|rem|vw)?)"?/);
  if (wM && !/\bwidth\s*:/.test(styles.join(";"))) styles.push(`width:${withUnit(wM[1], sizeUnit)}`);
  const hM = attr.match(/\bheight="?([\d.]+(?:%|px|em|rem|vh)?)"?/);
  if (hM && !/\bheight\s*:/.test(styles.join(";"))) styles.push(`height:${withUnit(hM[1], sizeUnit)}`);
  // Position attrs: top=/left=/right=/bottom= become style declarations.
  for (const key of ["top", "left", "right", "bottom"]) {
    const m = attr.match(new RegExp(`\\b${key}="?([\\d.]+(?:%|px|em|rem|v[wh])?)"?`));
    if (m && !new RegExp(`(^|;)\\s*${key}\\s*:`).test(styles.join(";"))) styles.push(`${key}:${withUnit(m[1], "%")}`);
  }
  let style = styles.join(";");
  // Any coordinate (from a step style or a top=/left= attr) floats the block, so
  // position it without needing a separate .place class.
  if (/(^|;)\s*(top|left|right|bottom)\s*:/.test(style) && !/(^|;)\s*position\s*:/.test(style)) {
    style = `position:absolute;z-index:20;${style}`;
  }
  return { classes, id: idM ? idM[1] : null, style };
}

function attrString(classes: string[], id: string | null, style: string): string {
  return (
    (classes.length ? ` class="${classes.join(" ")}"` : "") +
    (id ? ` id="${id}"` : "") +
    (style ? ` style="${style}"` : "")
  );
}

/** The wider Obsidian/Quartz callout vocabulary mapped onto gmist's five styled
 *  colour buckets (note=blue, tip=green, warning=yellow, danger=pink, plus the
 *  grey quote/example), so a file authored for the Garden, which accepts all
 *  these types, renders with a sensible colour here too instead of a bare grey
 *  fallback. Parity of colour, not identity: types gmist already styles
 *  (note/info/tip/success/warning/caution/important/danger/error/quote/example)
 *  are left to deck-base.css and keep their existing look. See
 *  docs/author-grammar.md for the shared grammar contract. */
export const CALLOUT_ALIAS: Record<string, string> = {
  abstract: "info", summary: "info", tldr: "info", todo: "info", question: "info", help: "info", faq: "info",
  done: "tip", check: "tip", hint: "tip",
  attention: "warning",
  alert: "danger", failure: "danger", fail: "danger", missing: "danger", bug: "danger",
  cite: "note",
};

/** Obsidian/Quartz callouts: a `> [!type] Title` line plus the following `> `
 *  lines become a `::: {.callout .callout-type}` fenced div (title as a
 *  `.callout-title` span), so the shared callout component styles them in both
 *  docs and decks. Run before convertSpans/convertDivs. The `[-+]?` foldable
 *  marker is tolerated (the content stays visible; gmist has no `<details>`). */
export function convertCallouts(md: string): string {
  const lines = md.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*>\s*\[!([\w-]+)\][-+]?\s*(.*)$/);
    if (!m) { out.push(lines[i]); continue; }
    const raw = m[1].toLowerCase();
    const type = CALLOUT_ALIAS[raw] ?? raw;
    const title = m[2].trim();
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      const bm = lines[j].match(/^\s*>\s?(.*)$/);
      if (bm === null) break;
      body.push(bm[1]);
    }
    out.push("", `::: {.callout .callout-${type}}`, "");
    if (title) out.push(`[${title}]{.callout-title}`, "");
    out.push(...body, "", ":::", "");
    i = j - 1;
  }
  return out.join("\n");
}

/** The Causal Map Garden's own callout block:
 *
 *      --{.tip}
 *      content, which may hold lists and other markdown
 *      --
 *
 * The class carries the type first and layout modifiers after it
 * (`--{.info-narrow-right}`), so only the leading word decides the colour here;
 * the modifiers are kept as extra classes for whatever styles them. A Garden
 * page opened in gmist showed these two marker lines as literal text. Converted
 * to the same `::: {.callout .callout-type}` div `convertCallouts` produces, so
 * one component styles both. A block with no closing `--` runs to the end. */
export function convertDashCallouts(md: string): string {
  const lines = md.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*--\{\.([A-Za-z][\w-]*)\}\s*$/.exec(lines[i]);
    if (!m) {
      out.push(lines[i]);
      continue;
    }
    const parts = m[1].split("-");
    const type = CALLOUT_ALIAS[parts[0].toLowerCase()] ?? parts[0].toLowerCase();
    const modifiers = parts.slice(1).map((p) => `.callout-${p}`);
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length && lines[j].trim() !== "--"; j++) body.push(lines[j]);
    out.push("", `::: {.callout .callout-${type}${modifiers.length ? " " + modifiers.join(" ") : ""}}`, "");
    out.push(...body, "", ":::", "");
    i = j; // skip the closing `--` (or land past the end)
  }
  return out.join("\n");
}

/** What a line is to `convertDivs`: a fenced-div opener with the attributes it
 *  gives the div, a closer, or neither. The one reading of a `:::` line, shared
 *  with the live preview's split of a slide into its parts, so the two pair
 *  fences alike. */
export function divFence(line: string): { classes: string[]; id: string | null; style: string } | "close" | null {
  const t = line.trim();
  if (!/^:::+/.test(t)) return null;
  const braced = t.match(/^:::+\s*\{([^}]*)\}\s*$/);
  const bare = t.match(/^:::+\s+(\S.*)$/);
  if (!braced && !bare) return "close";
  const attr = (braced ? braced[1] : bare![1]) ?? "";
  const parsed = parseAttrs(attr);
  let classes = parsed.classes;
  if (!classes.length) classes = attr.split(/\s+/).filter((w) => /^[\w-]+$/.test(w));
  return { classes, id: parsed.id, style: parsed.style };
}

/** Turn Quarto `::: {...}` fenced divs into real div/aside elements. */
export function convertDivs(md: string): string {
  const out: string[] = [];
  const stack: string[] = [];
  for (const line of md.split("\n")) {
    const fence = divFence(line);
    if (!fence) {
      out.push(line);
      continue;
    }
    if (fence !== "close") {
      const tag = fence.classes.includes("notes") ? "aside" : "div";
      stack.push(tag);
      out.push("", `<${tag}${attrString(fence.classes, fence.id, fence.style)}>`, "");
    } else if (stack.length) {
      out.push("", `</${stack.pop()}>`, "");
    }
  }
  while (stack.length) out.push(`</${stack.pop()}>`);
  return out.join("\n");
}

/** Markdown images carrying Pandoc attributes, e.g. `![](logo.png){.brand}`. */
export function convertImages(md: string): string {
  return md.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\{([^}]*)\}/g,
    (_w, alt: string, url: string, attr: string) => {
      const { classes, id, style } = parseAttrs(attr, "px");
      return `<img src="${url}" alt="${alt}"${attrString(classes, id, style)}>`;
    },
  );
}

/** `:name:` icon shortcodes become inline SVG (a curated Lucide set), e.g.
 *  `:rocket:`. Only known names convert, so `:)`, times like `12:30` and the
 *  `:::` fences are left alone. Runs late (after spans/divs) so an icon wrapped
 *  as a bignums `.fig` still converts inside its span. Code is masked already. */
export function convertIcons(md: string): string {
  return md.replace(/:([a-z][a-z0-9-]*):/g, (m, name: string) => (hasIcon(name) ? renderIcon(name) : m));
}

/** Inline `[text]{.flare .blue}` spans, carrying classes, id and style. */
export function convertSpans(md: string): string {
  return md.replace(/\[([^\]]+)\]\{([^}]*)\}/g, (_w, text: string, attr: string) => {
    const { classes, id, style } = parseAttrs(attr);
    if (!classes.length && !id && !style) return text;
    return `<span${attrString(classes, id, style)}>${text}</span>`;
  });
}

/** Obsidian's highlight, `==like this==`, which no markdown parser here knows.
 *  CriticMarkup's own highlight is `{==...==}` and is rendered later by
 *  `renderCriticHtml`, so a `==` touching a brace is left alone. */
export const HIGHLIGHT_RE = /(?<!\{)==(?!\s)([^\n=]+?)(?<!\s)==(?!\})/g;
export function convertHighlights(md: string): string {
  return md.replace(HIGHLIGHT_RE, "<mark>$1</mark>");
}

/** Inside a `::: {.bignums}` block, wrap each list item's first word in
 *  `[word]{.fig}` so the leading figure is enlarged automatically, with no need
 *  to bold it. Runs BEFORE the span/div converters, so the inserted .fig becomes
 *  a span and the fence becomes the bignums box. Items already starting with a
 *  `[...]` span are left alone. */
export function convertBignums(md: string): string {
  const stack: boolean[] = []; // one entry per open fenced div; true if it is .bignums
  return md
    .split("\n")
    .map((line) => {
      if (/^\s*:{3,}\s*$/.test(line)) { stack.pop(); return line; } // bare closer
      if (/^\s*:{3,}\s*\S/.test(line)) { stack.push(/\.bignums\b/.test(line)); return line; } // opener
      if (stack.some(Boolean)) {
        const m = line.match(/^(\s*[-*+]\s+)(?!\[)(\S+)(.*)$/);
        if (m) return `${m[1]}[${m[2]}]{.fig}${m[3]}`;
      }
      return line;
    })
    .join("\n");
}

const FENCED_CODE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g;
const INLINE_CODE = /`[^`\n]*`/g;

/** Mask fenced code blocks and inline `code` with placeholder tokens so the
 *  grammar converters never rewrite example syntax shown inside code. Restore
 *  with restoreCode AFTER the text conversions, before the markdown renderer
 *  sees it. The MISTCODE sentinel is plain ASCII that no converter regex matches
 *  and that never appears in real content. */
export function maskCode(md: string): { text: string; tokens: string[] } {
  const tokens: string[] = [];
  const stash = (m: string) => `MISTCODE${tokens.push(m) - 1}ENDCODE`;
  let text = md.replace(FENCED_CODE, stash); // fenced blocks first
  text = text.replace(INLINE_CODE, stash); // then inline code
  return { text, tokens };
}
/** The code `maskCode` masks, as ranges of `md`, for a reader that needs
 *  positions in the text as written (the footnote scan). */
export function codeRanges(md: string): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  const keep = (m: string, at: number) => {
    out.push({ from: at, to: at + m.length });
    return "x".repeat(m.length);
  };
  md.replace(FENCED_CODE, keep).replace(INLINE_CODE, keep);
  return out;
}
export function restoreCode(text: string, tokens: string[]): string {
  return text.replace(/MISTCODE(\d+)ENDCODE/g, (_m, i: string) => tokens[Number(i)] ?? "");
}

/**
 * The shared composable-grammar pipeline: mask code, expand bignums, optionally
 * resolve wikilinks, then convert callouts then spans then images then fenced
 * divs, and restore the masked code. ONE source for the slides build, the
 * document Preview and the library thumbnails, so the three cannot drift (a
 * converter missing from one copy was a real thumbnail bug). `afterConvert` runs
 * on the converted text BEFORE code is restored, so a caller can strip leftover
 * heading attrs without that strip ever touching masked code content.
 */
export function applyGrammar(
  md: string,
  opts: { wikilinks?: boolean; afterConvert?: (t: string) => string } = {},
): string {
  const masked = maskCode(md);
  let t = convertBignums(masked.text);
  if (opts.wikilinks) t = renderWikiLinks(t);
  t = convertDivs(convertImages(convertSpans(convertCallouts(convertDashCallouts(convertHighlights(t))))));
  t = convertIcons(markLists(t));
  if (opts.afterConvert) t = opts.afterConvert(t);
  return restoreCode(t, masked.tokens);
}

/** Strip pandoc attribute blocks left on heading lines, e.g. "## Title {#anchor}":
 *  the `afterConvert` of every renderer that shows a slide or document outside
 *  the slides build, which reads a slide heading's attributes itself.
 *  Only blocks starting with # or . are removed, so CriticMarkup ({++ ++} etc.) is left alone. */
export function stripPandocAttrs(text: string): string {
  return text.replace(/[ \t]*\{[#.][^}]*\}[ \t]*$/gm, "");
}

function buildSection(slideMd: string, ctx: AssetCtx): string {
  const lines = slideMd.split("\n");
  // Skip any leading blank lines so the first slide's heading (which follows
  // the blank line left after the frontmatter) is still recognised.
  let h = 0;
  while (h < lines.length && lines[h].trim() === "") h++;
  const headingLine = lines[h] ?? "";
  let classAttr = "";
  let bgComment = "";
  let body = slideMd;
  if (/^#{1,6}\s/.test(headingLine)) {
    if (isHiddenSlide(slideMd)) return "";
    const parsed = parseHeading(headingLine, (src) => resolveAssetSrc(src, ctx));
    if (parsed.classes.length) classAttr = ` class="${parsed.classes.join(" ")}"`;
    // reveal.js markdown slides take their background via a leading
    // `<!-- .slide: ... -->` comment, not a section-element attribute (the
    // markdown plugin regenerates the slide and ignores section attrs).
    if (parsed.bg.length) bgComment = `<!-- .slide: ${parsed.bg.map(([k, v]) => `data-${k}="${v}"`).join(" ")} -->\n`;
    body = [parsed.heading, ...lines.slice(h + 1)].join("\n");
  }
  // The shared grammar pipeline masks code so an example like `[x]{.y}` shown in
  // backticks is not rewritten into a real span, then restores it.
  const inner = applyGrammar(body).replace(/<\/textarea>/gi, "&lt;/textarea&gt;");
  return `<section${classAttr} data-markdown><textarea data-template>\n${bgComment}${inner}\n</textarea></section>`;
}

const PREVIEW_CSS = `
html,body{margin:0;height:100%}
.columns{display:flex;gap:1em;align-items:flex-start}
.column{flex:1;min-width:0}
.columns .columns{width:100%}
.callout{border:1px solid #ccc;border-radius:6px;padding:.5em .75em;margin:.5em 0;text-align:left}
.callout-note{border-left:4px solid #4a90d9}
.callout-tip{border-left:4px solid #3aa76d}
.callout-warning,.callout-important{border-left:4px solid #e0a800}
.no-title h1,.no-title h2,.no-title h3{display:none}
/* Make the preview WYSIWYG with fullscreen/PDF: stretch every slide to the full
   stage height (1280x720) and clip its overflow. Reveal otherwise leaves a slide
   at its content height, so in a narrow preview (which letterboxes the 16:9
   slide) the spare space below shows content that overflows the slide height,
   making an overstuffed slide look fine here yet get cut off in fullscreen. This
   also pins a .shot-cap caption to the slide edge (it needs the full height). */
/* Excluded in overview (:not(.overview)): there reveal lays the slides out as a
   transformed grid, and forcing height/overflow on each section pulls the slide
   content out of its overview cell, so the selection outline stops lining up. */
.reveal:not(.overview) .slides section:not(.stack){height:100%;overflow:hidden}
/* Print is the one place height:100% has nothing to resolve against: reveal
   lays each slide out into its own page box rather than a sized stage, so the
   percentage falls back to the content and the section collapses (measured at
   82px). On its own that is invisible, because the content simply overflows.
   It stops being invisible the moment a slide centres itself: .align-middle
   makes the section a centring flex box, and centring inside an 82px box puts
   half the content above the page. That is the title slide printing low with a
   band of empty space over it. Reveal publishes the real slide height as a
   variable, so use it where the percentage cannot work. The class is on <html>,
   not on .reveal. */
html.print-pdf .reveal .slides section:not(.stack){height:var(--slide-height)}
/* In the embedded preview, tint the letterbox (the area above/below or beside
   the 16:9 slide) light grey so it is clear where the slide ends, while keeping
   the slide itself white. Only the default (transparent) slide background gets
   white; a slide with its own colour/image background keeps it (reveal sets that
   inline). Scoped to .mist-embedded so the print/PDF page stays plain white. */
html.mist-embedded{background:#ececec !important}
/* Clip the embedded deck to the iframe. Reveal scales the 16:9 stage to fit, but
   sub-pixel layout rounding can leave the canvas a hair larger than the viewport,
   which shows as a slight x/y scrollbar in the preview and Present. The slide
   itself fits (it is the letterbox/rounding that spills), so clipping is WYSIWYG
   with fullscreen. Scoped to the embedded surface so the standalone present page
   and the print-to-PDF paging (both not embedded) keep their normal scrolling. */
html.mist-embedded,html.mist-embedded body{overflow:hidden}
/* The slide canvas reads --slide-bg (set by the theme, default white), so a
   theme's background shows in the embedded preview AND in fullscreen/PDF. The
   grey above is only the letterbox around the 16:9 slide. These three rules are
   the ONE home for the deck canvas colour; a theme only sets the --slide-bg /
   --ink variables, never repeats these. */
.reveal .backgrounds .slide-background{background-color:var(--slide-bg,#fff)}
.reveal-viewport{background:var(--slide-bg,#fff)}
.reveal{background:var(--slide-bg,#fff);color:var(--ink)}
/* "Waiter" overlay: an opaque cover with a spinner that hides the deck until it
   has rendered AND jumped to the right slide, so the cover slide never flashes
   in the live preview. Shown only while embedded; removed by showDeck(). */
#mist-loading{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#fff;z-index:9999}
.mist-spinner{width:28px;height:28px;border:3px solid #e2e2e2;border-top-color:#999;border-radius:50%;animation:mist-spin .7s linear infinite}
@keyframes mist-spin{to{transform:rotate(360deg)}}
/* Kill the slide/background transition during a programmatic jump so the deck
   lands on the target slide instantly, instead of sliding across from slide 0
   the moment the waiter lifts. */
.no-anim .reveal .slides section,.no-anim .reveal .backgrounds .slide-background{transition:none !important}
`;

/** Map the deck's `navigation-mode:` to a reveal navigationMode. Quarto's
 *  `vertical` is reveal's `default` (up/down walks the stack); `linear` and
 *  `grid` pass through. Default `linear` to match the repo's _quarto.yml. */
function extractNavMode(frontmatter: string): "linear" | "grid" | "default" {
  const m = frontmatter.match(/^\s*navigation-mode:\s*(\w+)/m);
  const v = m ? m[1].toLowerCase() : "linear";
  if (v === "grid") return "grid";
  if (v === "vertical" || v === "default") return "default";
  return "linear";
}

/** A global footer line shown on every slide, from `footer:` (top-level or
 *  nested under format.revealjs, both reached by the multiline match). Plain
 *  text; empty/missing means no footer. */
export function extractFooter(frontmatter: string): string {
  const m = frontmatter.match(/^\s*footer:\s*(.+)$/m);
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
}

/** Reveal's slideNumber config from `slide-number:` (default off). `true` ->
 *  'c/t' (current/total); a format string like 'c/t' or 'h.v' passes through. */
export function extractSlideNumber(frontmatter: string): string {
  const m = frontmatter.match(/^\s*slide-number:\s*(.+)$/m);
  if (!m) return "false";
  const v = m[1].trim().replace(/^["']|["']$/g, "").toLowerCase();
  if (v === "true" || v === "yes") return "'c/t'";
  if (v === "false" || v === "no" || v === "") return "false";
  return `'${v.replace(/'/g, "")}'`;
}

/** Pull a frontmatter key's path entries, in inline (`key: a` / `key: [a, b]`)
 *  or YAML list form. Used for `css:` and `bibliography:`. */
function extractFmPaths(frontmatter: string, key: string): string[] {
  const lines = frontmatter.split("\n");
  const paths: string[] = [];
  const re = new RegExp(`^\\s*${key}:\\s*(.*)$`);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (!m) continue;
    const inline = m[1].trim();
    if (inline) {
      const items = inline.startsWith("[") ? inline.replace(/[[\]]/g, "").split(",") : [inline];
      for (const it of items) {
        const v = it.trim().replace(/['"]/g, "");
        if (v) paths.push(v);
      }
    } else {
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim() === "") continue;
        const item = lines[j].match(/^\s*-\s*(.+)$/);
        if (!item) break;
        paths.push(item[1].trim().replace(/['"]/g, ""));
      }
    }
  }
  return paths;
}

/** Pull the deck's `css:` entries from the frontmatter (inline or list form). */
export function extractCssPaths(frontmatter: string): string[] {
  return extractFmPaths(frontmatter, "css");
}

/** Pull the deck's `bibliography:` entries (paths relative to the doc's folder,
 *  like `css:`), so the bib can be resolved directly instead of folder-guessed. */
export function extractBibPaths(frontmatter: string): string[] {
  return extractFmPaths(frontmatter, "bibliography");
}

function cssUrl(
  path: string,
  drive: DriveMeta | null,
  origin: string,
  driveToken: string,
): string | null {
  if (/^https?:\/\//.test(path)) return path;
  if (path.startsWith("/") || path.toLowerCase().endsWith(".scss")) return null;
  if (drive && driveToken) return driveAssetUrl(drive, origin, path, driveToken);
  return null;
}

/** Pull raw `<style>...</style>` blocks out of the body so reveal does not show
 *  them as text; Quarto hoists such inline CSS to the page head, so do the same. */
/**
 * The CSS a deck's cards wear in Live view: the deck's theme, as the deck's
 * own page loads it, and the deck's `<style>` blocks nested under the card
 * (`.cm-lp-slide`), so a rule the deck writes for `.reveal`, or for a bare
 * `h2`, reaches its cards and nothing else on the page. An `@import` cannot
 * nest, so it goes first. A deck's `css:` files are not loaded here.
 */
export function deckLiveCss(md: string, frontmatter = ""): string {
  const fm = frontmatter || stripFrontmatter(md).frontmatter;
  const blocks = [...md.matchAll(STYLE_BLOCK_RE)].map((m) => m[1]);
  if (!blocks.length) return themeCss(fm);
  const importRe = /^\s*@import\b.*$/gm;
  const own = blocks.join("\n");
  const imports = own.match(importRe) ?? [];
  return `${imports.join("\n")}\n${themeCss(fm)}\n.cm-lp-slide {\n${own.replace(importRe, "")}\n}`;
}

/** Whether a slide's text is only `<style>` blocks, which the deck takes out
 *  before it splits slides, so it is no slide there. */
export function onlyStyleBlocks(slideMd: string): boolean {
  return slideMd.replace(STYLE_BLOCK_RE, "").trim() === "";
}

function extractStyleBlocks(md: string): { body: string; styles: string } {
  const blocks: string[] = [];
  const body = md.replace(STYLE_BLOCK_RE, (_m, css: string) => {
    blocks.push(css);
    return "";
  });
  return { body, styles: blocks.length ? `<style>${blocks.join("\n")}</style>` : "" };
}

export interface BuildSlidesOptions {
  drive: DriveMeta | null;
  origin: string;
  driveToken: string;
  /** Cache-bust token for the deck CSS links. */
  bust: string;
  /** The doc's own frontmatter; falls back to any the markdown carries. */
  docFrontmatter: string;
  /** BibTeX library: when present, `[@key]` citations render as inline APA and a
   *  References slide is appended, matching the document preview. */
  bibLib?: BibLibrary | null;
  /** Print-to-PDF: when false, a slide's fragments collapse onto ONE page (the
   *  fully-revealed state) instead of reveal's default one page per fragment
   *  step. Lets an animated deck print one page per slide. Default true. */
  pdfSeparateFragments?: boolean;
}

/**
 * The `<section>` markup for the whole deck (the `.slides` innerHTML), split out
 * so the live preview can re-render in place (postMessage) without reloading the
 * iframe. Nest deeper slides under each `#` section so reveal draws a 2D grid; a
 * single-slide group stays a flat horizontal section, a multi-slide group is
 * wrapped in an outer <section> (reveal's vertical stack).
 */
export function buildSlideSections(md: string, opts: BuildSlidesOptions): string {
  const { drive, origin, driveToken } = opts;
  const { body: rawBody } = stripFrontmatter(md);
  const ctx: AssetCtx = { drive, origin, driveToken };
  const { body: bodyNoStyles } = extractStyleBlocks(rawBody);
  let body = stripCritic(bodyNoStyles);
  // Convert [@key] citations to inline APA, collecting the keys used for the
  // References slide, exactly as the document preview does.
  let usedKeys: Set<string> | null = null;
  if (opts.bibLib) {
    const cited = convertCitations(body, opts.bibLib);
    body = cited.text;
    usedKeys = cited.usedKeys;
  }
  body = rewriteImages(body, ctx); // relative images -> Drive proxy URLs
  // A hidden slide builds to nothing; a stack left with no slides is dropped
  // too, or reveal would show its empty outer section as a blank slide.
  const sections = groupSlides(splitSlides(body))
    .map((group) => group.map((s) => buildSection(s, ctx)).filter(Boolean))
    .map((built) => (built.length <= 1 ? (built[0] ?? "") : `<section>\n${built.join("\n")}\n</section>`))
    .filter(Boolean)
    .join("\n");
  // Append a References slide (raw HTML, not data-markdown) when citations were
  // used. .references-slide can be styled by the deck CSS.
  if (opts.bibLib && usedKeys && usedKeys.size) {
    const refs = formatReferenceList(usedKeys, opts.bibLib);
    if (refs) {
      return `${sections}\n<section class="references-slide" style="text-align:left;font-size:0.5em">${refs.replace("<h2>", `<h2 style="text-align:center">`)}</section>`;
    }
  }
  return sections;
}

export function buildSlidesHtml(md: string, opts: BuildSlidesOptions): string {
  const { drive, origin, driveToken, bust, docFrontmatter } = opts;
  const separateFragments = opts.pdfSeparateFragments !== false;
  const { frontmatter: editorFm, body: rawBody } = stripFrontmatter(md);
  const frontmatter = docFrontmatter || editorFm;
  const { styles: inlineStyles } = extractStyleBlocks(rawBody);
  const sections = buildSlideSections(md, opts);

  const navigationMode = extractNavMode(frontmatter);
  const slideNumber = extractSlideNumber(frontmatter);
  const footer = extractFooter(frontmatter);
  const footerHtml = footer
    ? `<div class="deck-footer">${footer.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>`
    : "";
  // A footer or slide number reserves the foot band at the bottom of every slide (deck-base.css).
  const revealClass = footer || slideNumber !== "false" ? "reveal has-deck-foot" : "reveal";
  const deckCss = extractCssPaths(frontmatter)
    .map((p) => cssUrl(p, drive, origin, driveToken))
    .filter((u): u is string => u !== null)
    .map((u) => `<link rel="stylesheet" href="${u}${u.includes("?") ? "&" : "?"}cb=${bust}">`)
    .join("\n");

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${pdfTitle(docTitle(drive, md), resolveThemeName(frontmatter))}</title>
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@5.1.0/dist/reveal.css">
<style>${PREVIEW_CSS}</style>
<style id="deck-base">${DECK_BASE_CSS}</style>
<style id="deck-theme">${themeCss(frontmatter)}</style>
${deckCss}
${inlineStyles}
</head><body>
<div id="mist-loading"><div class="mist-spinner"></div></div>
<div class="${revealClass}"><div class="slides">${sections}</div>${footerHtml}</div>
<script>
// Runs during parse, before the blocking reveal.js download, so the raw slide
// markup never paints. The waiter overlay is opaque by default (CSS), covering
// everything from the first frame. Keep it (and hide the deck) only while
// embedded in the editor; the standalone print page drops it at once.
(function(){
  var embedded = window.parent !== window;
  var l = document.getElementById('mist-loading');
  var r = document.querySelector('.reveal');
  if (embedded) {
    if (r) r.style.visibility = 'hidden';
    // Mark the embedded preview so the letterbox area can be tinted light grey
    // (the print/PDF page keeps a plain white page).
    document.documentElement.classList.add('mist-embedded');
  }
  else if (l) { l.style.display = 'none'; }
})();
</script>
<script src="https://cdn.jsdelivr.net/npm/reveal.js@5.1.0/dist/reveal.js"></script>
<script src="https://cdn.jsdelivr.net/npm/reveal.js@5.1.0/plugin/markdown/markdown.js"></script>
<script src="https://cdn.jsdelivr.net/npm/reveal.js@5.1.0/plugin/notes/notes.js"></script>
<script>${deckRuntimeScript({ slideNumber, navigationMode, separateFragments })}</script>
</body></html>`;
}
