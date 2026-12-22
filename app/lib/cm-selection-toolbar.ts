import { EditorView, showTooltip, type Tooltip } from "@codemirror/view";
import { StateField, Transaction } from "@codemirror/state";
import { resolveChange, textThreads, threadAt, type TextThread } from "./cm-comments";
import { criticSpans, type CriticSpan } from "./critic";
import { resolveAtCursor } from "./cm-suggestion-actions";
import { headingLineAt, setHeadingLevel, type HeadingLine } from "./cm-heading";
import { formatsAt, toggleFormat, type Format } from "./cm-format";
import { trustedClick } from "./trusted-click";

/**
 * A floating toolbar over a selection, or over a cursor clicked onto a
 * suggestion, comment or heading (the Google-Docs gesture), so commenting,
 * suggesting and a heading's level are discoverable without the sidebar. Unlike Docs or
 * Word, the suggest actions work in ANY mode: CriticMarkup is literal text in the
 * Y.Text, so wrapping a range as `{-- --}` / `{++ ++}` is a normal edit, not a
 * separate "track changes" mode. Comment reuses the existing sidebar flow via a
 * `mist-comment` window event (DocumentContext captures the live selection).
 */

/** Wrap the current selection as a CriticMarkup suggestion. */
function applySuggestion(view: EditorView, kind: "delete" | "replace" | "insert"): void {
  const { from, to } = view.state.selection.main;
  if (from === to && kind !== "insert") return;
  const sel = view.state.sliceDoc(from, to);

  let changes: { from: number; to: number; insert: string };
  let selection: { anchor: number; head?: number };

  if (kind === "delete") {
    const insert = `{--${sel}--}`;
    changes = { from, to, insert };
    selection = { anchor: from + insert.length };
  } else if (kind === "replace") {
    // Delete the old text and seed the addition with a copy, selected, so the
    // user can immediately type the replacement over it.
    const prefix = `{--${sel}--}{++`;
    changes = { from, to, insert: `${prefix}${sel}++}` };
    selection = { anchor: from + prefix.length, head: from + prefix.length + sel.length };
  } else {
    // Insert: suggest new text just after the selection (or at the cursor),
    // cursor placed inside the empty addition to type.
    changes = { from: to, to, insert: "{++++}" };
    selection = { anchor: to + 3 };
  }

  view.dispatch({
    changes,
    selection,
    annotations: Transaction.userEvent.of("input.suggest"),
    scrollIntoView: true,
  });
  view.focus();
}

/** Accept or reject the suggestion the selection sits on, by a direct edit on
 *  the literal CriticMarkup (a userEvent, so the save baseline freezes). */
function resolveSuggestion(view: EditorView, accept: boolean): void {
  const { from } = view.state.selection.main;
  const change = resolveAtCursor(view.state.doc.toString(), from, accept);
  if (change) view.dispatch({ changes: change, userEvent: "input.accept", scrollIntoView: true });
  view.focus();
}

/** The suggestion span (addition/deletion/substitution) that WHOLLY contains the
 *  selection, so the toolbar only offers accept/reject when the selection is the
 *  markup itself, not markup plus surrounding text. */
function suggestionAround(text: string, from: number, to: number): CriticSpan | null {
  for (const s of criticSpans(text)) {
    if (
      (s.type === "addition" || s.type === "deletion" || s.type === "substitution") &&
      from >= s.from &&
      to <= s.to
    ) {
      return s;
    }
  }
  return null;
}

/** The comment thread that holds the whole of `from`..`to`, if one does. */
function threadAround(text: string, from: number, to: number): TextThread | null {
  const t = threadAt(textThreads(text), from);
  return t && to <= t.to ? t : null;
}

/** Whether a bare cursor at `pos` sits on markup with actions this user has: a
 *  suggestion (accept/reject need edit rights), or a comment thread (Reply is
 *  anyone's). */
function onMarkup(text: string, pos: number, canEdit: boolean): boolean {
  if (canEdit && suggestionAround(text, pos, pos)) return true;
  return threadAround(text, pos, pos) !== null;
}

/**
 * Ask for a link's address in the toolbar itself, then write `[words](address)`
 * whole. The cursor is never left inside an empty `()` to type it: Live view
 * hides a link's brackets and address, so an address typed there landed outside
 * the link. Escape, or Enter on an empty box, puts the toolbar back.
 */
function askLinkAddress(view: EditorView, dom: HTMLElement, from: number, to: number): void {
  const words = view.state.sliceDoc(from, to);
  const input = document.createElement("input");
  input.type = "url";
  input.className = "cm-sel-input";
  input.placeholder = "Link address, then Enter";
  input.setAttribute("aria-label", "Link address");
  const finish = (address: string) => {
    // A new selection redraws the toolbar, so nothing stays on the box.
    if (address && view.state.sliceDoc(from, to) === words) {
      // An address with a space must be bracketed to stay one link.
      const target = /\s/.test(address) ? `<${address}>` : address;
      const insert = `[${words}](${target})`;
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
        userEvent: "input.wrap",
        scrollIntoView: true,
      });
    } else {
      view.dispatch({ selection: { anchor: from, head: to } });
    }
    view.focus();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(input.value.trim());
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish("");
    }
  });
  dom.replaceChildren(input);
  input.focus();
}

/** The levels offered: ordinary text and 1 to 4, and in a deeper heading as far
 *  as one below it. */
function headingChoices(h: HeadingLine): number[] {
  const deepest = Math.min(6, Math.max(4, h.level + 1));
  return Array.from({ length: deepest + 1 }, (_, level) => level);
}

