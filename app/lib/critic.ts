/**
 * CriticMarkup grammar: the one parser for the five span types, shared by the
 * editor decorations (`cm-criticmarkup`), the comment scanner, the document
 * preview and the deck build. Pure (no CodeMirror import), so the worker can
 * use it too.
 */

export type CriticType = "addition" | "deletion" | "substitution" | "highlight" | "comment";

export interface CriticSpan {
  type: CriticType;
  /** Start of the opening delimiter. */
  from: number;
  /** End of the closing delimiter. */
  to: number;
  /** Start of the inner content (after the opening delimiter). */
  contentFrom: number;
  /** End of the inner content (before the closing delimiter). For a
   *  substitution this is the end of the replacement (new) text. */
  contentTo: number;
  /** Substitution only: the `~>` separator boundaries. */
  sep?: { from: number; to: number };
}

// One combined matcher, scanned in document order. Non-greedy bodies so
// adjacent spans do not swallow each other.
const SPAN_RE =
  /\{\+\+([\s\S]*?)\+\+\}|\{--([\s\S]*?)--\}|\{~~([\s\S]*?)~>([\s\S]*?)~~\}|\{==([\s\S]*?)==\}|\{>>([\s\S]*?)<<\}/g;

/** The same matcher, anchored: a span that starts exactly at `lastIndex`. */
const SPAN_AT_RE = new RegExp(SPAN_RE.source, "y");

const OPENERS = ["{++", "{--", "{~~", "{==", "{>>"];
const CLOSERS = ["++}", "--}", "~~}", "==}", "<<}"];

/** Whether `text` has a CriticMarkup opener at `i`. Such a `{` never opens a
 *  Pandoc attribute, whether or not its span is closed yet. */
export function isCriticOpenerAt(text: string, i: number): boolean {
  return OPENERS.includes(text.slice(i, i + 3));
}

/** The length of the CriticMarkup closer, or substitution separator `~>`, at
 *  `i` in `text`, or 0 where there is neither. */
export function criticCloserLength(text: string, i: number): number {
  if (CLOSERS.includes(text.slice(i, i + 3))) return 3;
  return text.startsWith("~>", i) ? 2 : 0;
}

/** The CriticMarkup that opens a line at `i`, which hides the line's block
 *  syntax from a markdown parser (`{++# Heading`, `++}# Heading`): a run of
 *  openers, closers, `~>` and whole comments, as the ranges they cover. A
 *  comment goes whole, since its words are no part of the line's text. */
export function criticLead(text: string, i: number): { from: number; to: number; comment: boolean }[] {
  const out: { from: number; to: number; comment: boolean }[] = [];
  for (let j = i; ; ) {
    const comment = text.startsWith("{>>", j) ? criticSpanAt(text, j) : null;
    const len = comment ? comment.to - j : isCriticOpenerAt(text, j) ? 3 : criticCloserLength(text, j);
    if (!len) return out;
    out.push({ from: j, to: j + len, comment: !!comment });
    j += len;
  }
}

/** Where the line starting at `i` has its own markdown: past the CriticMarkup
 *  that opens it (`criticLead`). Every check that reads a line for a heading,
 *  list item or fence reads from here, so `{++# Heading` and `++}# Heading` are
 *  headings to it, as they are to the editor's parse (`cm-markdown.ts`). */
export function markdownStart(text: string, i = 0): number {
  const lead = criticLead(text, i);
  return lead.length ? lead[lead.length - 1].to : i;
}

/** The span a match of `SPAN_RE` stands for, offset by `base`. */
function spanOf(m: RegExpExecArray, base: number): CriticSpan {
  const from = base + m.index;
  const to = from + m[0].length;
  const contentFrom = from + 3;
  if (m[1] !== undefined) return { type: "addition", from, to, contentFrom, contentTo: to - 3 };
  if (m[2] !== undefined) return { type: "deletion", from, to, contentFrom, contentTo: to - 3 };
  if (m[3] !== undefined) {
    // substitution: {~~ old ~> new ~~}
    const sepFrom = contentFrom + m[3].length;
    return { type: "substitution", from, to, contentFrom, contentTo: to - 3, sep: { from: sepFrom, to: sepFrom + 2 } };
  }
  if (m[5] !== undefined) return { type: "highlight", from, to, contentFrom, contentTo: to - 3 };
  return { type: "comment", from, to, contentFrom, contentTo: to - 3 };
}

