import { useMemo } from "react";
import type { EditorView } from "@codemirror/view";
import { listSuggestions, resolveAtCursor } from "~/lib/cm-suggestion-actions";
import type { CriticView } from "~/lib/critic";
import { readingNote } from "~/lib/reading";
import { revealPos } from "~/lib/cm-reveal";
import { trustedClick } from "~/lib/trusted-click";
import ThreadPanel from "~/components/ThreadPanel";
import type { useTextThreads } from "~/lib/useTextThreads";

/**
 * The review panel: every suggested edit and every comment thread in the
 * document, both read out of the text itself (`cm-comments.ts`), as the room's
 * panels read them.
 */
export default function PlainReview({
  view,
  text,
  reading,
  comments,
  replySignal,
  onClose,
}: {
  view: EditorView | null;
  text: string;
  /** The reading view in force: under Final or Original the list reads, with
   *  no accept, reject, reply or resolve. */
  reading: CriticView;
  comments: ReturnType<typeof useTextThreads>;
  /** Bumped when the editor toolbar asks to reply to a thread. */
  replySignal: { id: string; n: number } | null;
  onClose: () => void;
}) {
  const readOnly = reading !== "suggestions";
  const edits = useMemo(() => listSuggestions(text), [text]);
  const { threads, activeThreadId, setActiveThreadId, jumpToThread, addReply, resolveThread } = comments;

  const jump = (pos: number) => {
    if (!view) return;
    revealPos(view, pos);
    view.focus();
  };

  /** Accept or reject the edit at `from`, by putting the cursor in it first. */
  const resolve = (from: number, accept: boolean) => {
    if (!view) return;
    const change = resolveAtCursor(view.state.doc.toString(), from, accept);
    if (!change) return;
    view.dispatch({
      changes: { from: change.from, to: change.to, insert: change.insert },
      userEvent: accept ? "input.accept" : "input.reject",
    });
  };

  const nothing = edits.length === 0 && threads.length === 0;

  return (
    <div className="flex h-full flex-col overflow-auto border-l border-border text-sm">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span className="text-xs uppercase tracking-wider text-muted">
          Review {nothing ? "" : `(${edits.length + threads.length})`}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto cursor-pointer text-xs uppercase tracking-wider text-muted hover:text-ink"
        >
          Close
        </button>
      </div>

      {readOnly && <p className="border-b border-border px-3 py-2 text-xs text-muted">{readingNote(reading)}</p>}

      {nothing && (
        <p className="px-3 py-4 text-xs text-muted">
          No suggestions or comments. Switch the mode to Suggesting and your edits become
          tracked changes; type a comment as {"{>>like this<<}"}.
        </p>
      )}

      {edits.map((e) => (
        <div key={`e${e.from}`} className="border-b border-border px-3 py-2">
          <button
            type="button"
            onClick={() => jump(e.from)}
            className="block w-full cursor-pointer text-left"
          >
            {e.removed && (
              <span className="block break-words text-xs text-rose-600 line-through">{e.removed}</span>
            )}
            {e.added && (
              <span className="block break-words text-xs text-emerald-700">{e.added}</span>
            )}
            {e.commentText && (
              <span className="mt-1 block break-words text-xs text-muted">{e.commentText}</span>
            )}
          </button>
          {!readOnly && <div className="mt-1 flex gap-2">
            <button
              type="button"
              onClick={trustedClick(() => resolve(e.from, true))}
              className="cursor-pointer text-xs uppercase tracking-wider text-muted hover:text-ink"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={trustedClick(() => resolve(e.from, false))}
              className="cursor-pointer text-xs uppercase tracking-wider text-muted hover:text-ink"
            >
              Reject
            </button>
          </div>}
        </div>
      ))}

      {threads.map((t) => (
        <div key={t.id} className="border-b border-border">
          <ThreadPanel
            thread={t}
            active={activeThreadId === t.id}
            onSelect={(id) => (id ? jumpToThread(t) : setActiveThreadId(null))}
            onReply={addReply}
            onResolve={resolveThread}
            readOnly={readOnly}
            openReplyNonce={replySignal?.id === t.id ? replySignal.n : 0}
          />
        </div>
      ))}
    </div>
  );
}
