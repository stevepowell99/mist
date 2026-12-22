import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  showTooltip,
  type DecorationSet,
  type Tooltip,
  type ViewUpdate,
} from "@codemirror/view";
import {
  Annotation,
  EditorSelection,
  EditorState,
  Facet,
  Prec,
  RangeSetBuilder,
  type Range,
  StateEffect,
  StateField,
  Transaction,
  type Text,
} from "@codemirror/state";
import { syntaxTree, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { hasNextSnippetField, hasPrevSnippetField } from "@codemirror/autocomplete";
import { editorParser } from "./cm-markdown";
import { tags } from "@lezer/highlight";
import type { SyntaxNode, SyntaxNodeRef, Tree } from "@lezer/common";
import { MERMAID_START, runMermaid } from "./mermaid";
import { criticSpans, markdownStart, type CriticSpan, type CriticView } from "./critic";
import { noteKey, noteNumbers, scanNotes, type Notes } from "./footnotes";
import { listItemMark } from "./lists";
import { readingViewFacet } from "./reading";
import {
  CALLOUT_ALIAS,
  divFence,
  extractFooter,
  extractSlideNumber,
  isSlideDeck,
  onlyStyleBlocks,
  slideSection,
  slideSpans,
  stripFrontmatter,
} from "./slides-build";
import { slideLiveHtml } from "./slide-thumb";
import { rewriteImagesWith } from "./asset-urls";
import { DECK_SIZE } from "~/shared/constants";
import { anchoredBlock } from "./source-anchors";
import { sizeTables } from "./table-size";
import { citationSpans, convertCitations, formatReferenceList, type BibLibrary } from "./citations";
import { bibOf } from "./cm-citations";
import { hasIcon, renderIcon } from "./icons";
import {
  ATTR_RE,
  backspaceAt,
  breakOutside,
  copyText,
  deepenHeading,
  deleteForwardAt,
  drawnAddressAt,
  linkDestination,
  hiddenAt,
  inCodeAt,
  keepMarks,
  safeInsert,
  snapCaret,
  type Hidden,
  type LiveModel,
} from "./live-edit";
import { closeTagEnd } from "./html-tags";
import { wikiLinkSpans } from "./wikilinks";
import { wrap } from "./cm-shortcuts";
import CATALOGUE from "~/styles/classes.json";

/**
 * Live view (the fourth View) reads like the page: no markdown syntax shows,
 * whatever the cursor does, and the source is seen only in Split. The document
 * is untouched, as everywhere else in this editor: these are decorations
 * painted over the same `Y.Text` bytes, so save, sync, CriticMarkup and the
 * comment threads all see exactly what they saw before.
 *
 * Two layers, both pure at their core so they test without a DOM:
 *  - `hideRanges` (the view plugin): the inline marks, hidden for good. Heading
 *    hashes, emphasis, links, list and quote markers, attributes, escapes, and
 *    the CriticMarkup delimiters, which leaves each suggestion and comment shown
 *    by its styling alone.
 *  - `liveBlocks` (the state field): everything that is more than a line of
 *    prose is drawn and stays drawn: tables, `:::` divs, raw HTML and SVG, code
 *    and diagrams, rules, and in a deck every slide; frontmatter and the lines
 *    that draw nothing are hidden. A click on a drawn block opens Split with the
 *    editor's cursor at that block (`openSource`). A `:::` box of prose, such
 *    as a panel, is not drawn but edited in place (`liveBox`).
 *
 * The editing rules that keep a hidden mark from being half-deleted or typed
 * into are in `live-edit.ts`.
 */

export interface HideRange {
  from: number;
  to: number;
  /** What replaces the range. Nothing by default; a list mark becomes a real
   *  bullet, a later number or letter in a list the one it has (`lists.ts`),
   *  an image becomes the picture itself, a task's `- [x]` a checkbox,
   *  a comment a marker (its words are in the comments panel), an icon
   *  shortcode the icon, and a line entry styles a whole line (a quote, a
   *  callout). */
  show?:
    | { bullet: true }
    | { number: string }
    | { image: { src: string; alt: string } }
    | { line: string }
    | { task: boolean }
    | { mark: string }
    | { text: { value: string; cls: string } }
    | { note: true }
    | { icon: string };
  /** A line's hidden prefix: a heading's `## `, a quote's `> `, a list's `- `.
   *  The caret never rests before one, and Backspace after one removes it. */
  prefix?: true;
}

interface Ctx {
  /** Absolute-position text read. */
  read: (from: number, to: number) => string;
  /** The line containing `pos`, in absolute positions. */
  lineAt: (pos: number) => { from: number; to: number };
  /** Every CriticMarkup span in the document. A span is only a span once its
   *  closer is found, which for a long suggestion can be far below the lines
   *  being decorated, so these come from the whole text. */
  critic: readonly CriticSpan[];
  /** Comments as markers, their words being in the comments panel (the Drive
   *  editor). False where the text is the comment's only copy (the local
   *  editor): there its words stay, and only the braces go. */
  notes: boolean;
  /** The document's BibTeX library, when it has one, for showing a citation as
   *  the reference it stands for. */
  bib?: BibLibrary | null;
  /** What shows as written (`shownSource`), or null: a hidden range or block
   *  overlapping it. */
  shown?: Shown | null;
  /** The view the text is read in, which decides what a list counts. */
  reading: CriticView;
  /** The document's footnotes (`scanNotes`), from the whole text, since a
   *  note's number depends on every reference before it. */
  footnotes: Notes;
}

/** A stretch of the text Live view shows as written: the caret an edit left
 *  (`editCaret`, from = to), or a component chosen for Edit here
 *  (`sourceShown`). */
export interface Shown {
  from: number;
  to: number;
}

/** Whether [from, to) shows as written: it overlaps the shown stretch, or holds
 *  the shown caret strictly inside. */
const isShown = (r: { from: number; to: number }, s: Shown | null | undefined) => !!s && r.from < s.to && r.to > s.from;

/** Whether a reading view leaves out the text at `pos`: struck in Final, added
 *  in Original. */
function notShown(ctx: Ctx, pos: number): boolean {
  const left = ctx.reading === "final" ? "deletion" : ctx.reading === "original" ? "addition" : null;
  return !!left && ctx.critic.some((s) => s.type === left && s.from <= pos && pos < s.to);
}

/** Whitespace run after `pos`, so `## ` hides whole and the text does not indent. */
function spacesAfter(ctx: Ctx, pos: number, limit: number): number {
  let end = pos;
  while (end < limit && /[ \t]/.test(ctx.read(end, end + 1))) end++;
  return end;
}

/** Whitespace run before `pos` (a heading's closing `##` takes its space too). */
function spacesBefore(ctx: Ctx, pos: number, limit: number): number {
  let start = pos;
  while (start > limit && /[ \t]/.test(ctx.read(start - 1, start))) start--;
  return start;
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", copy: "©",
  times: "×", rarr: "→", larr: "←", eacute: "é",
};

/** The character an HTML entity stands for, or null for one not known here. */
function decodeEntity(raw: string): string | null {
  const m = /^&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|(\w+));$/.exec(raw);
  if (!m) return null;
  const code = m[1] ? parseInt(m[1], 10) : m[2] ? parseInt(m[2], 16) : null;
  if (code !== null) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : null;
  return ENTITIES[m[3]] ?? null;
}

/** A link label with no address and no attributes after it, `[words]`: `marked`
 *  prints it as written, brackets and all, unless the file defines it. */
function bareLabel(link: SyntaxNode, ctx: Ctx): boolean {
  return (
    !linkDestination(link) && link.getChildren("LinkMark").length === 2 && ctx.read(link.to, link.to + 1) !== "{"
  );
}

/** Does the inline node [a, b] cut across a CriticMarkup span's edge? Then its
 *  marks stay, since hiding half of a construct the two grammars read
 *  differently would hide the wrong characters. Within a paragraph the parse
 *  keeps each span whole (`cm-markdown.ts`), so only a span that crosses
 *  paragraphs can be cut. */
function crossesCritic(ctx: Ctx, a: number, b: number): boolean {
  return ctx.critic.some((s) => (a < s.from && b > s.from && b < s.to) || (a > s.from && a < s.to && b > s.to));
}

/**
 * Walk the parsed tree between `from` and `to` and return the ranges to hide,
 * ordered and non-overlapping. Positions are the tree's own, which for the
 * editor are absolute document positions. Nothing here reads the selection: a
 * mark is hidden wherever the cursor is, except within what is shown as
 * written (`ctx.shown`): the caret an edit left inside it, where typing is
 * wanted, or a component chosen for Edit here.
 */