/** All CriticMarkup spans in `text`, in document order, offset by `base`. */
export function criticSpans(text: string, base = 0): CriticSpan[] {
  const spans: CriticSpan[] = [];
  SPAN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SPAN_RE.exec(text))) spans.push(spanOf(m, base));
  return spans;
}

/** The span that opens at `i` in `text` and closes within it, or null; offset
 *  by `base`. The editor's markdown parse reads each paragraph's spans this way
 *  (`cm-markdown.ts`). */
export function criticSpanAt(text: string, i: number, base = 0): CriticSpan | null {
  SPAN_AT_RE.lastIndex = i;
  const m = SPAN_AT_RE.exec(text);
  return m ? spanOf(m, base) : null;
}

/** The span whose inner content contains `pos` (boundaries inclusive), or null. */
export function spanContentAt(spans: CriticSpan[], pos: number): CriticSpan | null {
  for (const s of spans) {
    if (pos >= s.contentFrom && pos <= s.contentTo) return s;
  }
  return null;
}

/** The old (deleted) and new (inserted) halves of a substitution span. */
function subParts(text: string, s: CriticSpan): { old: string; replacement: string } {
  const sep = s.sep!;
  return {
    old: text.slice(s.contentFrom, sep.from),
    replacement: text.slice(sep.to, s.contentTo),
  };
}

/**
 * Rewrite each span, leaving the surrounding text untouched. `render` returns
 * the replacement for a span; the offsets are into `text`. One walk, so the
 * delimiters can never be left behind for markdown to misread (a substitution's
 * `~~` used to reach `marked` and render as strikethrough).
 */
function rewriteSpans(text: string, render: (s: CriticSpan, inner: string) => string): string {
  const spans = criticSpans(text);
  if (!spans.length) return text;
  let out = "";
  let last = 0;
  for (const s of spans) {
    out += text.slice(last, s.from) + render(s, text.slice(s.contentFrom, s.contentTo));
    last = s.to;
  }
  return out + text.slice(last);
}

/** A block's own syntax at the start of a line, which a span's HTML opens
 *  after: a heading's hashes, a list marker, a quote's `>`. */
