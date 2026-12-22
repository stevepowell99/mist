import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { ChangeSpec, EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { HIGHLIGHT_RE } from "./slides-build";

/**
 * Bold, italic, inline code and highlight as switches: whether the selected
 * words have one, and putting it on or taking it off. The toolbar's buttons and
 * Ctrl/Cmd+B and I all act through here, so they agree on what is in force.
 *
 * - On means every selected word has it. A selection only partly in it is
 *   switched on, the marks already inside it merged into the one new pair.
 * - Off takes it from the selected words only: the rest of a bold phrase stays
 *   bold. Where that would cut through a link or another mark, the whole of
 *   that goes with it, since half a mark is broken markdown.
 * - A selection over several paragraphs is treated one paragraph at a time, as
 *   a mark cannot run from one into the next.
 */

export type Format = "bold" | "italic" | "code" | "highlight";
export const FORMATS = ["bold", "italic", "code", "highlight"] as const satisfies readonly Format[];

const MARK: Record<Format, string> = { bold: "**", italic: "*", code: "`", highlight: "==" };
const NODE: Record<string, Format> = { StrongEmphasis: "bold", Emphasis: "italic", InlineCode: "code" };

interface Range {
  from: number;
  to: number;
}
export interface FormatSpan extends Range {
  format: Format;
  /** The words between the marks. */
  inner: Range;
}

interface Reading {
  spans: FormatSpan[];
  /** Every inline construct, none of which a new mark may cut through. */
  units: Range[];
  /** Syntax that is no part of the words: every mark, and a line's prefix. */
  marks: Range[];
  /** The stretches of text a mark can run over. */
  blocks: Range[];
}

const BLOCK = /^(Paragraph|ATXHeading\d|SetextHeading\d|TableCell|Task)$/;
const UNIT = /^(StrongEmphasis|Emphasis|InlineCode|Strikethrough|Link|Image|Autolink|URL|HTMLTag|Critic(Addition|Deletion|Substitution|Highlight|Comment))$/;
const SYNTAX = /^(HeaderMark|ListMark|QuoteMark|TaskMarker|CriticMark)$/;

function read(state: EditorState, from: number, to: number): Reading {
  const out: Reading = { spans: [], units: [], marks: [], blocks: [] };
  const code: Range[] = [];
  const a = state.doc.lineAt(from).from;
  const b = state.doc.lineAt(to).to;
  const span = (format: Format, r: Range, inner: Range) => {
    out.spans.push({ format, from: r.from, to: r.to, inner });
    out.marks.push({ from: r.from, to: inner.from }, { from: inner.to, to: r.to });
  };
  (ensureSyntaxTree(state, b, 100) ?? syntaxTree(state)).iterate({
    from: a,
    to: b,
    enter: (n) => {
      const r = { from: n.from, to: n.to };
      if (BLOCK.test(n.name)) out.blocks.push(r);
      if (SYNTAX.test(n.name)) out.marks.push(r);
      if (UNIT.test(n.name)) out.units.push(r);
      if (/Code|HTMLBlock/.test(n.name)) code.push(r);
      const first = n.node.firstChild;
      const last = n.node.lastChild;
      if (NODE[n.name] && first && last && first.from !== last.from) span(NODE[n.name], r, { from: first.to, to: last.from });
    },
  });
  for (const m of state.sliceDoc(a, b).matchAll(HIGHLIGHT_RE)) {
    const r = { from: a + m.index, to: a + m.index + m[0].length };
    if (code.some((c) => r.from >= c.from && r.from < c.to)) continue;
    out.units.push(r);
    span("highlight", r, { from: r.from + 2, to: r.to - 2 });
  }
  return out;
}

/** `r` without the space and syntax at its ends; null when nothing is left. */
function trim(state: EditorState, r: Range, marks: Range[]): Range | null {
  let { from, to } = r;
  for (;;) {
    const mark = marks.find((m) => m.from <= from && m.to > from);
    if (from >= to) return null;
    if (mark) from = mark.to;
    else if (/\s/.test(state.sliceDoc(from, from + 1))) from++;
    else break;
  }
  for (;;) {
    const mark = marks.find((m) => m.from < to && m.to >= to);
    if (to <= from) return null;
    if (mark) to = mark.from;
    else if (/\s/.test(state.sliceDoc(to - 1, to))) to--;
    else break;
  }
  return to > from ? { from, to } : null;
}

/** The selected words, one stretch per paragraph (per line for a highlight,
 *  which ends with its line). */
function stretches(state: EditorState, r: Reading, from: number, to: number, format: Format): Range[] {
  const out: Range[] = [];
  for (const b of r.blocks) {
    const part = { from: Math.max(b.from, from), to: Math.min(b.to, to) };
    if (part.from >= part.to) continue;
    const pieces: Range[] = [];
    if (format === "highlight") {
      for (let p = part.from; p <= part.to; ) {
        const line = state.doc.lineAt(p);
        pieces.push({ from: p, to: Math.min(line.to, part.to) });
        p = line.to + 1;
      }
    } else pieces.push(part);
    for (const p of pieces) {
      const t = trim(state, p, r.marks);
      if (t) out.push(t);
    }
  }
  return out;
}

/** Whether every word of `t` is in a span of `format`. */
function covered(state: EditorState, r: Reading, t: Range, format: Format): boolean {
  const spans = r.spans.filter((s) => s.format === format);
  for (let p = t.from; p < t.to; p++) {
    if (spans.some((s) => p >= s.inner.from && p < s.inner.to)) continue;
    if (r.marks.some((m) => p >= m.from && p < m.to) || /\s/.test(state.sliceDoc(p, p + 1))) continue;
    return false;
  }
  return true;
}

/** Which formats are in force over the whole of [from, to). */
export function formatsAt(state: EditorState, from: number, to: number): Set<Format> {
  const r = read(state, from, to);
  return new Set(
    FORMATS.filter((f) => {
      const parts = stretches(state, r, from, to, f);
      return parts.length > 0 && parts.every((t) => covered(state, r, t, f));
    }),
  );
}

/** The span of `format` around a caret at `pos`, if it is in one. */
export function formatSpanAt(state: EditorState, pos: number, format: Format): FormatSpan | null {
  return read(state, pos, pos).spans.find((s) => s.format === format && pos >= s.from && pos <= s.to) ?? null;
}

const drop = (s: FormatSpan): ChangeSpec[] => [
  { from: s.from, to: s.inner.from },
  { from: s.inner.to, to: s.to },
];

/** `t` widened until no unit for which `counts` holds is cut by either end. */
function widen(t: Range, units: Range[], counts: (u: Range) => boolean): Range {
  let { from, to } = t;
  for (let again = true; again; ) {
    again = false;
    for (const u of units) {
      if (!counts(u)) continue;
      const cutsStart = u.from < from && u.to > from;
      const cutsEnd = u.from < to && u.to > to;
      if (!cutsStart && !cutsEnd) continue;
      from = Math.min(from, u.from);
      to = Math.max(to, u.to);
      again = true;
    }
  }
  return { from, to };
}

function switchOff(state: EditorState, r: Reading, t: Range, format: Format): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  for (const s of r.spans) {
    if (s.format !== format || s.inner.to <= t.from || s.inner.from >= t.to) continue;
    const inside = r.units.filter((u) => u.from >= s.inner.from && u.to <= s.inner.to);
    const off = widen({ from: Math.max(t.from, s.inner.from), to: Math.min(t.to, s.inner.to) }, inside, () => true);
    const before = trim(state, { from: s.inner.from, to: off.from }, []);
    const after = trim(state, { from: off.to, to: s.inner.to }, []);
    // An underscore cannot open or close inside a word, so what stays is
    // written with asterisks; code keeps its own run of backticks.
    const mark = format === "code" ? state.sliceDoc(s.from, s.inner.from) : MARK[format];
    changes.push({ from: s.from, to: s.inner.from, insert: before ? mark : "" });
    if (before) changes.push({ from: before.to, insert: mark });
    if (after) changes.push({ from: after.from, insert: mark });
    changes.push({ from: s.inner.to, to: s.to, insert: after ? mark : "" });
  }
  return changes;
}

