/**
 * Footnotes, in the form Pandoc and GitHub share: a reference `[^name]` in the
 * running text and a definition `[^name]: the note` that starts a block of its
 * own. One reading of that form (`scanNotes`) serves the document's rendered
 * page (Preview, Split and the PDF, `convertFootnotes`) and the editor's Live
 * view (`cm-live-preview.ts`), so the two number the same notes the same way.
 *
 * A note is numbered when it has a definition and the running text refers to
 * it, in the order the text first refers to each. A reference to a name that
 * has no definition shows as typed, and so does a definition the text never
 * refers to: both are the author's to see and mend. A note is one paragraph:
 * the definition's line and the lines that continue it.
 */
import { BLOCK_START, cleanPieces, criticSpans, markdownStart, type CriticView } from "~/lib/critic";
import { codeRanges } from "~/lib/slides-build";
import { dropTrailingAnchor } from "~/lib/source-anchors";

export interface NoteRef {
  from: number;
  to: number;
  name: string;
  /** Its note's number, or null where it shows as typed. */
  n: number | null;
}

export interface NoteDef {
  name: string;
  /** Whole lines: the start of its first line to the end of its last. */
  from: number;
  to: number;
  /** `[^name]:` with the spaces around it, after any CriticMarkup that opens
   *  the line; the note's words start where it ends. */
  label: { from: number; to: number };
  /** Its number, or null where it shows as typed: the text never refers to it,
   *  or an earlier definition has the name. */
  n: number | null;
}

export interface Notes {
  refs: NoteRef[];
  defs: NoteDef[];
  /** How many notes are numbered. */
  count: number;
}

const NAME = "[^\\s^\\[\\]]+";
const REF_RE = new RegExp(`\\[\\^(${NAME})\\]`, "g");
const DEF_RE = new RegExp(`^ {0,3}\\[\\^(${NAME})\\]:[ \\t]*`);
const HEADING = /^ {0,3}#{1,6}(\s|$)/;
const DIV_FENCE = /^ {0,3}:::/;

interface Found {
  refs: { from: number; to: number; name: string; nested: boolean }[];
  defs: { name: string; from: number; to: number; label: { from: number; to: number } }[];
}

/**
 * Every reference and definition in `text`, as written. Code and comments hold
 * neither. A definition starts a block: at the start of the text, after a
 * blank line, a heading or another definition, as Pandoc reads it, and never
 * part-way down a paragraph. It runs on over the lines that continue its
 * paragraph. `nested` marks a reference inside a definition's own words, which
 * is drawn like any other but numbers nothing.
 */
function find(text: string): Found {
  const skip = [...codeRanges(text), ...criticSpans(text).filter((s) => s.type === "comment")];
  const skipped = (p: number) => skip.some((r) => p >= r.from && p < r.to);

  const defs: Found["defs"] = [];
  let open: Found["defs"][number] | null = null;
  let canStart = true;
  for (let s = 0; ; ) {
    const nl = text.indexOf("\n", s);
    const e = nl < 0 ? text.length : nl;
    if (text.slice(s, e).trim() === "") {
      open = null;
      canStart = true;
    } else {
      // The line's own markdown, past any CriticMarkup that opens it.
      const lead = markdownStart(text, s);
      const o = lead <= e ? lead : s;
      const rest = text.slice(o, e);
      const m = DEF_RE.exec(rest);
      if (m && (canStart || open) && !skipped(o + m[0].indexOf("["))) {
        open = { name: m[1], from: s, to: e, label: { from: o, to: o + m[0].length } };
        defs.push(open);
      } else if (open && !BLOCK_START.test(rest) && !DIV_FENCE.test(rest)) {
        open.to = e;
      } else {
        open = null;
      }
      canStart = HEADING.test(rest);
    }
    if (nl < 0) break;
    s = nl + 1;
  }

  const refs: Found["refs"] = [];
  for (const m of text.matchAll(REF_RE)) {
    const from = m.index ?? 0;
    if (skipped(from)) continue;
    const def = defs.find((d) => from >= d.from && from < d.to);
    if (def && from < def.label.to) continue; // the definition's own label
    refs.push({ from, to: from + m[0].length, name: m[1], nested: !!def });
  }
  return { refs, defs };
}