const BLOCK_MARKER = /^ {0,3}(?:#{1,6}[ \t]+|[-*+][ \t]+|\d{1,9}[.)][ \t]+|>[ \t]?)/;
/** A line that starts a block even straight after a line of a paragraph. */
export const BLOCK_START = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|[-*+][ \t]|>|```|~~~)/;

const lineStartOf = (text: string, p: number) => text.lastIndexOf("\n", p - 1) + 1;
const lineEndOf = (text: string, p: number) => {
  const n = text.indexOf("\n", p);
  return n < 0 ? text.length : n;
};

/** `text[from, to)` as a span of class `cls`, opened after the block syntax of
 *  its line when it starts the line's own markdown. */
function inlineHtml(text: string, from: number, to: number, cls: string, atLineStart: boolean): string {
  const marker = atLineStart ? BLOCK_MARKER.exec(text.slice(from, lineEndOf(text, from)))?.[0].length ?? 0 : 0;
  const k = Math.min(marker, to - from);
  return `${text.slice(from, from + k)}<span class="${cls}">${text.slice(from + k, to)}</span>`;
}

/**
 * The HTML for addition, deletion or highlight `s`, of class `cls`. Within a
 * block it is a span, opened after the block syntax of the line it opens, so
 * `{++# Heading` is a heading holding an addition. Over whole blocks it is a
 * `<div>` instead, with a blank line inside each tag so markdown still reads
 * the blocks between them: a heading, table or list inside a long suggestion
 * renders as itself. A paragraph the span starts or ends partway through, or
 * that runs on from text outside it, keeps a span of its own.
 */
function blockSpanHtml(text: string, s: CriticSpan, cls: string): string {
  const a = s.contentFrom;
  const b = s.contentTo;
  const lineEnd = (p: number) => lineEndOf(text, p);
  const blank = (p: number, q: number) => text.slice(p, q).trim() === "";
  const opensLine = markdownStart(text, lineStartOf(text, s.from)) >= a;
  if (!text.slice(a, b).includes("\n")) return inlineHtml(text, a, b, cls, opensLine);

  // The runs of non-blank lines in the content: its paragraphs and blocks.
  const runs: { from: number; to: number }[] = [];
  for (let p = a, prevBlank = true; ; p = lineEnd(p) + 1) {
    const e = Math.min(lineEnd(p), b);
    if (blank(p, e)) prevBlank = true;
    else if (prevBlank) {
      runs.push({ from: p, to: e });
      prevBlank = false;
    } else runs[runs.length - 1].to = e;
    if (e >= b) break;
  }
  if (!runs.length) return text.slice(a, b);

  // Whether the first run is a block of its own (it opens its line, after a
  // blank line or as a block that ends a paragraph), and the last one likewise.
  const line = lineStartOf(text, s.from);
  const startsBlock = line === 0 || blank(lineStartOf(text, line - 1), line - 1) || BLOCK_START.test(text.slice(a, lineEnd(a)));
  const last = runs[runs.length - 1];
  const rest = text.slice(markdownStart(text, s.to), lineEnd(s.to));
  let endsBlock: boolean;
  if (lineStartOf(text, b) === b) {
    endsBlock = (text.slice(last.to, b).match(/\n/g)?.length ?? 0) > 1 || rest.trim() === "" || BLOCK_START.test(rest);
  } else {
    const next = lineEnd(s.to) + 1;
    endsBlock = rest.trim() === "" && (next > text.length || blank(next, lineEnd(next)) || BLOCK_START.test(text.slice(markdownStart(text, next), lineEnd(next))));
  }
  const lo = opensLine && startsBlock ? 0 : 1;
  const hi = endsBlock ? runs.length : runs.length - 1;

  let out = "";
  let p = a;
  runs.forEach((r, i) => {
    out += text.slice(p, r.from);
    if (i < lo || i >= hi) out += inlineHtml(text, r.from, r.to, cls, i > 0 || opensLine);
    else {
      // A div opens an HTML block only at a line's start.
      if (i === lo) out += `${i === 0 && line !== s.from ? "\n" : ""}<div class="${cls}">\n\n`;
      out += text.slice(r.from, r.to);
      if (i === hi - 1) out += "\n\n</div>\n\n";
    }
    p = r.to;
  });
  return out + text.slice(p, b);
}

/** Replace the delimiters with styled spans, for HTML rendering (the preview).
 *  Comments are dropped; a substitution renders old + new, like the editor. A
 *  suggestion over whole blocks renders as a div around them (`blockSpanHtml`). */
export function renderCriticHtml(text: string): string {
  return rewriteSpans(text, (s) => {
    switch (s.type) {
      case "addition":
        return blockSpanHtml(text, s, "cm-addition");
      case "deletion":
        return blockSpanHtml(text, s, "cm-deletion");
      case "substitution": {
        const opensLine = markdownStart(text, lineStartOf(text, s.from)) >= s.contentFrom;
        const { replacement } = subParts(text, s);
        return `${inlineHtml(text, s.contentFrom, s.sep!.from, "cm-deletion", opensLine)}<span class="cm-addition">${replacement}</span>`;
      }
      case "highlight":
        return blockSpanHtml(text, s, "cm-highlight");
      case "comment":
        return "";
    }
  });
}

/** How a reader sees a document's suggestions, like Word's markup views:
 *  marked up, every one accepted (Final), or every one rejected (Original).
 *  Comments show in none of them. */
export type CriticView = "suggestions" | "final" | "original";
export const CRITIC_VIEWS = ["suggestions", "final", "original"] as const satisfies readonly CriticView[];

/** Whether `text` holds a suggestion (an addition, deletion or substitution),
 *  the only spans that look different from one view to another. */
export function hasSuggestion(text: string): boolean {
  return criticSpans(text).some((s) => s.type === "addition" || s.type === "deletion" || s.type === "substitution");
}

/** A stored or passed-in value as a view, or null when it is not one. */
export function asCriticView(v: unknown): CriticView | null {
  return (CRITIC_VIEWS as readonly unknown[]).includes(v) ? (v as CriticView) : null;
}

/** The ranges of `text` that `stripCritic` keeps, in order: the text between
 *  spans, a highlight's content, and the side of each suggestion the view keeps
 *  (Final: an addition, a substitution's replacement; Original: a deletion, a
 *  substitution's old text). The clean text is these ranges joined, so a
 *  position in it maps back to the source (the deck's slide layout relies on
 *  that). */
export function cleanPieces(text: string, view: "final" | "original" = "final"): { from: number; to: number }[] {
  const pieces: { from: number; to: number }[] = [];
  const keep = (from: number, to: number) => {
    if (to > from) pieces.push({ from, to });
  };
  const final = view === "final";
  let last = 0;
  for (const s of criticSpans(text)) {
    keep(last, s.from);
    if (s.type === "highlight") keep(s.contentFrom, s.contentTo);
    else if (s.type === "addition" && final) keep(s.contentFrom, s.contentTo);
    else if (s.type === "deletion" && !final) keep(s.contentFrom, s.contentTo);
    else if (s.type === "substitution") {
      if (final) keep(s.sep!.to, s.contentTo);
      else keep(s.contentFrom, s.sep!.from);
    }
    last = s.to;
  }
  keep(last, text.length);
  return pieces;
}

/** Accept every suggestion (or, for Original, reject every one) and drop every
 *  comment, for a clean render (the deck, and the document Preview's Final and
 *  Original views). */
export function stripCritic(text: string, view: "final" | "original" = "final"): string {
  return cleanPieces(text, view)
    .map((p) => text.slice(p.from, p.to))
    .join("");
}

/** `text` as Final reads it, with any delimiter left unpaired dropped too, as
 *  in a line cut from a span that runs on past it (an outline heading's title). */
export function plainCritic(text: string): string {
  const clean = stripCritic(text);
  let out = "";
  for (let i = 0; i < clean.length; ) {
    const len = isCriticOpenerAt(clean, i) ? 3 : criticCloserLength(clean, i);
    if (len) i += len;
    else out += clean[i++];
  }
  return out;
}

/** A piece cut from a longer text (one slide of a deck) with each span the cut
 *  broke closed inside it: a closer whose opener lies in an earlier piece gets
 *  that opener at the piece's start, and an opener whose closer lies in a later
 *  piece gets that closer at its end, so the piece shows its share of the
 *  suggestion marked up. `shift` is the length put at the start. */
export function closeCutSpans(piece: string): { text: string; shift: number } {
  const spans = criticSpans(piece);
  const lone = (i: number) => !spans.some((s) => i >= s.from && i < s.to);
  let head = "";
  for (let i = 0; i < piece.length; i++) {
    if (!lone(i)) continue;
    if (isCriticOpenerAt(piece, i)) break;
    const c = CLOSERS.indexOf(piece.slice(i, i + 3));
    if (c >= 0) {
      head = OPENERS[c];
      break;
    }
  }
  let tail = "";
  for (let i = piece.length - 3; i >= 0; i--) {
    if (!lone(i)) continue;
    if (CLOSERS.includes(piece.slice(i, i + 3))) break;
    const o = OPENERS.indexOf(piece.slice(i, i + 3));
    if (o >= 0) {
      tail = CLOSERS[o];
      break;
    }
  }
  return { text: head + piece + tail, shift: head.length };
}

/** A document's text with its suggestions shown as the view asks: HTML spans
 *  for Suggestions, plain text for Final and Original. */
export function renderCriticView(text: string, view: CriticView): string {
  return view === "suggestions" ? renderCriticHtml(text) : stripCritic(text, view);
}
