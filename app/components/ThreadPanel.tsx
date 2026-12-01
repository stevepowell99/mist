import { useState, useCallback, useRef, useEffect } from "react";
import type { TextThread } from "~/lib/cm-comments";

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + "\u2026" : text;
}

interface ThreadPanelProps {
  thread: TextThread;
  active: boolean;
  onSelect: (id: string | null) => void;
  onReply: (threadId: string, text: string) => void;
  /** Deletes the thread from the text. */
  onResolve: (threadId: string) => void;
  /** Increments when the editor toolbar asks to reply here; opens the input. */
  openReplyNonce?: number;
  /** Final or Original: the thread reads, with no reply or resolve. */
  readOnly?: boolean;
  /** Resolving deletes text, so it needs the edit link, as the toolbar's does. */
  canResolve?: boolean;
}

/** One comment thread, read from the text: the words it is about, then its
 *  notes as written, each starting with its writer's name. */
export default function ThreadPanel({
  thread,
  active,
  onSelect,
  onReply,
  onResolve,
  openReplyNonce,
  readOnly = false,
  canResolve = true,
}: ThreadPanelProps) {
  const [replyText, setReplyText] = useState("");
  const [showReplyInput, setShowReplyInput] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (showReplyInput && inputRef.current) {
      inputRef.current.focus();
    }
  }, [showReplyInput]);

  // The panel tracks the editor: when this thread becomes the active one (the
  // cursor moved into its comment), bring it into view. "nearest" so a panel
  // already on screen, including one the user just clicked, does not jump.
  useEffect(() => {
    if (active) panelRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // Asked from the editor toolbar: reveal the reply input and bring it into view.
  useEffect(() => {
    if (openReplyNonce && openReplyNonce > 0) {
      setShowReplyInput(true); // eslint-disable-line react-hooks/set-state-in-effect
      panelRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [openReplyNonce]);

  const handleReplySubmit = useCallback(() => {
    if (!replyText.trim()) return;
    onReply(thread.id, replyText.trim());
    setReplyText("");
    setShowReplyInput(false);
  }, [thread.id, replyText, onReply]);

  const handleReplyKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleReplySubmit();
      } else if (e.key === "Escape") {
        setReplyText("");
        setShowReplyInput(false);
      }
    },
    [handleReplySubmit],
  );

  return (
    <div
      ref={panelRef}
      // The comments pane follows the document's scroll (docs.$id), which needs
      // each card's position in the source.
      data-pos={thread.from}
      className={`cursor-pointer p-3 ${active ? "bg-canary/15" : ""}`}
      onClick={() => onSelect(active ? null : thread.id)}
    >
      {thread.highlight && (
        <div className="cm-highlight truncate px-1 text-base">
          {truncate(thread.highlight.text, 80)}
        </div>
      )}

      <p className={`${thread.highlight ? "mt-1 " : ""}break-words text-base`}>{thread.notes[0].text}</p>

      {thread.notes.length > 1 && (
        <div className="mt-2 space-y-2 border-l border-border pl-3">
          {thread.notes.slice(1).map((n) => (
            <p key={n.from} className="break-words text-base">
              {n.text}
            </p>
          ))}
        </div>
      )}

      {/* Reply input */}
      {showReplyInput && !readOnly && (
        <div className="mt-2" onClick={(e) => e.stopPropagation()}>
          <input
            ref={inputRef}
            type="text"
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            onKeyDown={handleReplyKeyDown}
            placeholder="Reply..."
            className="w-full border border-border bg-paper px-2 py-1 outline-none focus:border-coral"
          />
        </div>
      )}

      {/* Actions */}
      {!readOnly && <div className="mt-2 flex border border-border" onClick={(e) => e.stopPropagation()}>
        <button
          onClick={() => setShowReplyInput(true)}
          className="flex-1 cursor-pointer px-2.5 py-1.5 text-sm font-medium uppercase tracking-wider text-ink transition-colors hover:bg-border"
        >
          Reply
        </button>
        {canResolve && <button
          onClick={() => onResolve(thread.id)}
          title="Delete the comment and its replies from the text"
          className="flex-1 cursor-pointer border-l border-border px-2.5 py-1.5 text-sm uppercase tracking-wider text-green-600 transition-colors hover:bg-border"
        >
          Resolve
        </button>}
      </div>}
    </div>
  );
}
