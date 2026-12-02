import { criticSpans, markdownStart, type CriticSpan } from "./critic";
import { quickHash } from "~/shared/hash";

/**
 * Comments, in both editors, are text and nothing else. A comment thread is an
 * optional highlight over the words it is about, then one or more CriticMarkup
 * notes written straight after one another:
 *
 *     {==the words==}{>>Steve: tighten this<<}{>>Gabriele: agreed<<}
 *
 * The first note is the comment and the rest are replies, each starting with
 * its writer's name (`commentNote`). Resolving a thread deletes it, so its
 * history is the file's own (Drive's versions, or git). Because the markup is
 * real text, a thread moves with every edit around it, in the room's CRDT and
 * on disk alike, and there is nothing beside it to keep in step.
 *
 * Offsets are plain document offsets, which are also CodeMirror positions.
 */
export interface TextThread {
  /** From the highlight and the first note, with a count for repeats, so it
   *  survives edits elsewhere and a reply. */
  id: string;
  /** The start of the highlight, or of the first note. */
  from: number;
  /** The end of the last note. */
  to: number;
  highlight: { from: number; to: number; contentFrom: number; contentTo: number; text: string } | null;
  notes: { from: number; to: number; text: string }[];
}

const note = (text: string, s: CriticSpan) => ({ from: s.from, to: s.to, text: text.slice(s.contentFrom, s.contentTo) });

/** Every comment thread in `text`, in document order. */
export function textThreads(text: string): TextThread[] {
  const spans = criticSpans(text);
  const threads: TextThread[] = [];
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    if (s.type !== "comment") continue;
    const last = threads[threads.length - 1];
    if (last && last.to === s.from) {
      last.notes.push(note(text, s));
      last.to = s.to;
      continue;
    }
    const prev = spans[i - 1];
    const hl = prev && prev.type === "highlight" && prev.to === s.from ? prev : null;
    threads.push({
      id: "",
      from: hl ? hl.from : s.from,
      to: s.to,
      highlight: hl
        ? { from: hl.from, to: hl.to, contentFrom: hl.contentFrom, contentTo: hl.contentTo, text: text.slice(hl.contentFrom, hl.contentTo) }
        : null,
      notes: [note(text, s)],
    });
  }
  const seen = new Map<string, number>();
  for (const t of threads) {
    const sig = quickHash(`${t.highlight?.text ?? ""}\u0000${t.notes[0].text}`);
    const nth = seen.get(sig) ?? 0;
    seen.set(sig, nth + 1);
    t.id = `t${sig}-${nth}`;
  }
  return threads;
}

/** The thread at a document position: on its highlight or one of its notes. */
export function threadAt(threads: TextThread[], pos: number): TextThread | null {
  return threads.find((t) => pos >= t.from && pos <= t.to) ?? null;
}

/** The range to tint for an active thread: its highlighted words, or itself. */
export function threadRange(t: TextThread): { from: number; to: number } {
  return t.highlight ? { from: t.highlight.contentFrom, to: t.highlight.contentTo } : { from: t.from, to: t.to };
}

/**
 * A note's text as written into the file: the writer's name first, when there
 * is one, then the words on one line. A note's closing `<<}` inside the words
 * would end it early, so it is broken up.
 */
export function commentNote(author: string, words: string): string {
  const body = words.replace(/\s*\n\s*/g, " ").replace(/<<\}/g, "<< }").trim();
  const name = author.replace(/[\n:]/g, " ").trim();
  return name ? `${name}: ${body}` : body;
}

export interface CommentChange {
  changes: { from: number; to: number; insert: string }[];
  /** Cursor after applying, placed just inside the comment for a point note. */
  cursor: number;
}

/** A reply: a note straight after the thread's last one. */
export function replyChange(t: TextThread, noteText: string): CommentChange {
  const insert = `{>>${noteText}<<}`;
  return { changes: [{ from: t.to, to: t.to, insert }], cursor: t.to + insert.length };
}

/** Resolving a thread deletes it: every note goes, and the highlight is
 *  unwrapped back to the plain words rather than left marking nothing. */
