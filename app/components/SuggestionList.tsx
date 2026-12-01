import { useCallback, useEffect, useMemo, useRef } from "react";
import { revealPos } from "~/lib/cm-reveal";
import { useDocument } from "~/lib/DocumentContext";
import { trustedClick } from "~/lib/trusted-click";
import { readingNote } from "~/lib/reading";
import { listSuggestions, resolveAtCursor, resolveAll, type SuggestionItem } from "~/lib/cm-suggestion-actions";
import type { TextThread } from "~/lib/cm-comments";

/**
 * The suggested edits, listed like the comments beside them, so reviewing a
 * document is one panel: each edit shows what it removes and adds and carries
 * its own Accept/Reject, and clicking it scrolls the editor to the markup. The
 * old panel offered only "accept the suggestion at the cursor", which meant the
 * user had to find and click the edit in the text first, which nothing said.
 * Edit-link users only: accepting applies a change.
 */

const LABEL: Record<SuggestionItem["type"], string> = {
  addition: "Insert",
  deletion: "Delete",
  substitution: "Replace",
};

function truncate(text: string, max = 120): string {
  return text.length > max ? text.slice(0, max) + "…" : text;
}

/** The thread one of whose notes is `note`: the comment written alongside an edit. */
const threadWithNote = (threads: TextThread[], note: string) => threads.find((t) => t.notes.some((n) => n.text === note));

export default function SuggestionList() {
  const { view, markdown, mode, role, cursorOffset, threads, resolveThread, reading } = useDocument();
  const readOnly = reading !== "suggestions";
  const items = useMemo(() => listSuggestions(markdown), [markdown]);

  // Accept or reject, then clear up after it: the comment the reviewer wrote
  // alongside the edit is resolved with it (it exists to explain the edit, so
  // leaving it behind just means the same decision twice), and the cursor moves
  // to the next edit in the queue so a review is a run of Accept/Reject presses.
  const resolve = useCallback(
    (item: SuggestionItem, accept: boolean, index: number) => {
      if (!view) return;
      const change = resolveAtCursor(view.state.doc.toString(), item.from, accept);
      if (change) view.dispatch({ changes: change, userEvent: "input.accept" });

      if (item.commentText) {
        const thread = threadWithNote(threads, item.commentText);
        // Re-reads the live text for the thread, so it is safe after the edit above.
        if (thread) resolveThread(thread.id);
      }

      // The list has shifted up by one, so the same index IS the next edit.
      const remaining = listSuggestions(view.state.doc.toString());
      const next = remaining[Math.min(index, remaining.length - 1)];
      if (next) revealPos(view, next.from);
      view.focus();
    },
    [view, threads, resolveThread],
  );

  const all = useCallback(
    (accept: boolean) => {
      if (!view) return;
      const text = view.state.doc.toString();
      const paired = listSuggestions(text)
        .map((s) => s.commentText)
        .filter((c): c is string => !!c);
      const changes = resolveAll(text, accept);
      if (changes.length) view.dispatch({ changes, userEvent: "input.accept" });
      for (const commentText of paired) {
        const thread = threadWithNote(threads, commentText);
        if (thread) resolveThread(thread.id);
      }
      view.focus();
    },
    [view, threads, resolveThread],
  );

  const jump = useCallback(
    (item: SuggestionItem) => {
      if (!view) return;
      revealPos(view, item.from);
      view.focus();
    },
    [view],
  );

  // Accepting or rejecting applies edits, so only edit-link users see these.
  if (role !== "edit") return null;
  if (!items.length) {
    if (mode !== "suggest") return null;
    return (
      <div className="px-3 py-2 text-sm text-muted">
        Suggest mode: select text in the editor to delete, replace or insert. Your edits appear here
        for the owner to accept.
      </div>
    );
  }

  const btn =
    "flex-1 cursor-pointer border border-border px-2 py-1 text-sm uppercase tracking-wider transition-colors hover:bg-border";

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="text-sm uppercase tracking-wider text-muted">
          Edits ({items.length})
        </span>
        {!readOnly && (
          <div className="flex gap-1">
            <button onClick={trustedClick(() => all(true))} className={`${btn} text-muted`}>
              Accept all
            </button>
            <button onClick={trustedClick(() => all(false))} className={`${btn} text-muted`}>
              Reject all
            </button>
          </div>
        )}
      </div>
      {readOnly && <p className="px-3 pb-2 text-sm text-muted">{readingNote(reading)}</p>}

      {items.map((item, i) => (
        <SuggestionCard
          key={`${item.from}-${item.to}`}
          item={item}
          active={cursorOffset >= item.from && cursorOffset <= item.to}
          onJump={jump}
          onResolve={readOnly ? null : (it, accept) => resolve(it, accept, i)}
        />
      ))}
    </div>
  );
}

function SuggestionCard({
  item,
  active,
  onJump,
  onResolve,
}: {
  item: SuggestionItem;
  active: boolean;
  onJump: (item: SuggestionItem) => void;
  /** Null while the text is read as Final or Original. */
  onResolve: ((item: SuggestionItem, accept: boolean) => void) | null;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Track the editor, as the comment panels do: the edit under the cursor brings
  // itself into view.
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <div
      ref={ref}
      data-pos={item.from}
      onClick={() => onJump(item)}
      className={`cursor-pointer border-b border-border p-3 ${active ? "bg-canary/15" : ""}`}
    >
      <div className="text-sm uppercase tracking-wider text-muted">{LABEL[item.type]}</div>
      <div className="mt-1 text-base">
        {item.removed && <span className="cm-deletion">{truncate(item.removed)}</span>}
        {item.removed && item.added && " "}
        {item.added && <span className="cm-addition">{truncate(item.added)}</span>}
      </div>
      {item.commentText && (
        <p className="mt-1 border-l-2 border-border pl-2 text-base text-muted">
          {truncate(item.commentText, 240)}
        </p>
      )}
      {onResolve && <div className="mt-2 flex border border-border" onClick={(e) => e.stopPropagation()}>
        <button
          onClick={trustedClick(() => onResolve(item, true))}
          className="flex-1 cursor-pointer px-2.5 py-1.5 text-sm uppercase tracking-wider text-green-600 transition-colors hover:bg-border"
        >
          Accept
        </button>
        <button
          onClick={trustedClick(() => onResolve(item, false))}
          className="flex-1 cursor-pointer border-l border-border px-2.5 py-1.5 text-sm uppercase tracking-wider text-red-500 transition-colors hover:bg-border"
        >
          Reject
        </button>
      </div>}
    </div>
  );
}