/**
 * `find` over the text a reading view shows (Final or Original), with every
 * position given back in `text` as written, so the view numbers the notes of
 * the text it shows: a reference inside a deletion numbers nothing in Final.
 * A definition is again whole lines of `text`, which can take in the
 * delimiters of the suggestion it sits in.
 */
function findIn(text: string, view: "final" | "original"): Found {
  const pieces = cleanPieces(text, view);
  const starts: number[] = [];
  let clean = "";
  for (const p of pieces) {
    starts.push(clean.length);
    clean += text.slice(p.from, p.to);
  }
  /** Where the character at `c` of the clean text is in `text`. */
  const at = (c: number) => {
    let lo = 0;
    let hi = pieces.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= c) lo = mid;
      else hi = mid - 1;
    }
    return pieces.length ? pieces[lo].from + (c - starts[lo]) : 0;
  };
  /** A range's end: just after its last character, not at the next kept one. */
  const end = (c: number) => (c > 0 ? at(c - 1) + 1 : at(0));
  const lineStart = (p: number) => text.lastIndexOf("\n", p - 1) + 1;
  const lineEnd = (p: number) => {
    const n = text.indexOf("\n", p);
    return n < 0 ? text.length : n;
  };
  const found = find(clean);
  return {
    refs: found.refs.map((r) => ({ ...r, from: at(r.from), to: end(r.to) })),
    defs: found.defs.map((d) => ({
      name: d.name,
      from: lineStart(at(d.from)),
      to: lineEnd(end(d.to)),
      label: { from: at(d.label.from), to: end(d.label.to) },
    })),
  };
}

const NONE: Notes = { refs: [], defs: [], count: 0 };

/**
 * The footnotes of `text` as `view` reads it, with positions in `text`. The
 * first definition of a name is its note and a later one shows as typed, as
 * does a definition that a substitution's edge cuts through, which could not
 * be moved to the foot of the page whole.
 */
export function scanNotes(text: string, view: CriticView = "suggestions"): Notes {
  if (!text.includes("[^")) return NONE;
  const { refs, defs } = view === "suggestions" ? find(text) : findIn(text, view);
  if (!refs.length && !defs.length) return NONE;

  const subs = criticSpans(text).filter((s) => s.type === "substitution");
  const cut = (d: { from: number; to: number }) =>
    subs.some((s) => (s.from < d.from && s.to > d.from) || (s.from < d.to && s.to > d.to));
  const note = new Map<string, Found["defs"][number]>();
  for (const d of defs) if (!note.has(d.name) && !cut(d)) note.set(d.name, d);
  const number = new Map<string, number>();
  for (const r of refs) if (!r.nested && note.has(r.name) && !number.has(r.name)) number.set(r.name, number.size + 1);

  return {
    refs: refs.map((r) => ({ from: r.from, to: r.to, name: r.name, n: number.get(r.name) ?? null })),
    defs: defs.map((d) => ({ ...d, n: note.get(d.name) === d ? (number.get(d.name) ?? null) : null })),
    count: number.size,
  };
}

/** Each numbered note's name and number. */
export function noteNumbers(notes: Notes): Map<string, number> {
  return new Map(notes.defs.flatMap((d) => (d.n === null ? [] : [[d.name, d.n] as [string, number]])));
}

/** `md` with `edits` made: each a replacement of [from, to), none overlapping. */
function apply(md: string, edits: { from: number; to: number; text: string }[], from = 0, to = md.length): string {
  let out = "";
  let p = from;
  for (const e of edits.filter((x) => x.from >= from && x.to <= to).sort((a, b) => a.from - b.from)) {
    out += md.slice(p, e.from) + e.text;
    p = e.to;
  }
  return out + md.slice(p, to);
}

/** A backslash before a definition that shows as typed. Without it `marked`
 *  reads `[^name]: <https://example.org>` as a link's reference definition,
 *  prints nothing for it and turns each `[^name]` into a link. */
function typedDefs(md: string, defs: readonly NoteDef[]) {
  return defs
    .filter((d) => d.n === null)
    .map((d) => {
      const at = md.indexOf("[", d.label.from);
      return { from: at, to: at, text: "\\" };
    });
}