export function resolveChange(t: TextThread): { from: number; to: number; insert: string }[] {
  if (!t.highlight) return [{ from: t.from, to: t.to, insert: "" }];
  return [
    { from: t.highlight.from, to: t.highlight.contentFrom, insert: "" },
    { from: t.highlight.contentTo, to: t.to, insert: "" },
  ];
}

/** The nearest position at or after `pos` that is outside every CriticMarkup
 *  span, and not between a highlight and the comment that annotates it. */
function outsideMarkup(text: string, pos: number): number {
  const spans = criticSpans(text);
  for (let moved = true; moved; ) {
    moved = false;
    for (let i = 0; i < spans.length; i++) {
      const s = spans[i];
      const inside = pos > s.from && pos < s.to;
      const betweenPair = s.type === "comment" && pos === s.from && spans[i - 1]?.type === "highlight" && spans[i - 1].to === pos;
      if (inside || betweenPair) {
        pos = s.to;
        moved = true;
      }
    }
  }
  return pos;
}

/**
 * Wrap a selection as `{==sel==}{>>note<<}`, or insert a point `{>>note<<}`.
 *
 * Markup never goes inside other markup. The delimiters are hidden in clean
 * view, so a selection can cross a tracked change or another comment without
 * the user seeing it, and wrapping that selection would cut the other span in
 * two and break both. Such a selection gets a point comment after it instead,
 * and a point comment whose position is inside a span moves to the span's end.
 * A point comment that would land straight after another thread's last note is
 * kept apart by a space, or it would read as a reply to it.
 */
export function insertCommentChange(
  text: string,
  from: number,
  to: number,
  note: string,
): CommentChange {
  const crossesMarkup = from < to && criticSpans(text).some((s) => s.from < to && s.to > from);
  if (from === to || crossesMarkup) {
    const at = outsideMarkup(text, to);
    const joins = textThreads(text).some((t) => t.to === at);
    const insert = `${joins ? " " : ""}{>>${note}<<}`;
    return { changes: [{ from: at, to: at, insert }], cursor: at + insert.length };
  }
  const selected = text.slice(from, to);
  const insert = `{==${selected}==}{>>${note}<<}`;
  return { changes: [{ from, to, insert }], cursor: from + insert.length };
}

/** A line holding nothing but point comments. */
const COMMENT_LINE_RE = /^\s*(?:\{>>[\s\S]*?<<\}\s*)+$/;

/**
 * A point comment on a whole slide (Comment on this slide, over the deck):
 * `{>>note<<}` on a line of its own. It goes straight after the slide's heading
 * line, never on it, so a trailing `{.class}` still ends the heading for Quarto
 * and Obsidian, and below any comment lines already there, so a slide's
 * comments read in the order they were made. A slide without a heading gets it
 * above its first line. A blank line keeps it apart from content that follows,
 * so no renderer reads the two as one block. Markup never goes inside other
 * markup: when the heading is inside a suggestion, the comment goes after the
 * line the suggestion ends on. `slideStart` is the offset of the slide's first
 * line (`offsetForDeckIndex`).
 */
export function slideCommentChange(text: string, slideStart: number, note: string): CommentChange {
  const comment = `{>>${note}<<}`;
  const lineEnd = (p: number) => {
    const i = text.indexOf("\n", p);
    return i < 0 ? text.length : i;
  };
  const lineAfter = (end: number) => (end < text.length ? text.slice(end + 1, lineEnd(end + 1)) : null);
  const start = Math.max(0, Math.min(slideStart, text.length));
  const first = text.slice(start, lineEnd(start));
  if (!/^#{1,6}\s/.test(first.slice(markdownStart(first))) && !COMMENT_LINE_RE.test(first) && outsideMarkup(text, start) === start) {
    const insert = `${comment}\n\n`;
    return { changes: [{ from: start, to: start, insert }], cursor: start + comment.length };
  }
  let at = lineEnd(start);
  for (let next = lineAfter(at); next !== null && COMMENT_LINE_RE.test(next); next = lineAfter(at)) at = lineEnd(at + 1);
  for (let out = outsideMarkup(text, at); out !== at; out = outsideMarkup(text, at)) at = lineEnd(out);
  const next = lineAfter(at);
  const insert = `\n${comment}${next === null || next.trim() === "" ? "" : "\n"}`;
  return { changes: [{ from: at, to: at, insert }], cursor: at + 1 + comment.length };
}