function collect(tree: Tree, ctx: Ctx, from: number, to: number): HideRange[] {
  const out: HideRange[] = [];
  /** A callout's `[!tip] ` token, which the parser reads as a link label and
   *  so marks its brackets; added after the walk, which lets it claim them. */
  const calloutTokens: { from: number; to: number }[] = [];
  const add = (a: number, b: number, show?: HideRange["show"], prefix = false) => {
    // A line entry is empty by definition (it styles the line, not a range).
    if (b > a || (show && "line" in show)) {
      out.push({ from: a, to: b, ...(show ? { show } : {}), ...(prefix ? { prefix: true as const } : {}) });
    }
  };
  const inline = (parent: { from: number; to: number }) => !crossesCritic(ctx, parent.from, parent.to);
  /** An address shows as a link's words: an autolink's brackets go. What
   *  follows it in its node, a full stop after a note's address, is the note's
   *  own text, so it loses the muted colour the highlight gives the node. */
  const address = (n: SyntaxNode) => {
    const a = drawnAddressAt(n, ctx.read, ctx.footnotes);
    if (!a || !inline(a)) return;
    if (!a.bracketed) add(a.from, a.to, { mark: "cm-lp-link" });
    else {
      add(a.from, a.from + 1);
      add(a.from + 1, a.to - 1, { mark: "cm-lp-link" });
      add(a.to - 1, a.to);
    }
    if (a.to < n.to) add(a.to, n.to, { mark: "cm-lp-plain" });
  };

  tree.iterate({
    from,
    to,
    enter: (n: SyntaxNodeRef) => {
      const parent = n.node.parent;
      if (!parent) return;
      switch (n.name) {
        case "HeaderMark": {
          // ATX only. A setext underline is also a HeaderMark, and hiding it
          // would leave the heading text looking like a plain paragraph.
          if (!/^ATXHeading/.test(parent.name)) return;
          const line = ctx.lineAt(n.from);
          // The opening run starts the heading, which leading CriticMarkup can
          // put further along the line (`{++# Heading`, `cm-markdown.ts`).
          if (n.from === parent.from) add(n.from, spacesAfter(ctx, n.to, line.to), undefined, true);
          // A closing run (`## Heading ##`) takes the space before it instead.
          else add(spacesBefore(ctx, n.from, line.from), n.to);
          return;
        }
        case "EmphasisMark":
        case "StrikethroughMark":
          if (inline(parent)) add(n.from, n.to);
          return;
        case "CodeMark":
          // Also the fence of a code block, which is drawn whole.
          if (parent.name === "InlineCode" && inline(parent)) add(n.from, n.to);
          return;
        case "Link": {
          // Only a link to somewhere takes the link colour. The parser also reads
          // a Pandoc span, `[words]{.teal}`, and a bare `[words]` (a footnote
          // mark, an uncited `[@key]`) as links; their words are text, so they
          // keep the colour of the line they sit in, on whatever page that is.
          const marks = n.node.getChildren("LinkMark");
          const span = !linkDestination(n.node) && ctx.read(n.to, n.to + 1) === "{";
          if (marks.length >= 2 && !span && !bareLabel(n.node, ctx)) {
            add(marks[0].to, marks[1].from, { mark: "cm-lp-link" });
          }
          return;
        }
        case "Autolink":
          address(n.node);
          return;
        case "URL":
          // A link's destination goes with its marks. Any other is an address
          // where `drawnAddressAt` says so: in running text, in a span's words,
          // or a note that is only one, `[^name]: https://…`, which the parser
          // reads as a link reference definition. The note's label is the
          // footnote's.
          if (parent.name !== "Link" || linkDestination(parent)?.from !== n.from) address(n.node);
          else if (inline(parent)) add(n.from, n.to);
          return;
        case "LinkMark":
        case "LinkTitle":
          // A Link only. An image's own marks are handled by the Image branch,
          // which replaces the whole thing with the picture.
          if (parent.name === "Link" && inline(parent) && !bareLabel(parent, ctx)) add(n.from, n.to);
          return;
        case "ListMark": {
          // A bullet list's `-`, `*` or `+` becomes a real bullet, taking the
          // space after it, so the bullet and the text are one prefix. In a
          // numbered or lettered list the first marker stays as typed, since
          // it sets where the list starts, and each later one shows the
          // number it has, whatever was typed.
          if (parent.name !== "ListItem" && parent.name !== "LetterItem") return;
          if (parent.node.parent?.name !== "BulletList" || parent.name === "LetterItem") {
            const m = listItemMark(parent.node, ctx.read, (i) => notShown(ctx, i.from));
            if (m && !m.first) add(n.from, spacesAfter(ctx, n.to, ctx.lineAt(n.from).to), { number: m.label }, true);
            return;
          }
          const line = ctx.lineAt(n.from);
          // Obsidian's task, `- [ ]` or `- [x]`: the mark and the box together
          // become the one checkbox `marked` renders in the Preview pane.
          const task = /^[ \t]\[([ xX])\](?=[ \t]|$)/.exec(ctx.read(n.to, line.to));
          if (task) {
            add(n.from, spacesAfter(ctx, n.to + task[0].length, line.to), { task: task[1] !== " " }, true);
            return;
          }
          add(n.from, spacesAfter(ctx, n.to, line.to), { bullet: true }, true);
          return;
        }
        case "Image": {
          // The picture itself, in place of its markup. The pattern is the one
          // `rewriteImages` uses, angle-bracket form included (which is how a
          // path with spaces must be written).
          const m = /^!\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\s*\)$/.exec(ctx.read(n.from, n.to));
          if (!m) return;
          add(n.from, n.to, { image: { alt: m[1], src: (m[2] ?? m[3]).trim() } });
          return;
        }
        case "QuoteMark": {
          // The `>` of a blockquote, with the line styled as a quote instead.
          const line = ctx.lineAt(n.from);
          add(n.from, spacesAfter(ctx, n.to, line.to), undefined, true);
          return;
        }
        case "Blockquote": {
          // Every line of the quote carries the style, and a callout header
          // (`> [!tip] Title`) colours the block and drops its `[!tip]` token.
          const first = ctx.read(n.from, ctx.lineAt(n.from).to);
          const cm = /^\s*>\s*\[!([\w-]+)\][-+]?/.exec(first);
          const type = cm ? (CALLOUT_ALIAS[cm[1].toLowerCase()] ?? cm[1].toLowerCase()) : null;
          const cls = type ? `cm-lp-quote cm-lp-callout cm-lp-callout-${type}` : "cm-lp-quote";
          for (let p = n.from, first_ = true; p <= n.to; first_ = false) {
            const line = ctx.lineAt(p);
            add(line.from, line.from, { line: type && first_ ? `${cls} cm-lp-callout-head` : cls });
            if (line.to >= n.to) break;
            p = line.to + 1;
          }
          if (cm) {
            const at = first.indexOf("[!");
            const end = first.indexOf("]", at) + 1;
            calloutTokens.push({ from: n.from + at, to: spacesAfter(ctx, n.from + end, ctx.lineAt(n.from).to) });
          }
          return;
        }
        case "Escape":
          // `\*` shows as `*`: the backslash goes.
          add(n.from, n.from + 1);
          return;
        case "HardBreak":
          // A backslash at the end of a line; two trailing spaces show nothing anyway.
          if (ctx.read(n.from, n.from + 1) === "\\") add(n.from, n.from + 1);
          return;
        case "Entity": {
          const ch = decodeEntity(ctx.read(n.from, n.to));
          if (ch !== null) add(n.from, n.to, { text: { value: ch, cls: "" } });
          return;
        }
        case "HTMLTag":
        case "Comment":
          // Inline HTML (`<br>`, `<span ...>`, `<!-- -->`) in running text: the
          // tags go and the words stay. A raw `<img>` stays, since hiding it
          // would hide the picture.
          if (!/^<img\b/i.test(ctx.read(n.from, n.from + 4))) add(n.from, n.to);
          return;
        default:
          return;
      }
    },
  });

  const treeCount = out.length;

  // Several things the parser gives no node for, so they are read off the text.
  // All of them skip code, where the same characters are content.
  const slice = ctx.read(from, to);
  const inCode = (pos: number) => inCodeAt(tree, pos);

  // Constructs the markdown parser reads as something else own their characters
  // outright: inside `[[a wikilink]]` or `[@a citation]` the parser sees a link
  // label and marks its brackets for hiding, which would fight the decoration
  // put there here. Anything the tree walk found inside one of these is dropped.
  const claimed: { from: number; to: number }[] = [];

  for (const t of calloutTokens) {
    claimed.push(t);
    add(t.from, t.to, undefined, true);
  }

  // CriticMarkup: the delimiters go, and the span shows by its styling
  // (`cm-criticmarkup.ts`). A comment becomes a marker where its words are in
  // the comments panel, and keeps its words where they are the only copy.
  for (const s of ctx.critic) {
    if (s.to < from || s.from > to || inCode(s.from)) continue;
    if (s.type === "comment" && ctx.notes) {
      claimed.push({ from: s.from, to: s.to });
      add(s.from, s.to, { note: true });
      continue;
    }
    add(s.from, s.contentFrom);
    if (s.sep) add(s.sep.from, s.sep.to);
    add(s.contentTo, s.to);
  }

  // Obsidian's embed, `![[picture.png]]` or `![[picture.png|alt]]`, which the
  // markdown parser does not know: only an image target becomes a picture, so
  // `![[a note]]` stays a wikilink.
  const wikis = wikiLinkSpans(slice, from).filter((w) => !inCode(w.from));
  for (const w of wikis) {
    if (!w.embed) continue;
    const src = ctx.read(w.target.from, w.target.to).trim();
    if (!/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(src)) continue;
    claimed.push({ from: w.from, to: w.to });
    add(w.from, w.to, { image: { alt: w.alias ? ctx.read(w.alias.from, w.alias.to) : "", src } });
  }

  // The Garden's own callout block: a `--{.tip}` line, content, then a `--`.
  // The marker lines are hidden by `liveBlocks`; the lines between take the
  // callout's colour.
  let dashType: string | null = null;
  for (let p = from; p <= to; ) {
    const line = ctx.lineAt(p);
    const text = ctx.read(line.from, line.to);
    const open = /^\s*--\{\.([A-Za-z][\w-]*)\}\s*$/.exec(text);
    if (open) {
      const head = open[1].split("-")[0].toLowerCase();
      dashType = CALLOUT_ALIAS[head] ?? head;
    } else if (dashType && text.trim() === "--") {
      dashType = null;
    } else if (dashType) {
      add(line.from, line.from, { line: `cm-lp-callout cm-lp-callout-${dashType}` });
    }
    if (line.to >= to) break;
    p = line.to + 1;
  }

  // Obsidian's wikilink, `[[target]]` or `[[target|the words to show]]`: the
  // brackets and the target go, leaving the words a reader is meant to read,
  // styled as a link. The image embed above has already claimed any `![[...]]`.
  // The target is edited from the caret's tooltip (`linkTooltip`).
  for (const w of wikis) {
    if (w.embed) continue;
    claimed.push({ from: w.from, to: w.to });
    // With an alias, everything up to it goes (`[[target|`); without one, the
    // target itself is what a reader reads, so only the brackets go.
    const shownFrom = w.alias ? w.alias.from : w.target.from;
    add(w.from, shownFrom);
    add(shownFrom, w.to - 2, { mark: "cm-lp-wikilink" });
    add(w.to - 2, w.to); // `]]`
  }

  // A footnote. A reference to a numbered note, `[^name]`, shows as the number
  // the rendered page gives it. The note's definition stays where it is
  // written and is edited there: its `[^name]: ` label becomes the number, as
  // the line's prefix, and its lines are set as a note. A reference without a
  // note, and a note the text never refers to, show as typed; claiming them
  // keeps the parser's link brackets, which is what `[^name]` looks like to it,
  // from being hidden and leaving a bare `^name`.
  for (const r of ctx.footnotes.refs) {
    if (r.to < from || r.from > to) continue;
    claimed.push({ from: r.from, to: r.to });
    if (r.n !== null) add(r.from, r.to, { text: { value: String(r.n), cls: "cm-lp-fnref" } });
  }
  for (const d of ctx.footnotes.defs) {
    if (d.to < from || d.from > to) continue;
    claimed.push(d.label);
    if (d.n === null) continue;
    add(d.label.from, d.label.to, { text: { value: String(d.n), cls: "cm-lp-fndef" } }, true);
    for (let p = Math.max(d.from, from); p <= Math.min(d.to, to); ) {
      const line = ctx.lineAt(p);
      add(line.from, line.from, { line: "cm-lp-fnline" });
      p = line.to + 1;
    }
  }

  // Obsidian's highlight, `==like this==`, which the markdown parser does not
  // know. CriticMarkup's own highlight is `{==...==}`, which the pattern skips.
  for (const m of slice.matchAll(/(?<!\{)==(?!\s)([^\n=]+?)(?<!\s)==(?!\})/g)) {
    const start = from + (m.index ?? 0);
    if (inCode(start)) continue;
    const end = start + m[0].length;
    add(start, start + 2);
    add(start + 2, end - 2, { mark: "cm-lp-mark" });
    add(end - 2, end);
  }

  // An icon shortcode, `:rocket:`, shows as the icon the render draws. Only a
  // known name counts, so `12:30` and the `:::` fences are left alone.
  for (const m of slice.matchAll(/:([a-z][a-z0-9-]*):/g)) {
    const start = from + (m.index ?? 0);
    if (!hasIcon(m[1]) || inCode(start)) continue;
    add(start, start + m[0].length, { icon: m[1] });
  }

  // Citations show as the reference they stand for, the same inline APA the
  // Preview pane renders, when the document has a `.bib` to resolve them. The
  // markdown parser reads `[@key]` as a link label, so the brackets are already
  // marked for hiding; a citation therefore takes precedence over anything
  // inside it (see the filter below), or the two would fight and the citation
  // would lose.
  if (ctx.bib) {
    for (const c of citationSpans(slice, ctx.bib, from)) {
      if (inCode(c.from)) continue;
      claimed.push({ from: c.from, to: c.to });
      add(c.from, c.to, { text: { value: c.text, cls: "cm-lp-cite" } });
    }
  }

  // Pandoc attributes (`{.rounded}`, `{#id}`, `{width=4cm}`) are authoring
  // detail, so they go too; the caret's tooltip shows them (`linkTooltip`). A
  // CriticMarkup span opens `{+`, `{-`, `{~`, `{>`, `{=`, none of which start an
  // attribute.
  for (const m of slice.matchAll(ATTR_RE)) {
    const start = from + (m.index ?? 0);
    if (inCode(start)) continue;
    add(start, start + m[0].length);
  }

  // Drop what the tree walk found inside a claimed construct, then order the
  // lot. Everything from `treeCount` on came from the scans above, which own
  // those characters by definition.
  const ordered = [
    ...out.slice(0, treeCount).filter((r) => !claimed.some((c) => r.from < c.to && r.to > c.from)),
    ...out.slice(treeCount),
  ];
  ordered.sort((a, b) => a.from - b.from || a.to - b.to);
  // Merge touching hidden ranges. A link hides as `]`, `(`, the URL and `)`,
  // four ranges in a row: left separate, the caret can sit at a boundary
  // BETWEEN two of them, which is invisible and puts typed text inside the URL.
  // One range per contiguous run is one atom, so End lands after it and typing
  // appends where it looks like it will. A line's prefix merges only with
  // another prefix, so Backspace can remove the prefix and nothing after it.
  const kept: HideRange[] = [];
  let prevHide: HideRange | null = null;
  let hiddenTo = -1;
  for (const r of ordered) {
    // A line style or a marked span hides nothing, so it neither merges with a
    // hide nor conflicts with one.
    if (r.show && ("line" in r.show || "mark" in r.show)) {
      kept.push({ ...r });
      continue;
    }
    if (prevHide && !prevHide.show && !r.show && r.from <= prevHide.to && !!prevHide.prefix === !!r.prefix) {
      prevHide.to = Math.max(prevHide.to, r.to);
      hiddenTo = prevHide.to;
      continue;
    }
    if (r.from < hiddenTo) continue;
    const copy = { ...r };
    kept.push(copy);
    prevHide = copy;
    hiddenTo = copy.to;
  }
  // Last, after merging, so a run hidden as one atom shows as one.
  const shown = ctx.shown;
  return shown ? kept.filter((r) => !(isHiding(r) && isShown(r, shown))) : kept;
}

