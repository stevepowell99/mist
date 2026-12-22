import { syntaxTree } from "@codemirror/language";
import type { ChangeSpec, EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { criticSpans, markdownStart } from "./critic";

/**
 * Reading and setting a line's heading level, for the selection toolbar. Live
 * view hides a heading's hashes, so its level can only be changed by a control.
 */

/** The line [from, to] is on, as a heading or a paragraph line that could be one. */
export interface HeadingLine {
  /** 1 to 6, or 0 for a line of ordinary text. */
  level: number;
  /** The opening hashes; for ordinary text, the empty range where they would go. */
  mark: { from: number; to: number };
  line: { from: number; to: number };
  /** A closing run of hashes (`## Words ##`), which ordinary text must not keep. */
  closing: { from: number; to: number } | null;
}

/**
 * Null where the line cannot take a level: a selection over several lines, or a
 * line in a list, quote, table, code block, fence line, note or frontmatter. A
 * heading inside a quote is still a heading, so its level can be changed.
 */
export function headingLineAt(state: EditorState, from: number, to = from): HeadingLine | null {
  const line = state.doc.lineAt(from);
  if (to > line.to || !line.text.trim()) return null;
  let heading: SyntaxNode | null = null;
  let paragraph = false;
  syntaxTree(state).iterate({
    from: line.from,
    to: line.to,
    enter: (n) => {
      if (n.from > line.to || n.to < line.from) return;
      if (/^ATXHeading\d$/.test(n.name) && n.from >= line.from) heading = n.node;
      if (n.name === "Paragraph" && n.node.parent?.name === "Document" && n.from <= line.to && n.to > line.from) paragraph = true;
    },
  });
  if (heading) {
    const node: SyntaxNode = heading;
    const marks = node.getChildren("HeaderMark");
    if (!marks.length) return null;
    return {
      level: Number(node.name.slice(-1)),
      mark: { from: marks[0].from, to: marks[0].to },
      line: { from: line.from, to: line.to },
      closing: marks[1] ? { from: marks[1].from, to: marks[1].to } : null,
    };
  }
  const start = markdownStart(line.text);
  if (!paragraph || /^\s*(:::|\[\^)/.test(line.text.slice(start))) return null;
  // The hashes go in front of a suggestion or comment that is whole on this
  // line, but after the opening of one that runs on past it.
  const whole = criticSpans(state.doc.toString()).some((s) => s.from === line.from && s.to <= line.to);
  const at = line.from + (whole ? 0 : start);
  return { level: 0, mark: { from: at, to: at }, line: { from: line.from, to: line.to }, closing: null };
}

/** The changes that give the line `level`; 0 makes it ordinary text. */
export function headingLevelChange(state: EditorState, h: HeadingLine, level: number): ChangeSpec[] {
  if (level === h.level) return [];
  if (level > 0) return [{ ...h.mark, insert: "#".repeat(level) + (h.level ? "" : " ") }];
  const space = (from: number, to: number) => state.sliceDoc(from, to);
  const after = /^[ \t]*/.exec(space(h.mark.to, h.line.to))![0].length;
  const changes: ChangeSpec[] = [{ from: h.mark.from, to: h.mark.to + after }];
  if (h.closing) {
    const contentFrom = h.mark.to + after;
    const before = /[ \t]*$/.exec(space(contentFrom, Math.max(contentFrom, h.closing.from)))![0].length;
    if (h.closing.from >= contentFrom) changes.push({ from: h.closing.from - before, to: h.closing.to });
  }
  return changes;
}

/** Set the level of the line the selection is on. A formatting edit, like bold,
 *  so suggest mode leaves it as it is (`input.wrap`). */
export function setHeadingLevel(view: EditorView, level: number): void {
  const { anchor, head, from, to } = view.state.selection.main;
  const h = headingLineAt(view.state, from, to);
  if (h && h.level !== level) {
    const changes = view.state.changes(headingLevelChange(view.state, h, level));
    view.dispatch({
      changes,
      // After the new hashes, where Live view lets the caret rest.
      selection: { anchor: changes.mapPos(anchor, 1), head: changes.mapPos(head, 1) },
      userEvent: "input.wrap",
      scrollIntoView: true,
    });
  }
  view.focus();
}
