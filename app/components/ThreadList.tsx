import { useCallback } from "react";
import { useDocument } from "~/lib/DocumentContext";
import ThreadPanel from "~/components/ThreadPanel";
import { readingNote } from "~/lib/reading";

export default function ThreadList() {
  const {
    threads,
    activeThreadId,
    setActiveThreadId,
    jumpToThread,
    addReply: onReply,
    resolveThread: onResolve,
    openCommentInput: onNewComment,
    commentActive,
    replySignal,
    reading,
    role,
  } = useDocument();
  const readOnly = reading !== "suggestions";

  // Clicking a thread scrolls the editor to its markup (and selects it); clicking
  // the active one again just deselects.
  const onSelectThread = useCallback(
    (id: string | null) => {
      const thread = id ? threads.find((t) => t.id === id) : null;
      if (thread) jumpToThread(thread);
      else setActiveThreadId(null);
    },
    [threads, jumpToThread, setActiveThreadId],
  );

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="text-sm uppercase tracking-wider text-muted">
          Comments ({threads.length})
        </span>
        {!readOnly && <button
          onClick={onNewComment}
          disabled={commentActive}
          className={`px-2 py-0.5 text-sm font-medium uppercase tracking-wider transition-opacity ${
            commentActive
              ? "cursor-not-allowed border border-border text-muted opacity-50"
              : "cursor-pointer bg-canary text-[#1a1a1a] hover:opacity-85"
          }`}
          aria-label="New comment"
        >
          New
        </button>}
      </div>
      {readOnly && <p className="px-3 pb-2 text-sm text-muted">{readingNote(reading)}</p>}

      {threads.length === 0 && (
        <div className="px-3 py-6 text-center text-muted">
          No comments yet
        </div>
      )}

      {threads.map((thread) => (
        <div key={thread.id} className="border-b border-border">
          <ThreadPanel
            thread={thread}
            active={activeThreadId === thread.id}
            onSelect={onSelectThread}
            onReply={onReply}
            onResolve={onResolve}
            readOnly={readOnly}
            canResolve={role === "edit"}
            openReplyNonce={replySignal?.id === thread.id ? replySignal.n : 0}
          />
        </div>
      ))}
    </div>
  );
}