/**
 * The document's markdown with its footnotes ready for the markdown render:
 * each numbered reference a superscript link to its note, and the notes taken
 * out of the text and listed at its foot, in number order, each with a link
 * back to its first reference. A note's words stay markdown (a blank line
 * inside each list item lets the renderer read them), so a link, a citation
 * or a suggestion in a note renders as it does anywhere else.
 *
 * A suggestion that runs across a definition's edge is closed on both sides of
 * the cut: the note carries its share marked up, and the delimiter that was
 * inside the definition stays behind in the text, on a line of its own.
 */
export function convertFootnotes(md: string, view: CriticView = "suggestions"): string {
  const notes = scanNotes(md, view);
  if (notes === NONE) return md;

  // The first reference in the running text is the one a note links back to.
  const seen = new Map<number, number>();
  const inNote = (r: NoteRef) => notes.defs.some((d) => r.from >= d.from && r.from < d.to);
  const marks = [...notes.refs]
    .filter((r) => r.n !== null)
    .sort((a, b) => Number(inNote(a)) - Number(inNote(b)) || a.from - b.from)
    .map((r) => {
      const n = r.n!;
      const k = (seen.get(n) ?? 0) + 1;
      seen.set(n, k);
      const id = k === 1 ? `fnref-${n}` : `fnref-${n}-${k}`;
      return { from: r.from, to: r.to, text: `<sup class="footnote-ref"><a href="#fn-${n}" id="${id}">${n}</a></sup>` };
    });
  const edits = [...marks, ...typedDefs(md, notes.defs)];

  const spans = criticSpans(md);
  const items: string[] = [];
  let body = "";
  let p = 0;
  for (const d of notes.defs) {
    if (d.n === null) continue;
    body = dropTrailingAnchor(body + apply(md, edits, p, d.from));
    const before = spans.find((s) => s.from < d.from && s.to > d.from);
    const after = spans.find((s) => s.from < d.to && s.to > d.to);
    const opener = (s: (typeof spans)[number]) => md.slice(s.from, s.contentFrom);
    const closer = (s: (typeof spans)[number]) => md.slice(s.contentTo, s.to);
    const words = md.slice(d.from, d.label.from) + apply(md, edits, d.label.to, d.to).trimEnd();
    items[d.n - 1] = (before ? opener(before) : "") + words + (after ? closer(after) : "");
    const left = (before && before.to <= d.to ? closer(before) : "") + (after && after.from >= d.from ? opener(after) : "");
    if (left) body += `${left}\n`;
    p = Math.min(d.to + 1, md.length);
  }
  body += apply(md, edits, p, md.length);
  if (!items.length) return body;

  const list = items.map(
    (words, i) =>
      `<li id="fn-${i + 1}">\n\n${words} <a href="#fnref-${i + 1}" class="footnote-back" aria-label="Back to the text">↩\uFE0E</a>\n\n</li>`,
  );
  return `${body.trimEnd()}\n\n<div class="footnotes">\n<ol>\n${list.join("\n")}\n</ol>\n</div>\n`;
}

/**
 * A part of a document drawn on its own (a `:::` div or a table in Live view)
 * with its footnotes numbered as the whole document numbers them (`numbers`,
 * from `noteNumbers`): a reference becomes its number, and so does the label
 * of a definition inside the part, which stays where it is written, as
 * definitions do throughout Live view.
 */
export function markNotes(md: string, numbers: ReadonlyMap<string, number>): string {
  if (!md.includes("[^")) return md;
  const { refs, defs } = find(md);
  const sup = (name: string) => `<sup class="footnote-ref">${numbers.get(name)}</sup>`;
  return apply(md, [
    ...refs.filter((r) => numbers.has(r.name)).map((r) => ({ from: r.from, to: r.to, text: sup(r.name) })),
    ...defs.filter((d) => numbers.has(d.name)).map((d) => ({ from: d.label.from, to: d.label.to, text: `${sup(d.name)} ` })),
    ...typedDefs(md, defs.filter((d) => !numbers.has(d.name)).map((d) => ({ ...d, n: null }))),
  ]);
}

/** What `markNotes` would draw into `md`, as a key: two drawings of the same
 *  source differ only when this does. */
export function noteKey(md: string, numbers: ReadonlyMap<string, number>): string {
  if (!numbers.size || !md.includes("[^")) return "";
  return Array.from(md.matchAll(REF_RE), (m) => numbers.get(m[1]) ?? 0).join();
}