/**
 * The footnotes Live view draws. A deck draws none, as its slides do not: a
 * slide has no foot to list them at, so there every one shows as typed.
 */
function liveNotes(text: string, reading: CriticView): Notes {
  const notes = scanNotes(text, reading);
  if (!notes.count || !isSlideDeck(text)) return notes;
  return {
    refs: notes.refs.map((r) => ({ ...r, n: null })),
    defs: notes.defs.map((d) => ({ ...d, n: null })),
    count: 0,
  };
}

function textCtx(
  text: string,
  notes: boolean,
  bib: BibLibrary | null,
  shown: Shown | null = null,
  reading: CriticView = "suggestions",
): Ctx {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") lineStarts.push(i + 1);
  return {
    read: (a, b) => text.slice(a, b),
    lineAt: (pos) => {
      let lo = 0;
      let hi = lineStarts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (lineStarts[mid] <= pos) lo = mid;
        else hi = mid - 1;
      }
      const start = lineStarts[lo];
      const nl = text.indexOf("\n", start);
      return { from: start, to: nl === -1 ? text.length : nl };
    },
    critic: criticSpans(text),
    notes,
    bib,
    shown,
    reading,
    footnotes: liveNotes(text, reading),
  };
}

/**
 * The hide decision as a pure function: parse `text` and return what Live view
 * hides. Same logic the plugin runs. `inlineComments` keeps a comment's words
 * (the local editor, where the text is the comment's only copy); `shown` is
 * what shows as written (`shownSource`); `reading` is the reading view, whose
 * text the footnotes are numbered from.
 */
export function hideRanges(
  text: string,
  opts: { bib?: BibLibrary | null; inlineComments?: boolean; shown?: Shown | null; reading?: CriticView } = {},
): HideRange[] {
  const tree = editorParser.parse(text);
  const ctx = textCtx(text, !opts.inlineComments, opts.bib ?? null, opts.shown ?? null, opts.reading);
  return collect(tree, ctx, 0, text.length);
}

export interface SlidePart {
  from: number;
  to: number;
  text: string;
}

const CODE_FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** A raw HTML block's first line: a tag at the start of the line. */
const HTML_START = /^ {0,3}<([A-Za-z][\w-]*)/;
/** Phrasing elements, which open a paragraph rather than a block of their own,
 *  and the two elements that draw nothing (a deck hoists its `<style>` blocks). */
const NOT_A_PART_TAG =
  /^(?:a|abbr|b|br|cite|code|del|em|i|ins|kbd|mark|q|s|small|span|strong|sub|sup|time|u|var|style|script)$/i;

/**
 * The parts of a region that draw as blocks of their own: each fenced div
 * (`:::`) and each raw HTML block (an inline `<svg>`, say) that no selection
 * range touches, edges included, with positions `base` plus the offset in
 * `text`. A div the selection is inside is not a part, and its own parts are
 * found the same way, so in a two-column region the column a selection is in
 * is not drawn and the other column is. Live view passes no selection, so every
 * part of a document is drawn (`liveBlocks`).
 *
 * The split follows the render. Fences pair through `divFence`, the reading
 * `convertDivs` uses, and a fence inside a code block is code. A speaker-notes
 * div is never a part, since the render hides it. An HTML block starts where a
 * paragraph could not continue (CommonMark: a tag on its own line cannot
 * interrupt a paragraph) and runs to its closing tag, blank lines inside an SVG
 * included, then on to the next blank line or fence, as the markdown renderer
 * reads it.
 */
export function slideParts(text: string, sel: readonly { from: number; to: number }[], base = 0): SlidePart[] {
  const lines = text.split("\n");
  const starts: number[] = [];
  for (let p = 0, i = 0; i < lines.length; i++) {
    starts.push(p);
    p += lines[i].length + 1;
  }
  const lineEnd = (i: number) => starts[i] + lines[i].length;
  const touched = (i: number, j: number) =>
    sel.some((r) => r.from <= base + lineEnd(j) && r.to >= base + starts[i]);
  const out: SlidePart[] = [];

  /** Index of the line closing the code fence opened at line `i`, or the last
   *  line of the region when it never closes. */
  const codeEnd = (i: number, hi: number, mark: string) => {
    const close = new RegExp(`^ {0,3}${mark[0] === "`" ? "`" : "~"}{3,}`);
    for (let j = i + 1; j < hi; j++) if (close.test(lines[j])) return j;
    return hi - 1;
  };

  /** Last line of the HTML block opened by tag `name` at line `i`: the line
   *  holding its matching close tag, then on to the next blank line or fence. */
  const htmlEnd = (i: number, hi: number, name: string) => {
    let j = i;
    const at = closeTagEnd(text, starts[i], name, lineEnd(hi - 1));
    if (at >= 0) while (j + 1 < hi && starts[j + 1] <= at) j++;
    while (j + 1 < hi && lines[j + 1].trim() !== "" && !divFence(lines[j + 1])) j++;
    return j;
  };

  const scan = (lo: number, hi: number) => {
    let inPara = false;
    for (let i = lo; i < hi; ) {
      const line = lines[i];
      const code = CODE_FENCE.exec(line);
      if (code) {
        i = codeEnd(i, hi, code[1]) + 1;
        inPara = false;
        continue;
      }
      const fence = divFence(line);
      if (fence && fence !== "close") {
        let depth = 1;
        let j = i + 1;
        for (; j < hi; j++) {
          const c = CODE_FENCE.exec(lines[j]);
          if (c) {
            j = codeEnd(j, hi, c[1]);
            continue;
          }
          const f = divFence(lines[j]);
          if (f === "close" && --depth === 0) break;
          if (f && f !== "close") depth++;
        }
        // An unclosed div runs to the end, where `convertDivs` closes it.
        const end = Math.min(j, hi - 1);
        if (!fence.classes.includes("notes")) {
          if (!touched(i, end)) out.push({ from: base + starts[i], to: base + lineEnd(end), text: text.slice(starts[i], lineEnd(end)) });
          else scan(i + 1, j < hi ? j : hi);
        }
        i = end + 1;
        inPara = false;
        continue;
      }
      if (fence === "close" || line.trim() === "") {
        // A blank line, or a closer with no div open, which the render drops.
        i++;
        inPara = false;
        continue;
      }
      const tag = HTML_START.exec(line);
      if (!inPara && tag && !NOT_A_PART_TAG.test(tag[1])) {
        const end = htmlEnd(i, hi, tag[1]);
        if (!touched(i, end)) out.push({ from: base + starts[i], to: base + lineEnd(end), text: text.slice(starts[i], lineEnd(end)) });
        i = end + 1;
        inPara = false;
        continue;
      }
      // A heading is one line; anything else may be a paragraph the next line continues.
      inPara = !/^ {0,3}#{1,6}(\s|$)/.test(line.slice(markdownStart(line)));
      i++;
    }
  };
  scan(0, lines.length);
  return out;
}

/** The house framework's colours (classes.json), each with `--c-<name>` tokens. */
const COLOURS: ReadonlySet<string> = new Set(
  Object.keys((CATALOGUE as { axes: { colour: { classes: Record<string, string> } } }).axes.colour.classes),
);
const BOX_CLASS = new Set(["panel", "callout", "light", "dark", "solid"]);

/** A `:::` box Live view edits in place: its fence lines, hidden, and the lines
 *  between, each painted as the box (`style` holds its colours). */
export interface LiveBox {
  fences: { from: number; to: number }[];
  lines: { from: number; cls: string }[];
  style: string;
  /** From its first line's start to its last line's end, fences excluded. */
  inner: { from: number; to: number };
  /** Where its classes sit on the opening fence, inside any braces. */
  classes: { from: number; to: number };
}

/**
 * Whether a part (`slideParts`) is a box of prose that Live view edits in place
 * rather than draws, as it does the Garden's `--{.tip}` callout: a `:::` div
 * that is a panel, a callout or a filled box, with nothing but the framework's
 * box, colour, fill, border and shade classes, no id or style of its own, and
 * no table, code, HTML or div inside. Its fence lines are hidden and the lines
 * between carry the box's fill and bar, so the text is typed into where it
 * shows. Anything else (a grid of cards, columns, a picture) is drawn, and a
 * click on it opens Split. Null when the part is not such a box.
 */