function buildToolbar(view: EditorView, canEdit: boolean): { dom: HTMLElement } {
  const dom = document.createElement("div");
  dom.className = "cm-sel-toolbar";
  const add = (label: string, title: string, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cm-sel-btn";
    b.textContent = label;
    b.title = title;
    // Keep the editor selection/focus when the button is pressed.
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", trustedClick(run));
    dom.appendChild(b);
  };

  const { from, to } = view.state.selection.main;
  const text = view.state.doc.toString();

  // When the selection is wholly a suggestion, edit users get accept/reject for
  // it (suggesting on top of a suggestion makes no sense, so nothing else).
  if (canEdit && suggestionAround(text, from, to)) {
    add("Accept", "Accept this suggestion", () => resolveSuggestion(view, true));
    add("Reject", "Reject this suggestion", () => resolveSuggestion(view, false));
    return { dom };
  }

  // When the selection is wholly on one comment thread (its highlight or its
  // notes), manage that thread instead of creating a new suggestion. Reply is
  // open to everyone who can see it and opens the comments panel's input
  // (`mist-reply`, with the thread's position); Resolve deletes the thread from
  // the text, so it needs edit rights.
  const thread = threadAround(text, from, to);
  if (thread) {
    add("Reply", "Reply to this comment", () =>
      window.dispatchEvent(new CustomEvent("mist-reply", { detail: thread.from })));
    if (canEdit) {
      add("Resolve", "Resolve this comment: delete it from the text", () => {
        const now = threadAround(view.state.doc.toString(), thread.from, thread.from);
        if (now) view.dispatch({ changes: resolveChange(now), userEvent: "input.comment", scrollIntoView: true });
        view.focus();
      });
    }
    return { dom };
  }

  // The line's heading level, one button each with the present one pressed. A
  // click into a heading offers only these; a selection has the rest as well.
  const heading = canEdit ? headingLineAt(view.state, from, to) : null;
  if (heading) {
    for (const level of headingChoices(heading)) {
      add(
        level ? `H${level}` : "Text",
        level ? `Make this line a level ${level} heading` : "Make this line ordinary text",
        () => setHeadingLevel(view, level),
      );
      const b = dom.lastChild as HTMLElement;
      b.classList.add("cm-sel-level");
      b.setAttribute("aria-pressed", String(level === heading.level));
    }
  }
  if (from === to) return { dom };

  // Formatting, for the people who reach for a toolbar rather than Ctrl+B. It
  // writes literal markdown (`**`, `*`, backticks, a link), which is a plain
  // edit, so it is offered only to edit-role users; a suggest-only link keeps
  // the suggestion actions below.
  if (canEdit) {
    // Each is pressed while the selected words have it, and then takes it off.
    const on = formatsAt(view.state, from, to);
    const format = (label: string, title: string, kind: Format, style?: string) => {
      add(label, on.has(kind) ? `${title}: click to remove` : title, () => {
        toggleFormat(view, kind);
        view.focus();
      });
      const b = dom.lastChild as HTMLElement;
      b.setAttribute("aria-pressed", String(on.has(kind)));
      if (style) b.style.cssText += style;
    };
    format("B", "Bold (Ctrl/Cmd+B)", "bold", "font-weight:700");
    format("I", "Italic (Ctrl/Cmd+I)", "italic", "font-style:italic");
    format("Code", "Inline code", "code");
    // Obsidian's highlight. Not CriticMarkup's `{==...==}`, which marks a span
    // for a comment; this is ordinary emphasis and stays in the document. Both
    // the editor and the preview already understood it, so only the way to
    // write one was missing.
    // A yellow underline marks it: the chip's own background is fixed (app.css).
    format("Highlight", "Highlight (Obsidian's ==like this==)", "highlight", "box-shadow:inset 0 -3px 0 #f7ed73");
    add("Link", "Make the selection a link: type or paste its address", () => {
      const { from, to } = view.state.selection.main;
      askLinkAddress(view, dom, from, to);
    });
  }

  add("Comment", "Comment on the selection", () => window.dispatchEvent(new CustomEvent("mist-comment")));
  add("Delete", "Suggest deleting the selection", () => applySuggestion(view, "delete"));
  add("Replace", "Suggest replacing the selection", () => applySuggestion(view, "replace"));
  add("Insert", "Suggest inserting after the selection", () => applySuggestion(view, "insert"));
  return { dom };
}

/**
 * The toolbar shows over any selection, and over a bare cursor that a click put
 * on a suggestion, a comment or a heading, so their actions are a click away as
 * in Docs.
 * Only a click: a cursor that typing or the arrow keys leave inside one (typing
 * a suggestion is exactly that) would keep the bar over the words being typed.
 */
export function selectionToolbar(getCanEdit: () => boolean) {
  const tooltipsFor = (state: EditorView["state"], byClick: boolean): readonly Tooltip[] => {
    // A reading view (Final or Original) is read-only: nothing to accept, reject or comment on.
    if (state.readOnly) return [];
    const sel = state.selection.main;
    if (sel.empty) {
      if (!byClick) return [];
      const inHeading = getCanEdit() && !!headingLineAt(state, sel.head)?.level;
      if (!inHeading && !onMarkup(state.doc.toString(), sel.head, getCanEdit())) return [];
    }
    return [{ pos: sel.from, above: true, arrow: false, create: (view) => buildToolbar(view, getCanEdit()) }];
  };
  const field = StateField.define<readonly Tooltip[]>({
    create: (state) => tooltipsFor(state, false),
    update(value, tr) {
      if (!tr.docChanged && tr.selection === undefined && !tr.reconfigured) return value;
      return tooltipsFor(tr.state, tr.isUserEvent("select.pointer"));
    },
    provide: (f) => showTooltip.computeN([f], (state) => state.field(f)),
  });
  return [field];
}
