/**
 * How a person is working on a document's text: editing it, suggesting changes
 * to it, or reading it with every suggestion accepted (Final) or rejected
 * (Original). Both editors show it as one row of buttons, and it is a setting
 * for this person on this file, never shared with anyone else in the room.
 * Final and Original are read-only, in every view.
 */
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { DocMode } from "~/shared/types";
import type { CriticView } from "~/lib/critic";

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
 * The editor half of a reading view: read-only, with a class that hides the side
 * of each suggestion the view drops (app.css, "Final and Original"). Put it AHEAD
 * of any other `EditorView.editable` value, since that facet takes the first.
 */
export function readingExt(view: CriticView): Extension {
  if (view === "suggestions") return [];
  return [
    EditorView.editable.of(false),
    EditorState.readOnly.of(true),
    EditorView.editorAttributes.of({ class: `critic-${view}` }),
  ];
}