export function liveBox(part: { from: number; text: string }): LiveBox | null {
  const lines = part.text.split("\n");
  const open = divFence(lines[0]);
  if (!open || open === "close" || open.id || open.style) return null;
  let colour: string | null = null;
  let fill: string | null = null;
  let edge: string | null = null;
  for (const c of open.classes) {
    if (COLOURS.has(c)) colour ??= c;
    else if (c.startsWith("bg-") && COLOURS.has(c.slice(3))) fill = c.slice(3);
    else if (c.startsWith("border-") && COLOURS.has(c.slice(7))) edge = c.slice(7);
    else if (!BOX_CLASS.has(c)) return null;
  }
  const has = (c: string) => open.classes.includes(c);
  const bar = has("panel") || has("callout");
  if (!bar && !fill) return null;
  const closed = lines.length > 1 && divFence(lines[lines.length - 1]) === "close";
  const inner = lines.slice(1, closed ? -1 : undefined);
  if (inner.length === 0) return null;
  if (inner.some((l) => divFence(l) || CODE_FENCE.test(l) || HTML_START.test(l) || /^\s*\|/.test(l))) return null;

  // The rendered box's colours (deck-base.css: .panel, .bg-*, .border-*): a
  // pale fill of its hue, or the deep one for .dark, and a bar in the hue. A
  // callout without a hue is the neutral grey panel. Text on a pale fill is the
  // framework's ink, so it reads in a dark editor theme too.
  const hue = colour ?? (has("callout") ? "grey" : null);
  const boxFill = fill
    ? has("solid") ? `var(--c-${fill})` : `var(--c-${fill}-pale)`
    : hue ? (has("dark") ? `var(--c-${hue}-deep)` : `var(--c-${hue}-pale)`) : "transparent";
  const text = fill
    ? has("solid") ? `var(--c-${fill}-on)` : "var(--ink)"
    : hue ? (has("dark") ? "#fff" : "var(--ink)") : "inherit";
  const barColour = edge ? `var(--c-${edge})` : hue ? `var(--c-${hue})` : "var(--color-border)";
  const style = `--box-fill:${boxFill};--box-text:${text};--box-bar:${barColour}`;

  const starts: number[] = [];
  for (let p = part.from, i = 0; i < lines.length; i++) {
    starts.push(p);
    p += lines[i].length + 1;
  }
  const lineSpan = (i: number) => ({ from: starts[i], to: starts[i] + lines[i].length });
  const fences = [lineSpan(0), ...(closed ? [lineSpan(lines.length - 1)] : [])];
  const boxed = `cm-lp-box${bar || edge ? " cm-lp-box-bar" : ""}`;
  const out = inner.map((_, k) => {
    const edges = `${k === 0 ? " cm-lp-box-first" : ""}${k === inner.length - 1 ? " cm-lp-box-last" : ""}`;
    return { from: starts[k + 1], cls: boxed + edges };
  });
  // `::: {.panel .teal}` or `::: panel`: divFence has read it as one or the other.
  const attr = /^(\s*:{3,}\s*)(?:\{([^}]*)\}|(\S.*?))\s*$/.exec(lines[0])!;
  const classesFrom = part.from + attr[1].length + (attr[2] !== undefined ? 1 : 0);
  return {
    fences,
    lines: out,
    style,
    inner: { from: starts[1], to: starts[inner.length] + inner[inner.length - 1].length },
    classes: { from: classesFrom, to: classesFrom + (attr[2] ?? attr[3]).length },
  };
}

export type LiveBlockKind = "slide" | "part" | "table" | "mermaid" | "code" | "rule" | "hide";

/** A fenced code block's contents: its lines between the opening fence and
 *  the closing one, or to the end when the fence never closes. A drawn block's
 *  source is the whole fence, and a diagram given its fence lines does not parse. */
export function fenceBody(fence: string): string {
  const lines = fence.split("\n");
  const closed = lines.length > 1 && /^\s*(`{3,}|~{3,})\s*$/.test(lines[lines.length - 1]);
  return lines.slice(1, closed ? -1 : undefined).join("\n");
}

/** A run of whole lines Live view draws (or hides) in place of its source. */
export interface LiveBlock {
  from: number;
  to: number;
  kind: LiveBlockKind;
  source: string;
}

/**
 * What Live view draws in place of whole lines, as pure data: for a deck, each
 * slide as a card, and nothing else; for a document, each fenced div and raw
 * HTML block (`slideParts`), each table, code block and diagram, each rule, and
 * nothing at all for the lines that draw nothing (frontmatter, `<style>` and
 * `<script>` blocks, HTML comments, the Garden's `--{.tip}` marker lines, the
 * fence lines of a box edited in place). Ordered and non-overlapping; a block
 * inside a drawn div belongs to the div. `boxes` are the divs edited in place
 * (`liveBox`).
 */
export function liveBlocks(
  text: string,
  tree: Tree,
  shown: Shown | null = null,
): { deck: boolean; blocks: LiveBlock[]; boxes: LiveBox[] } {
  const { body } = stripFrontmatter(text);
  const bodyOffset = text.length - body.length;
  const lineEndAt = (pos: number) => {
    const nl = text.indexOf("\n", pos);
    return nl < 0 ? text.length : nl;
  };
  const lineStartAt = (pos: number) => text.lastIndexOf("\n", pos - 1) + 1;
  const found: LiveBlock[] = [];
  const boxes: LiveBox[] = [];
  const add = (from: number, to: number, kind: LiveBlockKind) => {
    const a = lineStartAt(from);
    const b = lineEndAt(Math.max(from, to - (to > from && text[to - 1] === "\n" ? 1 : 0)));
    found.push({ from: a, to: b, kind, source: text.slice(a, b) });
  };
  // The frontmatter: its closing `---` line, without the newline after it.
  if (bodyOffset > 0) add(0, bodyOffset, "hide");

  const deck = isSlideDeck(text);
  if (deck) {
    const spans = slideSpans(body);
    for (const s of spans) {
      if (s.text.trim()) add(bodyOffset + s.from, bodyOffset + s.to, onlyStyleBlocks(s.text) ? "hide" : "slide");
    }
    // The `---` lines between slides draw nothing in a run of cards.
    for (let p = bodyOffset; p < text.length; ) {
      const end = lineEndAt(p);
      if (text.slice(p, end).trim() === "---" && !found.some((b) => p >= b.from && p <= b.to)) add(p, end, "hide");
      p = end + 1;
    }
  } else {
    for (const part of slideParts(body, [], bodyOffset)) {
      const box = liveBox(part);
      if (!box) {
        add(part.from, part.to, "part");
        continue;
      }
      for (const f of box.fences) add(f.from, f.to, "hide");
      boxes.push(box);
    }
    tree.iterate({
      from: bodyOffset,
      enter: (n) => {
        switch (n.name) {
          case "Table":
            add(n.from, n.to, "table");
            return false;
          case "FencedCode": {
            const fence = text.slice(n.from, n.to);
            const info = fence.split("\n", 1)[0].replace(/^\s*(`{3,}|~{3,})\s*/, "").trim();
            add(n.from, n.to, /^\{?mermaid\}?$/i.test(info) || MERMAID_START.test(fenceBody(fence)) ? "mermaid" : "code");
            return false;
          }
          case "HorizontalRule":
            add(n.from, n.to, "rule");
            return false;
          case "CommentBlock":
            add(n.from, n.to, "hide");
            return false;
          case "HTMLBlock":
            // Style and script draw nothing; any other HTML block is a part.
            if (/^\s*<(style|script)\b/i.test(text.slice(n.from, n.from + 12))) add(n.from, n.to, "hide");
            return false;
          default:
            return undefined;
        }
      },
    });
    // The Garden's callout markers, a `--{.tip}` line and its closing `--`.
    let open = false;
    for (let p = bodyOffset; p <= text.length; ) {
      const end = lineEndAt(p);
      const line = text.slice(p, end);
      if (/^\s*--\{\.[A-Za-z][\w-]*\}\s*$/.test(line)) {
        open = true;
        add(p, end, "hide");
      } else if (open && line.trim() === "--") {
        open = false;
        add(p, end, "hide");
      }
      if (end >= text.length) break;
      p = end + 1;
    }
  }

  // Earliest first, the larger of two at the same line first, so a div owns
  // what is inside it; anything overlapping a block already taken is dropped.
  found.sort((a, b) => a.from - b.from || b.to - a.to);
  const blocks: LiveBlock[] = [];
  let lastTo = -1;
  for (const b of found) {
    if (b.from <= lastTo) continue;
    blocks.push(b);
    lastTo = b.to;
  }
  // A block within what is shown as written is not drawn (`shownSource`).
  return { deck, blocks: shown ? blocks.filter((b) => !isShown(b, shown)) : blocks, boxes };
}

/** Where a click on a drawn block, or on a picture, goes: Split, with the
 *  editor's cursor at `pos`. Each editor provides it; without one the cursor is
 *  put there and Live view stays. */
const openSourceFacet = Facet.define<(pos: number) => void, ((pos: number) => void) | null>({
  combine: (v) => v[0] ?? null,
});

/** The document's image resolver (`livePreview`'s `resolveSrc`), for the drawn
 *  slides and parts, which the block field builds from the state alone. */
const resolveSrcFacet = Facet.define<(src: string) => string, (src: string) => string>({
  combine: (v) => v[0] ?? ((s) => s),
});

/** An editor dispatches this when its asset context changes (the asset token
 *  arrives or is renewed), so the drawn slides and parts take the new image
 *  URLs. Inline images take them at the view plugin's next rebuild. */
export const assetsChanged = StateEffect.define<null>();

/** Marks a selection Live view placed itself, which the caret rules leave be. */
const placed = Annotation.define<boolean>();

function openAt(view: EditorView, pos: number) {
  const open = view.state.facet(openSourceFacet);
  if (open) open(pos);
  else view.dispatch({ selection: { anchor: pos }, scrollIntoView: false, annotations: placed.of(true) });
}

/** The widget's own start in the document, read from the DOM at event time:
 *  `eq` keeps a widget's DOM, and its listener's captured position, after an
 *  edit above it has moved the source. */
function widgetPos(view: EditorView, dom: HTMLElement, fallback: number): number {
  try {
    return view.posAtDOM(dom);
  } catch {
    return fallback;
  }
}

/**
 * A hidden mark, drawn as nothing. It carries the text it hides, so a change to
 * part of a mark (`##` to `###`, its space kept) redraws the whole mark. With
 * every hidden mark equal, CodeMirror kept the unchanged part as a second
 * widget, and the next key typed on the line garbled it: the browser put the
 * text somewhere CodeMirror did not expect.
 */
class HiddenMarkWidget extends WidgetType {
  constructor(readonly source: string) {
    super();
  }
  eq(other: HiddenMarkWidget) {
    return other.source === this.source;
  }
  toDOM() {
    return document.createElement("span");
  }
  /** As CodeMirror's own empty widget has it: measured as absent. */
  get isHidden() {
    return true;
  }
}

/** The number or letter a list item has, in place of the one typed. */
class NumberWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly label: string,
  ) {
    super();
  }
  eq(other: NumberWidget) {
    return other.source === this.source && other.label === this.label;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-lp-number";
    span.textContent = `${this.label}\u00a0`;
    return span;
  }
}

/** A list's real bullet, standing in for its `- ` (`source`, as above). */
class BulletWidget extends WidgetType {
  constructor(readonly source: string) {
    super();
  }
  eq(other: BulletWidget) {
    return other.source === this.source;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-lp-bullet";
    span.textContent = "•";
    return span;
  }
}

/** The picture itself, in place of `![alt](src)`. The src is resolved by the
 *  caller (the document's own asset proxy), because this module knows nothing
 *  about Drive or the local sidecar. A click offers Edit here or Split View (`offerEdit`). */
class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly from: number,
    readonly length: number,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return other.src === this.src && other.alt === this.alt;
  }
  toDOM(view: EditorView) {
    // The root is a wrapper so a broken image can be swapped INSIDE it.
    // CodeMirror ignores mutations within a widget's own DOM, but replacing the
    // root itself changes the line around it, which it reads back as typed text:
    // the fallback below was being saved into the file in place of the image.
    const wrap = document.createElement("span");
    wrap.className = "cm-lp-imgwrap";
    const img = document.createElement("img");
    img.className = "cm-lp-img";
    img.src = this.src;
    img.alt = this.alt;
    // A broken src must not leave a blank gap with nothing to click: fall back
    // to the alt text and the path.
    img.addEventListener("error", () => {
      img.replaceWith(
        Object.assign(document.createElement("span"), {
          className: "cm-lp-img-missing",
          textContent: `[image not found: ${this.src}]`,
        }),
      );
    });
    wrap.appendChild(img);
    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const from = widgetPos(view, wrap, this.from);
      offerEdit(view, e, { from, to: from + this.length }, from);
    });
    return wrap;
  }
  get estimatedHeight() {
    return 120;
  }
  ignoreEvent(e: Event) {
    return e.type === "mousedown";
  }
}

