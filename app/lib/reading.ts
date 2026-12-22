/**
 * How a person is working on a document's text: editing it, suggesting changes
 * to it, or reading it with every suggestion accepted (Final) or rejected
 * (Original). Both editors show it as one row of buttons, and it is a setting
 * for this person on this file, never shared with anyone else in the room.
 * Final and Original are read-only, in every view.
 */
import { EditorState, Facet, Prec, StateField, Transaction, type Extension } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import type { DocMode } from "~/shared/types";
import { cleanPieces, type CriticView } from "~/lib/critic";

export type ModeChoice = DocMode | "final" | "original";

/** The reading view in force: a text with no suggestion left has nothing for
 *  Final or Original to change, so it shows as marked up and the row falls back
 *  to the mode, never pressing a button it no longer shows. */
export function readingView(view: CriticView, suggests: boolean): CriticView {
  return suggests ? view : "suggestions";
}

/** The button the row shows pressed. */
export function modeChoice(mode: DocMode, view: CriticView, suggests: boolean): ModeChoice {
  const v = readingView(view, suggests);
  return v === "suggestions" ? mode : v;
}

/** What a pressed button sets: Edit and Suggest set the mode and return to the
 *  marked-up text; Final and Original set the reading view and keep the mode. */
export function applyChoice(c: ModeChoice): { mode?: DocMode; view: CriticView } {
  return c === "edit" || c === "suggest" ? { mode: c, view: "suggestions" } : { view: c };
}

/**
 * Holds a buffer still. Nothing can be typed, and the filter drops every change a
 * person makes from anywhere else too (Accept all, the outline's reorder, the
 * helper), since each of those carries a `userEvent`. Text from outside carries
 * none and still arrives (a collaborator through Yjs, the file on disk), so the
 * editor never parts from its document. The user-edit tests keep that rule true.
 */
export function frozen(): Extension {
  return [
    EditorView.editable.of(false),
    EditorState.readOnly.of(true),
    EditorState.transactionFilter.of((tr) => (tr.docChanged && tr.annotation(Transaction.userEvent) !== undefined ? [] : tr)),
  ];
}

/** A stretch of the editor's text a reading view removes. */
export interface Dropped {
  from: number;
  to: number;
  /** Whole lines, removed as a block: no blank line or drawn block is left. */
  block: boolean;
}

/**
 * What Final or Original removes from the text: the gaps between the pieces it
 * keeps (`cleanPieces`), shaped the way an editor can remove them. Whole lines
 * go as one block, so a long suggestion leaves neither a drawn table nor a
 * column of blank lines; the part of a line beside kept text goes inline, and a
 * line's kept text stays on its own line. Where a block sits between two blank
 * lines, the blank line after it goes too, as markdown reads the two as one.
 */
export function droppedRanges(text: string, view: "final" | "original"): Dropped[] {
  const lineStart = (p: number) => text.lastIndexOf("\n", p - 1) + 1;
  const lineEnd = (p: number) => {
    const n = text.indexOf("\n", p);
    return n < 0 ? text.length : n;
  };
  const blank = (a: number, b: number) => text.slice(a, b).trim() === "";
  const out: Dropped[] = [];
  const inline = (from: number, to: number) => {
    if (to > from) out.push({ from, to, block: false });
  };
  const block = (from: number, to: number) => {
    if (from > to) return;
    const nextFrom = to + 1;
    if (nextFrom < text.length && blank(nextFrom, lineEnd(nextFrom)) && (from === 0 || blank(lineStart(from - 1), from - 1))) {
      to = lineEnd(nextFrom);
    }
    out.push({ from, to, block: true });
  };
  const gaps: { from: number; to: number }[] = [];
  let last = 0;
  for (const p of cleanPieces(text, view)) {
    if (p.from > last) gaps.push({ from: last, to: p.from });
    last = p.to;
  }
  if (text.length > last) gaps.push({ from: last, to: text.length });

  for (const { from: a, to: b } of gaps) {
    const wholeHead = blank(lineStart(a), a);
    const wholeTail = blank(b, lineEnd(b));
    if (lineStart(a) === lineStart(b)) {
      if (wholeHead && wholeTail) block(lineStart(a), lineEnd(b));
      else inline(a, b);
      continue;
    }
    let from = lineStart(a);
    let to = lineEnd(b);
    if (!wholeHead) {
      inline(a, lineEnd(a));
      from = lineEnd(a) + 1;
    }
    if (!wholeTail) to = lineStart(b) - 1;
    block(from, to);
    if (!wholeTail) inline(lineStart(b), b);
  }
  return out;
}

function dropField(view: "final" | "original") {
  const decos = (text: string): DecorationSet =>
    Decoration.set(droppedRanges(text, view).map((d) => Decoration.replace({ block: d.block }).range(d.from, d.to)));
  return StateField.define<DecorationSet>({
    create: (s) => decos(s.doc.toString()),
    update: (v, tr) => (tr.docChanged ? decos(tr.state.doc.toString()) : v),
    provide: (f) => [EditorView.decorations.from(f), EditorView.atomicRanges.of((v) => v.state.field(f))],
  });
}
// Highest, so the block removing a long suggestion wins over a drawn block
// (Live view's tables, diagrams, slides) inside it.
const dropFields = { final: Prec.highest(dropField("final")), original: Prec.highest(dropField("original")) };

/** The reading view an editor is in, for whatever draws by it: Live view
 *  numbers a document's footnotes from the text the view shows. */
export const readingViewFacet = Facet.define<CriticView, CriticView>({ combine: (v) => v[0] ?? "suggestions" });

/** The editor half of a reading view: frozen, with the side of each suggestion
 *  the view drops removed from the text (`droppedRanges`). The class is for
 *  what a drawn block renders itself (app.css, "Final and Original"). */
export function readingExt(view: CriticView): Extension {
  if (view === "suggestions") return [];
  return [
    frozen(),
    dropFields[view],
    readingViewFacet.of(view),
    EditorView.editorAttributes.of({ class: `critic-${view}` }),
  ];
}

/** What the review panels say in place of their buttons while the text is read. */
export function readingNote(view: CriticView): string {
  return `${view === "final" ? "Final" : "Original"} is read-only. Press Edit or Suggest to accept, reject, comment or reply.`;
}