function switchOn(r: Reading, t: Range, format: Format): ChangeSpec[] {
  const same = r.spans.filter((s) => s.format === format);
  // Marks do nothing within code, so other formats go around the whole of it.
  const codes = format === "code" ? [] : r.spans.filter((s) => s.format === "code");
  const whole = (u: Range) =>
    same.some((s) => s.from === u.from && s.to === u.to) ||
    codes.some((s) => s.from === u.from && s.to === u.to) ||
    !(u.from <= t.from && u.to >= t.to);
  const on = widen(t, r.units, whole);
  // Its own marks inside go, and within code every other's, which would show.
  const gone = r.spans.filter((s) => s.from >= on.from && s.to <= on.to && (s.format === format || format === "code"));
  return [{ from: on.from, insert: MARK[format] }, ...gone.flatMap(drop), { from: on.to, insert: MARK[format] }];
}

/** The changes that switch `format` for [from, to), or null where the text
 *  cannot take one (a code block, an empty selection). */
export function formatChange(state: EditorState, from: number, to: number, format: Format): ChangeSpec[] | null {
  const r = read(state, from, to);
  const parts = stretches(state, r, from, to, format);
  if (!parts.length) return null;
  const isOn = parts.every((t) => covered(state, r, t, format));
  return parts.flatMap((t) => {
    if (isOn) return switchOff(state, r, t, format);
    return covered(state, r, t, format) ? [] : switchOn(r, t, format);
  });
}

/** Switch `format` for the selection, which stays on the same words. A
 *  formatting edit, so suggest mode leaves it as it is (`input.wrap`). */
export function toggleFormat(view: EditorView, format: Format): boolean {
  const { state } = view;
  const sel = state.selection;
  if (state.readOnly || sel.ranges.length !== 1 || sel.main.empty) return false;
  const { from, to, anchor, head } = sel.main;
  const specs = formatChange(state, from, to, format);
  if (!specs) return false;
  const words = trim(state, { from, to }, read(state, from, to).marks) ?? { from, to };
  const changes = state.changes(specs);
  const a = changes.mapPos(words.from, 1);
  const b = Math.max(a, changes.mapPos(words.to, -1));
  view.dispatch({
    changes,
    selection: anchor <= head ? { anchor: a, head: b } : { anchor: b, head: a },
    userEvent: "input.wrap",
    scrollIntoView: true,
  });
  return true;
}