/** A task's checkbox, in place of its `- [x] `. Not interactive: CSS lets the
 *  click through to the line. */
class TaskWidget extends WidgetType {
  constructor(readonly done: boolean) {
    super();
  }
  eq(other: TaskWidget) {
    return other.done === this.done;
  }
  toDOM() {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-lp-task";
    box.checked = this.done;
    box.tabIndex = -1;
    return box;
  }
}
const taskOpen = Decoration.replace({ widget: new TaskWidget(false) });
const taskDone = Decoration.replace({ widget: new TaskWidget(true) });

/** A comment, as a marker: its words are in the comments panel. A click puts
 *  the cursor on it, which is what selects its card there. */
class NoteWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.className = "cm-lp-note";
    span.title = "Comment";
    span.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: widgetPos(view, span, 0) }, annotations: placed.of(true) });
      view.focus();
    });
    return span;
  }
  ignoreEvent(e: Event) {
    return e.type === "mousedown";
  }
}
const note = Decoration.replace({ widget: new NoteWidget() });

/** An icon shortcode drawn as the icon (our own SVG, from `icons.ts`). */
class IconWidget extends WidgetType {
  constructor(readonly name: string) {
    super();
  }
  eq(other: IconWidget) {
    return other.name === this.name;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-lp-icon";
    span.innerHTML = renderIcon(this.name);
    return span;
  }
}

const imageLine = Decoration.line({ class: "cm-lp-imgline" });
/** Line decorations are per class string, and there are a handful of them, so
 *  cache rather than allocate one per line per rebuild. */
const lineDecos = new Map<string, Decoration>();
function lineDeco(cls: string): Decoration {
  let d = lineDecos.get(cls);
  if (!d) {
    d = Decoration.line({ class: cls });
    lineDecos.set(cls, d);
  }
  return d;
}

/** Plain text standing in for its markup: a citation shown as the reference,
 *  an entity as its character. A click puts the caret after it, which for a
 *  citation brings up its tooltip (`linkTooltip`); left to CodeMirror, a click
 *  on a widget places no caret at all. */
class TextWidget extends WidgetType {
  constructor(
    readonly value: string,
    readonly cls: string,
    readonly length: number,
  ) {
    super();
  }
  eq(other: TextWidget) {
    return other.value === this.value && other.cls === this.cls && other.length === this.length;
  }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    if (this.cls) span.className = this.cls;
    span.textContent = this.value;
    span.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: widgetPos(view, span, 0) + this.length }, annotations: placed.of(true) });
      view.focus();
    });
    return span;
  }
  ignoreEvent(e: Event) {
    return e.type === "mousedown";
  }
}

const marks = new Map<string, Decoration>();
function markDeco(cls: string): Decoration {
  let d = marks.get(cls);
  if (!d) {
    d = Decoration.mark({ class: cls });
    marks.set(cls, d);
  }
  return d;
}

function decorationFor(r: HideRange, source: string, resolveSrc: (src: string) => string): Decoration {
  const s = r.show;
  if (!s) return Decoration.replace({ widget: new HiddenMarkWidget(source) });
  if ("bullet" in s) return Decoration.replace({ widget: new BulletWidget(source) });
  if ("number" in s) return Decoration.replace({ widget: new NumberWidget(source, s.number) });
  if ("line" in s) return lineDeco(s.line);
  if ("task" in s) return s.task ? taskDone : taskOpen;
  if ("mark" in s) return markDeco(s.mark);
  if ("note" in s) return note;
  if ("icon" in s) return Decoration.replace({ widget: new IconWidget(s.icon) });
  if ("text" in s) return Decoration.replace({ widget: new TextWidget(s.text.value, s.text.cls, r.to - r.from) });
  return Decoration.replace({ widget: new ImageWidget(resolveSrc(s.image.src), s.image.alt, r.from, r.to - r.from) });
}

/** Only what actually hides text is atomic: the caret must step over a hidden
 *  `##`, but a styled line or a marked span is ordinary text to move through. */
function isHiding(r: HideRange): boolean {
  return !r.show || !("line" in r.show || "mark" in r.show);
}

/** The document's CriticMarkup spans, scanned once per document version. */
const criticCache = new WeakMap<Text, CriticSpan[]>();
function docCritic(doc: Text): CriticSpan[] {
  let spans = criticCache.get(doc);
  if (!spans) {
    spans = criticSpans(doc.toString());
    criticCache.set(doc, spans);
  }
  return spans;
}

const notesFacet = Facet.define<boolean, boolean>({ combine: (v) => v[0] ?? true });

/** The document's footnotes as the reading view in force numbers them,
 *  scanned once per document version and view. */
const footnoteCache = new WeakMap<Text, Partial<Record<CriticView, Notes>>>();
function docFootnotes(state: EditorState): Notes {
  const view = state.facet(readingViewFacet);
  let byView = footnoteCache.get(state.doc);
  if (!byView) footnoteCache.set(state.doc, (byView = {}));
  return (byView[view] ??= liveNotes(state.doc.toString(), view));
}

function stateCtx(state: EditorState): Ctx {
  return {
    read: (a, b) => state.doc.sliceString(a, b),
    lineAt: (pos) => {
      const l = state.doc.lineAt(pos);
      return { from: l.from, to: l.to };
    },
    critic: docCritic(state.doc),
    notes: state.facet(notesFacet),
    bib: bibOf(state),
    shown: shownSource(state),
    footnotes: docFootnotes(state),
    reading: state.facet(readingViewFacet),
  };
}

/**
 * Whether an edit put the caret where it is (Steve, 1 December 2026). Live view
 * hides markdown wherever the caret is, but an edit can leave the caret inside
 * hidden syntax on purpose: a snippet's field (`/panel`'s colour, `/span`'s
 * class, an image's address), the toolbar's Insert, a picker's choice. Typing
 * there landed outside the construct, so the construct the caret is inside
 * shows as written until it leaves. On after any edit; kept while a snippet is
 * moving between its fields; off after the caret is moved by the keys or the
 * mouse, or placed by a jump (the outline, a comment card, a drawn block's click),
 * so reading and moving about never reveal anything.
 */
const caretPlaced = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    if (tr.docChanged) return true;
    if (!tr.selection) return value;
    if (tr.isUserEvent("select")) return false;
    return value && (hasNextSnippetField(tr.state) || hasPrevSnippetField(tr.state));
  },
});

/** The caret an edit left (`caretPlaced`), or null. A hidden mark or block that
 *  holds it strictly inside shows as written; ordinary moves cannot put the
 *  caret there, since those are atoms. */
export function editCaret(state: EditorState): number | null {
  return state.field(caretPlaced, false) ? state.selection.main.head : null;
}

/** Edit here on a component (`showHere`), or null to draw it again. */
const showSourceEffect = StateEffect.define<Shown | null>();

/**
 * The component a person chose to edit here (Steve, 1 December 2026): its
 * markdown shows as written, in place, while the caret stays inside it, and
 * is drawn again once the caret leaves. Maps through edits, so typing at its
 * end keeps it shown.
 */
const sourceShown = StateField.define<Shown | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(showSourceEffect)) return e.value;
    if (!value) return null;
    const next = tr.docChanged ? { from: tr.changes.mapPos(value.from, -1), to: tr.changes.mapPos(value.to, 1) } : value;
    const head = tr.state.selection.main.head;
    return head >= next.from && head <= next.to ? next : null;
  },
});

/** What Live view shows as written: a component chosen for Edit here, else
 *  the caret an edit left (`editCaret`), else null. */
export function shownSource(state: EditorState): Shown | null {
  const here = state.field(sourceShown, false);
  if (here) return here;
  const caret = editCaret(state);
  return caret == null ? null : { from: caret, to: caret };
}

/** Whether [from, to] lies inside a component chosen for Edit here. */
function withinEditHere(state: EditorState, from: number, to: number): boolean {
  const here = state.field(sourceShown, false);
  return !!here && from >= here.from && to <= here.to;
}

const sameShown = (a: Shown | null, b: Shown | null) => a === b || (!!a && !!b && a.from === b.from && a.to === b.to);

/** Show [from, to] as written, in place, with the caret at `at`, or a selection
 *  from `at` to `head` (Edit here). */
export function showHere(view: EditorView, range: Shown, at: number, head = at): void {
  const clamp = (p: number) => Math.min(Math.max(p, range.from), range.to);
  view.dispatch({
    effects: showSourceEffect.of(range),
    selection: { anchor: clamp(at), head: clamp(head) },
    annotations: placed.of(true),
    scrollIntoView: true,
  });
  view.focus();
}

/**
 * The menu a click on a drawn component offers (Steve, 1 December 2026): Edit
 * here, which shows its markdown in place (`showHere`), or Edit in Split View
 * (`openAt`). At the pointer, as a context menu is; a click elsewhere, a key,
 * a scroll or an edit closes it. Where the text cannot be edited (Final or
 * Original) the click does nothing: a click never opens Split by itself
 * (Steve, 2 December 2026). A click on a link in the component offers no menu.
 */
const editMenus = new WeakMap<EditorView, () => void>();

function closeEditMenu(view: EditorView) {
  editMenus.get(view)?.();
}

function offerEdit(view: EditorView, e: MouseEvent, range: Shown, at: number): void {
  closeEditMenu(view);
  if (!view.state.facet(EditorView.editable)) return;
  // A press on a link follows the link (openExternalLink), with no menu over it.
  if (e.target instanceof Element && e.target.closest("a[href]")) return;
  const menu = document.createElement("div");
  menu.className = "cm-sel-toolbar cm-lp-editmenu";
  menu.setAttribute("role", "menu");
  const close = () => {
    menu.remove();
    document.removeEventListener("mousedown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
    view.scrollDOM.removeEventListener("scroll", close);
    if (editMenus.get(view) === close) editMenus.delete(view);
  };
  const onDown = (ev: MouseEvent) => {
    if (!menu.contains(ev.target as Node)) close();
  };
  const onKey = () => close();
  const item = (label: string, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cm-sel-btn";
    b.setAttribute("role", "menuitem");
    b.textContent = label;
    b.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      close();
      run();
    });
    menu.appendChild(b);
  };
  item("Edit here", () => showHere(view, range, at));
  item("Edit in Split View", () => openAt(view, at));
  const box = view.dom.getBoundingClientRect();
  menu.style.left = `${Math.max(0, Math.min(e.clientX - box.left, box.width - 220))}px`;
  menu.style.top = `${e.clientY - box.top + 6}px`;
  view.dom.appendChild(menu);
  document.addEventListener("mousedown", onDown, true);
  document.addEventListener("keydown", onKey, true);
  view.scrollDOM.addEventListener("scroll", close, { passive: true });
  editMenus.set(view, close);
}

/** An edit, or the caret moving, closes the menu. */
const editMenuCloser = EditorView.updateListener.of((u) => {
  if (u.docChanged || u.selectionSet) closeEditMenu(u.view);
});

interface Built {
  /** Everything painted. */
  decorations: DecorationSet;
  /** Only the ranges that hide text, which is what the caret must skip. */
  atomic: DecorationSet;
  /** The ranges hidden with nothing in their place, and every line prefix (a
   *  bullet included), which a caret crosses in one key press rather than
   *  stalling at their far edge. */
  hiddenRanges: { from: number; to: number }[];
}

function build(view: EditorView, resolveSrc: (src: string) => string): Built {
  const state = view.state;
  const ctx = stateCtx(state);
  const tree = syntaxTree(state);
  const builder = new RangeSetBuilder<Decoration>();
  const atomics = new RangeSetBuilder<Decoration>();
  const hiddenRanges: { from: number; to: number }[] = [];
  // Whole lines, so a mark starting just above the viewport is still matched.
  // The visible ranges stop at each drawn block, so two of them can widen to the
  // same line (either side of a block on one line, an inline SVG): merged
  // first, or that line's marks would be added twice and out of order.
  const spans: { from: number; to: number }[] = [];
  for (const { from, to } of view.visibleRanges) {
    const start = state.doc.lineAt(from).from;
    const end = state.doc.lineAt(to).to;
    const last = spans[spans.length - 1];
    if (last && start <= last.to) last.to = Math.max(last.to, end);
    else spans.push({ from: start, to: end });
  }
  for (const { from: start, to: end } of spans) {
    for (const r of collect(tree, ctx, start, end)) {
      // Total by rule: a decoration plugin that throws is dropped by CodeMirror
      // without a word, and every mark in the document comes back with it. A
      // range the builders refuse is skipped, never thrown.
      try {
        const deco = decorationFor(r, state.doc.sliceString(r.from, r.to), resolveSrc);
        // A line holding nothing but a picture drops the text leading, which
        // would otherwise leave a line's worth of blank space above and below it.
        if (r.show && "image" in r.show) {
          const line = state.doc.lineAt(r.from);
          if (line.text.trim() === state.doc.sliceString(r.from, r.to).trim()) {
            builder.add(line.from, line.from, imageLine);
          }
        }
        builder.add(r.from, r.to, deco);
        if (isHiding(r)) atomics.add(r.from, r.to, deco);
      } catch {
        continue;
      }
      if (!r.show || r.prefix) hiddenRanges.push({ from: r.from, to: r.to });
    }
  }
  return { decorations: builder.finish(), atomic: atomics.finish(), hiddenRanges };
}

/**
 * The inline layer. It rebuilds on a new syntax tree as well as on document and
 * viewport changes, and that one is not optional. The markdown parser does not
 * parse the document when the state is made: it parses the first 3,000
 * characters and hands the rest to a background worker, which catches up over
 * idle callbacks and announces each chunk as a transaction that changes neither
 * the document nor the selection nor the viewport. Rebuilding only on those
 * froze the decorations at whatever the tree covered at mount, so on any real
 * document the marks were hidden down to about the first screen and every `##`
 * and `**` below it stayed visible until a keystroke happened to trigger a
 * rebuild. `atomicRanges` keeps the caret out of the hidden text.
 */
const livePlugin = (resolveSrc: (src: string) => string) =>
  ViewPlugin.fromClass(
    class {
      built: Built;
      tree: Tree;
      constructor(view: EditorView) {
        this.built = build(view, resolveSrc);
        this.tree = syntaxTree(view.state);
      }
      update(u: ViewUpdate) {
        const tree = syntaxTree(u.state);
        if (
          u.docChanged ||
          u.viewportChanged ||
          tree !== this.tree ||
          bibOf(u.state) !== bibOf(u.startState) ||
          // Final and Original number the footnotes of the text they show.
          u.state.facet(readingViewFacet) !== u.startState.facet(readingViewFacet) ||
          !sameShown(shownSource(u.state), shownSource(u.startState))
        ) {
          this.built = build(u.view, resolveSrc);
          this.tree = tree;
        }
      }
    },
    {
      decorations: (v) => v.built.decorations,
      provide: (plugin) =>
        EditorView.atomicRanges.of((view) => view.plugin(plugin)?.built.atomic ?? Decoration.none),
    },
  );

/**
 * Inline typography, which only Live view turns on: with the `**` hidden,
 * something has to carry the emphasis. The source View has no syntax
 * highlighting at all and keeps it that way, which is why this rides in the same
 * compartment rather than in the editor's base extensions. Heading sizes stay in
 * CSS, on the `.cm-h1`-`.cm-h6` line classes `markdownLineStyle` already emits.
 */
const liveHighlight = HighlightStyle.define([
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.monospace, fontFamily: "var(--font-mono)", fontSize: "0.9em" },
  // A class, not a colour, so an address drawn as a link takes the link colour (app.css).
  { tag: tags.url, class: "cm-lp-url" },
]);

/**
 * A block widget's root, holding the drawn element. CodeMirror measures a block
 * widget by its border box, so a vertical margin on the root (a table's, a
 * slide's, a card's) would leave its height map short and put every click below
 * the block too low. The root takes no margin, and `flow-root` keeps the drawn
 * element's margins inside the box it measures.
 */
function blockRoot(drawn: HTMLElement): HTMLElement {
  const root = document.createElement("div");
  root.className = "cm-lp-blockroot";
  root.appendChild(drawn);
  return root;
}

/**
 * A drawn block: a table, a diagram, a code block or a rule. A click opens
 * Split at the block (a table: at the cell clicked).
 */
class BlockWidget extends WidgetType {
  /** The source with its images resolved (a table cell can hold one). */
  readonly drawn: string;
  constructor(
    readonly source: string,
    readonly kind: "table" | "mermaid" | "code" | "rule",
    readonly from: number,
    readonly bib: BibLibrary | null,
    readonly resolve: (src: string) => string,
    /** The document's footnote numbers, for a table's cells. */
    readonly notes: ReadonlyMap<string, number> | null,
  ) {
    super();
    this.drawn = kind === "table" ? rewriteImagesWith(source, resolve) : source;
    this.noteKey = kind === "table" && notes ? noteKey(source, notes) : "";
  }
  /** The footnote numbers the table shows (`noteKey`). */
  readonly noteKey: string;
  eq(other: BlockWidget) {
    return (
      other.source === this.source &&
      other.drawn === this.drawn &&
      other.kind === this.kind &&
      other.bib === this.bib &&
      other.noteKey === this.noteKey
    );
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = `cm-lp-block cm-lp-${this.kind}`;
    if (this.kind === "table") {
      // The house render, so a cell's spans, icons and suggestions show as they do in Preview.
      wrap.classList.add("preview");
      wrap.innerHTML = sizeTables(slideLiveHtml(this.source, this.bib, this.resolve, this.notes));
    } else if (this.kind === "mermaid" || this.kind === "code") {
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      if (this.kind === "mermaid") code.className = "language-mermaid";
      code.textContent = fenceBody(this.source);
      pre.appendChild(code);
      wrap.appendChild(pre);
      if (this.kind === "mermaid") void runMermaid(wrap);
    }
    const root = blockRoot(wrap);
    root.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const start = widgetPos(view, root, this.from);
      const at = this.kind === "table" ? tableClickPos(view, start, e.target) : start;
      offerEdit(view, e, { from: start, to: start + this.source.length }, at);
    });
    return root;
  }
  get estimatedHeight() {
    if (this.kind === "rule") return 24;
    return this.kind === "mermaid" ? 220 : 40 + 24 * this.source.split("\n").length;
  }
  // The widget handles its own mousedown. Letting CodeMirror run its mouse
  // selection too placed the cursor from coordinates measured against the layout
  // the click had just replaced, which usually meant the top of the document.
  ignoreEvent(e: Event) {
    return e.type === "mousedown";
  }
}

/** A document's reference list, after its last line: the works it cites, as
 *  the Preview pane and the PDF list them. */
class ReferencesWidget extends WidgetType {
  constructor(readonly html: string) {
    super();
  }
  eq(other: ReferencesWidget) {
    return other.html === this.html;
  }
  toDOM() {
    const list = document.createElement("div");
    list.className = "cm-lp-refs preview";
    list.innerHTML = this.html;
    return blockRoot(list);
  }
  get estimatedHeight() {
    return 60 + 30 * (this.html.match(/class="reference"/g)?.length ?? 0);
  }
}

/** The reference list for `text`, or "" when it cites nothing the bib holds. */
function referencesHtml(text: string, bib: BibLibrary | null): string {
  return bib ? formatReferenceList(convertCitations(text, bib).usedKeys, bib) : "";
}

/** Lines that draw nothing: frontmatter, a `<style>` block, an HTML comment,
 *  the `---` between two slides. */
class HiddenWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const div = document.createElement("div");
    div.className = "cm-lp-hidden";
    return div;
  }
  get estimatedHeight() {
    return 0;
  }
}
const hiddenBlock = Decoration.replace({ widget: new HiddenWidget(), block: true });

/** What every card of a deck shares: whether the deck keeps a foot band (it
 *  has a footer or slide numbers) and the footer's words. */
interface DeckFrame {
  foot: boolean;
  footer: string;
}

function deckFrame(text: string): DeckFrame {
  const fm = stripFrontmatter(text).frontmatter;
  const footer = extractFooter(fm);
  return { foot: !!footer || extractSlideNumber(fm) !== "false", footer };
}

/** The scale the last deck card was drawn at, so a new card starts near its
 *  real size rather than jumping to it once its width is known. */
let lastStageZoom = 0.6;
const stageObservers = new WeakMap<HTMLElement, ResizeObserver>();

/**
 * A whole slide, or a part of a document (a fenced div, a raw HTML or SVG
 * block), rendered in the house grammar as global CSS, with no reveal iframe:
 * via `slideLiveHtml`, the variant of that render carrying `data-pos` anchors
 * (for `slideClickPos` below), CriticMarkup rendered rather than left as
 * literal braces, and images through the document's asset proxy.
 *
 * A part is a `.preview` box in the page. A slide is drawn as the deck draws
 * it: a section on a `.reveal` stage of the deck's own size (`DECK_SIZE`),
 * with the heading's classes and background (`slideSection`) and the deck's
 * foot band and footer, so deck-base.css and the deck's theme style it with
 * the rules they give the deck; the stage is then zoomed to the card's width.
 * Fragments all show, and the slide number is the deck's alone. A click opens
 * Split at the block clicked.
 */
class SlideWidget extends WidgetType {
  /** The source with its images resolved: what the drawing depends on. */
  readonly drawn: string;
  readonly section: ReturnType<typeof slideSection> | null;
  constructor(
    readonly source: string,
    readonly from: number,
    readonly bib: BibLibrary | null,
    readonly resolve: (src: string) => string,
    readonly frame: DeckFrame | null,
    /** The document's footnote numbers, for a part of a document; a slide
     *  draws none. */
    readonly notes: ReadonlyMap<string, number> | null,
  ) {
    super();
    this.drawn = rewriteImagesWith(source, resolve);
    this.section = frame ? slideSection(source, resolve) : null;
    this.noteKey = notes ? noteKey(source, notes) : "";
  }
  /** The footnote numbers the part shows (`noteKey`). */
  readonly noteKey: string;
  eq(other: SlideWidget) {
    return (
      other.source === this.source &&
      other.drawn === this.drawn &&
      other.bib === this.bib &&
      other.noteKey === this.noteKey &&
      JSON.stringify(other.section) === JSON.stringify(this.section) &&
      other.frame?.foot === this.frame?.foot &&
      other.frame?.footer === this.frame?.footer
    );
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    const html = slideLiveHtml(this.source, this.bib, this.resolve, this.notes);
    if (this.frame && this.section) this.drawStage(view, wrap, html, this.frame, this.section);
    else {
      wrap.className = "cm-lp-part preview font-serif";
      wrap.innerHTML = sizeTables(html); // a document's tables size themselves
    }
    void runMermaid(wrap);
    const root = blockRoot(wrap);
    root.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const from = widgetPos(view, root, this.from);
      offerEdit(view, e, { from, to: from + this.source.length }, slideClickPos(wrap, e.clientY, from, this.source.length));
    });
    return root;
  }
  private drawStage(
    view: EditorView,
    wrap: HTMLElement,
    html: string,
    frame: DeckFrame,
    s: NonNullable<SlideWidget["section"]>,
  ) {
    wrap.className = s.hidden ? "cm-lp-slide cm-lp-slide-hidden" : "cm-lp-slide";
    const stage = document.createElement("div");
    stage.className = frame.foot ? "reveal has-deck-foot" : "reveal";
    stage.style.setProperty("--stage-w", `${DECK_SIZE.width}px`);
    stage.style.setProperty("--stage-h", `${DECK_SIZE.height}px`);
    stage.style.zoom = String(lastStageZoom);
    const slides = document.createElement("div");
    slides.className = "slides";
    const section = document.createElement("section");
    // `.hidden-slide` and `.hidden` would take the card away; it is dimmed instead.
    section.className = ["present", ...s.classes.filter((c) => c !== "hidden" && c !== "hidden-slide")].join(" ");
    for (const [key, value] of s.background) {
      section.style.setProperty(key, key === "background-image" ? `url("${value.replace(/"/g, "%22")}")` : value);
    }
    if (s.background.some(([k]) => k === "background-image")) {
      // reveal's defaults for a background image
      if (!section.style.backgroundSize) section.style.backgroundSize = "cover";
      if (!section.style.backgroundPosition) section.style.backgroundPosition = "center";
      section.style.backgroundRepeat = "no-repeat";
    }
    section.innerHTML = html;
    slides.appendChild(section);
    stage.appendChild(slides);
    if (frame.footer) {
      const foot = document.createElement("div");
      foot.className = "deck-footer";
      foot.textContent = frame.footer;
      stage.appendChild(foot);
    }
    wrap.appendChild(stage);
    if (typeof ResizeObserver === "undefined") return; // jsdom
    const ro = new ResizeObserver(() => {
      if (!wrap.clientWidth) return;
      const zoom = wrap.clientWidth / DECK_SIZE.width;
      if (stage.style.zoom === String(zoom)) return;
      lastStageZoom = zoom;
      stage.style.zoom = String(zoom);
      view.requestMeasure();
    });
    ro.observe(wrap);
    stageObservers.set(wrap, ro);
  }
  destroy(dom: HTMLElement) {
    const wrap = dom.firstElementChild as HTMLElement | null;
    if (wrap) stageObservers.get(wrap)?.disconnect();
  }
  get estimatedHeight() {
    // A rough guess only: CodeMirror re-measures the real height once the
    // widget is in the DOM. A slide is its stage's height at the last scale;
    // a part scales with its source, so a short one and a dense one are not
    // equally (mis)guessed before that first measurement lands.
    if (this.frame) return DECK_SIZE.height * lastStageZoom + 24;
    return 40 + 22 * this.source.split("\n").length;
  }
  ignoreEvent(e: Event) {
    return e.type === "mousedown";
  }
}

/**
 * Source position for a click on a rendered slide or part: the `data-pos`
 * anchor (`insertPosAnchors`, the same marker the split-view scroll sync reads)
 * whose block sits at or just above the click's y, the same pixel-to-block
 * mapping `docs.$id.tsx` already uses for scroll sync, rather than the DOM
 * position of the click's own target. A click on a paragraph's own text and a
 * click on the blank padding around it are the same "click on this block"
 * gesture to a reader, but only the first has a text node under the pointer, so
 * matching against `e.target` (tried first, and reverted) resolved the second
 * to whatever ancestor container caught the event instead, typically the whole
 * slide. `posAtDOM` on the widget's root has the same failure for every click:
 * it resolves to the widget's own position (the slide's first line) regardless
 * of where inside it was clicked.
 */
function slideClickPos(wrap: HTMLElement, clientY: number, from: number, sourceLen: number): number {
  const anchors = wrap.querySelectorAll<HTMLElement>("br[data-pos]");
  for (let i = anchors.length - 1; i >= 0; i--) {
    const top = anchoredBlock(anchors[i], wrap)?.getBoundingClientRect().top;
    if (top === undefined || top > clientY) continue;
    const pos = Number(anchors[i].getAttribute("data-pos"));
    if (Number.isFinite(pos)) return from + Math.min(Math.max(pos, 0), sourceLen);
  }
  return from;
}

/** Source position of the table cell a click landed in: the row's line (the
 *  delimiter row is not rendered, so body rows sit one line further down), then
 *  the text after the cell's opening pipe. Falls back to the table's start. */
function tableClickPos(view: EditorView, start: number, target: EventTarget | null): number {
  const cell = target instanceof Element ? target.closest("td, th") : null;
  const row = cell?.closest("tr");
  const table = row?.closest("table");
  if (!cell || !row || !table) return start;
  const rowIndex = Array.from(table.querySelectorAll("tr")).indexOf(row);
  const colIndex = Array.from(row.children).indexOf(cell);
  const doc = view.state.doc;
  const lineNo = doc.lineAt(start).number + (rowIndex === 0 ? 0 : rowIndex + 1);
  if (rowIndex < 0 || lineNo > doc.lines) return start;
  const line = doc.line(lineNo);
  let col = 0;
  let i = line.text.startsWith("|") ? 1 : line.text.search(/\S|$/);
  while (col < colIndex) {
    const next = line.text.indexOf("|", i);
    if (next < 0) break;
    i = next + 1;
    col++;
  }
  while (line.text[i] === " ") i++;
  return line.from + Math.min(i, line.length);
}

interface BlockState {
  deck: boolean;
  ranges: { from: number; to: number }[];
  /** The boxes edited in place, for the caret's tooltip (`boxAt`). */
  boxes: LiveBox[];
  decorations: DecorationSet;
  /** The same ranges as atoms, so a selection takes a block whole or not at all. */
  atomic: DecorationSet;
}

function buildBlocks(state: EditorState): BlockState {
  try {
    const text = state.doc.toString();
    const { deck, blocks, boxes } = liveBlocks(text, syntaxTree(state), shownSource(state));
    const bib = bibOf(state);
    const resolve = state.facet(resolveSrcFacet);
    const frame = deck ? deckFrame(text) : null;
    // A document's drawn parts and tables show its footnote numbers.
    const footnotes = docFootnotes(state);
    const notes = footnotes.count ? noteNumbers(footnotes) : null;
    const all: Range<Decoration>[] = [];
    const atoms = new RangeSetBuilder<Decoration>();
    for (const b of blocks) {
      const widget =
        b.kind === "hide"
          ? null
          : b.kind === "slide" || b.kind === "part"
            ? new SlideWidget(b.source, b.from, bib, resolve, b.kind === "slide" ? frame : null, notes)
            : new BlockWidget(b.source, b.kind, b.from, bib, resolve, notes);
      const deco = widget ? Decoration.replace({ widget, block: true }) : hiddenBlock;
      all.push(deco.range(b.from, b.to));
      atoms.add(b.from, b.to, deco);
    }
    // A box edited in place: each of its lines carries the box (`liveBox`).
    for (const box of boxes) {
      for (const l of box.lines) all.push(Decoration.line({ class: l.cls, attributes: { style: box.style } }).range(l.from));
    }
    // A document ends with its references, as its page does (a deck lists them
    // on a slide of their own, which the deck build adds).
    const refs = deck ? "" : referencesHtml(text, bib);
    if (refs) all.push(Decoration.widget({ widget: new ReferencesWidget(refs), block: true, side: 1 }).range(state.doc.length));
    return {
      deck,
      ranges: blocks.map((b) => ({ from: b.from, to: b.to })),
      boxes,
      decorations: Decoration.set(all, true),
      atomic: atoms.finish(),
    };
  } catch {
    // A throwing state field takes the editor with it; source is better than nothing.
    return { deck: false, ranges: [], boxes: [], decorations: Decoration.none, atomic: Decoration.none };
  }
}

/**
 * The block constructs. A decoration that changes the vertical layout cannot
 * come from a ViewPlugin (plugins are computed after the layout they would
 * change), so these live in a state field over the whole document. It rebuilds
 * on a new syntax tree as well as a new document, which is what catches the
 * background parse finishing (see `livePlugin`); and when the bib lands, so a
 * drawn slide's citations show as references. Nothing here reads the
 * selection: a block stays drawn wherever the cursor is, except within what is
 * shown as written (`shownSource`).
 */
const blockField = StateField.define<BlockState>({
  create: (state) => buildBlocks(state),
  update(value, tr) {
    if (
      !tr.docChanged &&
      syntaxTree(tr.startState) === syntaxTree(tr.state) &&
      bibOf(tr.startState) === bibOf(tr.state) &&
      tr.startState.facet(readingViewFacet) === tr.state.facet(readingViewFacet) &&
      sameShown(shownSource(tr.startState), shownSource(tr.state)) &&
      tr.startState.facet(resolveSrcFacet) === tr.state.facet(resolveSrcFacet) &&
      !tr.effects.some((e) => e.is(assetsChanged))
    ) {
      return value;
    }
    return buildBlocks(tr.state);
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(f).atomic),
    // A deck in Live view is all drawn slides, with no prose to type into,
    // except a slide chosen for Edit here.
    EditorState.readOnly.compute([f, sourceShown], (s) => s.field(f).deck && !s.field(sourceShown)),
  ],
});

/** The rules' view of the text around [from, to]: the hidden ranges on those
 *  lines and the line either side, and every drawn block. */
function modelAround(state: EditorState, from: number, to: number): LiveModel {
  const doc = state.doc;
  const a = doc.lineAt(from);
  const b = doc.lineAt(to);
  const start = a.number > 1 ? doc.line(a.number - 1).from : a.from;
  const end = b.number < doc.lines ? doc.line(b.number + 1).to : b.to;
  return {
    text: doc.toString(),
    hides: collect(syntaxTree(state), stateCtx(state), start, end),
    blocks: state.field(blockField).ranges,
  };
}

const modeFacet = Facet.define<() => string, () => string>({ combine: (v) => v[0] ?? (() => "edit") });
const suggesting = (state: EditorState) => state.facet(modeFacet)() === "suggest";

/** Backspace and Delete aimed at what a reader sees (`backspaceAt`). */
function liveDelete(forward: boolean) {
  return (view: EditorView): boolean => {
    const sel = view.state.selection;
    if (sel.ranges.length !== 1 || !sel.main.empty || view.state.readOnly) return false;
    const pos = sel.main.head;
    const m = modelAround(view.state, pos, pos);
    const suggest = suggesting(view.state);
    const edit = forward ? deleteForwardAt(m, pos, suggest) : backspaceAt(m, pos, suggest);
    if (!edit) return true;
    if (!edit.changes.length) {
      view.dispatch({ selection: { anchor: edit.cursor }, scrollIntoView: true, userEvent: "select", annotations: placed.of(true) });
      return true;
    }
    view.dispatch({
      changes: edit.changes,
      selection: { anchor: edit.cursor },
      scrollIntoView: true,
      userEvent: forward ? "delete.forward" : "delete.backward",
    });
    return true;
  };
}

/** Bold and italic with nothing selected act on the word under the caret, as
 *  Google Docs does: already bold, the word's marks go; otherwise the word is
 *  wrapped. The source View's empty `****` would show here until typed into.
 *  A selection falls through to the ordinary wrap. */
function wrapWord(mark: string) {
  return (view: EditorView): boolean => {
    const sel = view.state.selection;
    if (sel.ranges.length !== 1 || !sel.main.empty || view.state.readOnly) return false;
    const kind = mark === "**" ? "StrongEmphasis" : "Emphasis";
    for (let n: SyntaxNode | null = syntaxTree(view.state).resolveInner(sel.main.head, -1); n; n = n.parent) {
      if (n.name === kind && n.firstChild && n.lastChild && n.firstChild.from !== n.lastChild.from) {
        view.dispatch({
          changes: [
            { from: n.firstChild.from, to: n.firstChild.to },
            { from: n.lastChild.from, to: n.lastChild.to },
          ],
          userEvent: "input.wrap",
        });
        return true;
      }
      if (/^(Paragraph|ATXHeading\d|ListItem|Blockquote)$/.test(n.name)) break;
    }
    const word = view.state.wordAt(sel.main.head);
    if (!word) return false;
    view.dispatch({ selection: { anchor: word.from, head: word.to }, annotations: placed.of(true) });
    return wrap(mark, mark)(view);
  };
}

/** Left and Right cross a hidden mark in one press: without this the caret
 *  stops at the mark's far edge, which looks like a key press doing nothing. */
function stepChar(forward: boolean, plugin: ViewPlugin<{ built: Built }>) {
  return (view: EditorView): boolean => {
    const sel = view.state.selection;
    if (sel.ranges.length !== 1 || !sel.main.empty) return false;
    const hiddenRanges = view.plugin(plugin)?.built.hiddenRanges ?? [];
    const allHidden = (a: number, b: number) => {
      for (let p = a; p < b; ) {
        const r = hiddenRanges.find((h) => h.from <= p && h.to > p);
        if (!r) return false;
        p = r.to;
      }
      return true;
    };
    let range = sel.main;
    let next = view.moveByChar(range, forward);
    for (let i = 0; i < 4 && next.head !== range.head && allHidden(Math.min(range.head, next.head), Math.max(range.head, next.head)); i++) {
      range = next;
      next = view.moveByChar(range, forward);
    }
    if (next.head === sel.main.head) return false;
    view.dispatch({ selection: EditorSelection.create([next]), scrollIntoView: true, userEvent: "select" });
    return true;
  };
}

/**
 * The caret and input rules (`live-edit.ts`) as one transaction filter. Low
 * precedence, so it runs before suggest mode's filter, which then wraps the
 * input where these rules have put it.
 */
const liveFilter = Prec.low(
  EditorState.transactionFilter.of((tr) => {
    if (tr.annotation(placed)) return tr;
    const ue = tr.annotation(Transaction.userEvent);
    if (tr.docChanged) {
      if (!ue || !(ue.startsWith("input") || ue.startsWith("delete")) || ue === "input.wrap") return tr;
      // An input method's composition is the browser's own text, rewritten
      // under it at its peril: only a change into a drawn block is refused.
      const composing = ue.startsWith("input.type.compose");
      const changes: { from: number; to: number; insert: string }[] = [];
      tr.changes.iterChanges((fromA, toA, _fb, _tb, ins) => changes.push({ from: fromA, to: toA, insert: ins.toString() }));
      if (changes.length !== 1) return tr;
      const { from, to, insert } = changes[0];
      const state = tr.startState;
      // Inside a component chosen for Edit here the markdown shows as written
      // and is edited as plain text: these rules are for marks that are hidden.
      if (withinEditHere(state, from, to)) return tr;
      const m = modelAround(state, from, to);
      // Suggest mode cannot suggest a level, so there the `#` is ordinary text.
      if (ue === "input.type" && insert === "#" && from === to && !suggesting(state)) {
        const deeper = deepenHeading(m, from);
        if (deeper) {
          return deeper.changes.length
            ? { changes: deeper.changes, selection: { anchor: deeper.cursor }, scrollIntoView: true, userEvent: ue }
            : [];
        }
      }
      // A line break never lands inside a span's hidden marks (`breakOutside`).
      const at = from === to && insert.includes("\n") ? breakOutside(m, syntaxTree(state), from) : from;
      const safe = safeInsert(m, at, at === from ? to : at, insert);
      if (safe === "drop") return [];
      if (composing) return tr;
      if (safe) {
        return { changes: { from: safe.from, to: safe.to, insert: safe.insert }, selection: { anchor: safe.cursor }, scrollIntoView: true, userEvent: ue };
      }
      if (at !== from) {
        return { changes: { from: at, insert }, selection: { anchor: at + insert.length }, scrollIntoView: true, userEvent: ue };
      }
      // Edit mode only: suggest mode turns a deletion into struck text, which
      // keeps every mark anyway.
      if (to > from && !suggesting(state)) {
        const kept = keepMarks(m.text, syntaxTree(state), from, to, insert.length > 0);
        const same = kept.ranges.length === 1 && kept.ranges[0].from === from && kept.ranges[0].to === to;
        if (same) return tr;
        const specs = kept.ranges.map((r) => ({ from: r.from, to: r.to, insert: "" }));
        if (insert) specs.push({ from: kept.insertAt, to: kept.insertAt, insert });
        const removedBefore = kept.ranges.filter((r) => r.to <= kept.insertAt).reduce((n, r) => n + r.to - r.from, 0);
        return {
          changes: specs,
          selection: { anchor: kept.insertAt - removedBefore + insert.length },
          scrollIntoView: true,
          userEvent: ue,
        };
      }
      return tr;
    }
    if (!tr.selection) return tr;
    const state = tr.state;
    const old = tr.startState.selection.main.head;
    let moved = false;
    const ranges = tr.selection.ranges.map((r) => {
      if (!r.empty) return r;
      const m = modelAround(state, r.head, r.head);
      const p = snapCaret(m, r.head, r.head >= old);
      if (p === r.head) return r;
      moved = true;
      return EditorSelection.cursor(p);
    });
    if (!moved) return tr;
    return [tr, { selection: EditorSelection.create(ranges, tr.selection.mainIndex), sequential: true }];
  }),
);

/** A copy is the selection's markdown with each span it cuts into closed again
 *  (`copyText`). */
const liveCopy = EditorView.clipboardOutputFilter.of((text, state) => {
  const ranges = state.selection.ranges.filter((r) => !r.empty);
  if (ranges.length !== 1) return text;
  const r = ranges[0];
  // Markdown shown as written for Edit here is copied as written.
  if (withinEditHere(state, r.from, r.to)) return text;
  try {
    return copyText(state.doc.toString(), syntaxTree(state), r.from, r.to);
  } catch {
    return text;
  }
});

const EDIT_LABEL = {
  link: "Edit link",
  wiki: "Edit link",
  cite: "Edit citation",
  style: "Edit style",
  note: "Edit footnote",
} as const;

/**
 * The box edited in place (`liveBox`) that holds the caret, as a style: its
 * opening fence shown as written for Edit, with its classes selected. Its fence
 * line is hidden, so the tooltip sits at the box's first line (`anchor`).
 */
export function boxAt(boxes: readonly LiveBox[], text: string, pos: number): (Hidden & { anchor: number }) | null {
  const box = boxes.find((b) => pos >= b.inner.from && pos <= b.inner.to);
  if (!box) return null;
  return {
    from: box.fences[0].from,
    to: box.fences[0].to,
    kind: "style",
    address: text.slice(box.classes.from, box.classes.to),
    addressFrom: box.classes.from,
    anchor: box.inner.from,
  };
}

/**
 * What Live view hides under the caret (`hiddenAt`: a link, a wikilink, a
 * citation, a style, a footnote; else the box the caret is in, `boxAt`) shows
 * its address above it: a link's URL, to follow in a new tab, a wikilink's
 * target (a link to its Garden page when it carries a ((id)), `wikiLinkHref`),
 * a citation's keys, a style's classes, and at a footnote's number the note's
 * words. Edit shows the construct as written in place with that address
 * selected (`showHere`). Live view never shows these in the text otherwise, so
 * this is where they are read and changed without opening Split.
 */
function linkTooltip(state: EditorState): Tooltip | null {
  const sel = state.selection.main;
  if (!sel.empty || state.selection.ranges.length !== 1) return null;
  const text = state.doc.toString();
  const link: (Hidden & { anchor?: number }) | null =
    hiddenAt(text, syntaxTree(state), sel.head, bibOf(state), docFootnotes(state)) ??
    boxAt(state.field(blockField).boxes, text, sel.head);
  if (!link) return null;
  return {
    pos: link.anchor ?? link.from,
    above: true,
    create: (view) => {
      const dom = document.createElement("div");
      dom.className = "cm-lp-linktip";
      const a = document.createElement(link.href ? "a" : "span");
      if (a instanceof HTMLAnchorElement && link.href) {
        a.href = link.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
      a.textContent = link.label ?? link.address;
      a.title = link.href ?? link.label ?? link.address;
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = EDIT_LABEL[link.kind];
      edit.addEventListener("mousedown", (e) => {
        e.preventDefault();
        showHere(view, { from: link.from, to: link.to }, link.addressFrom, link.addressFrom + link.address.length);
      });
      dom.appendChild(a);
      dom.appendChild(edit);
      return { dom };
    },
  };
}

const linkTipField = StateField.define<Tooltip | null>({
  create: (state) => linkTooltip(state),
  update: (value, tr) => (tr.docChanged || tr.selection ? linkTooltip(tr.state) : value),
  provide: (f) => showTooltip.from(f),
});

/**
 * The Live view extension.
 *  - `resolveSrc` turns an image's markdown src into a loadable URL (the
 *    document's asset proxy); it must not throw.
 *  - `openSource` opens Split with the editor's cursor at a position: the
 *    Edit in Split View of the menu a click on a drawn block or a picture
 *    offers.
 *  - `inlineComments` keeps a comment's words in the text (the local editor,
 *    where the text is the comment's only copy) rather than showing a marker.
 *  - `getMode` is the live edit/suggest mode, read at key-press time.
 * Citations show as references from the editor's `bibField` (cm-citations.ts),
 * which the editor must include outside this extension's compartment, so
 * switching views does not drop the library.
 */
export const livePreview = (
  opts: {
    resolveSrc?: (src: string) => string;
    openSource?: (pos: number) => void;
    inlineComments?: boolean;
    getMode?: () => string;
  } = {},
) => {
  const plugin = livePlugin(opts.resolveSrc ?? ((s) => s));
  return [
    caretPlaced,
    sourceShown,
    plugin,
    resolveSrcFacet.of(opts.resolveSrc ?? ((s) => s)),
    blockField,
    editMenuCloser,
    notesFacet.of(!opts.inlineComments),
    ...(opts.openSource ? [openSourceFacet.of(opts.openSource)] : []),
    ...(opts.getMode ? [modeFacet.of(opts.getMode)] : []),
    Prec.high(
      keymap.of([
        { key: "Backspace", run: liveDelete(false) },
        { key: "Delete", run: liveDelete(true) },
        { key: "ArrowLeft", run: stepChar(false, plugin) },
        { key: "ArrowRight", run: stepChar(true, plugin) },
        { key: "Mod-b", run: wrapWord("**") },
        { key: "Mod-i", run: wrapWord("*") },
      ]),
    ),
    liveFilter,
    liveCopy,
    linkTipField,
    syntaxHighlighting(liveHighlight),
  ];
};
