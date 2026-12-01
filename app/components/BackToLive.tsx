/**
 * Shown when a click in Live view opened the source (Split on a desktop, Source
 * on a phone) to edit a table, card, diagram or slide: it says why the view
 * changed, and takes you back when you have finished. Both editors show it; it
 * goes as soon as the view changes again.
 */
export default function BackToLive({ split, onBack, onClose }: { split: boolean; onBack: () => void; onClose: () => void }) {
  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 border border-ink bg-paper py-1.5 pl-3 pr-1.5 text-sm"
    >
      <span>
        {split ? "Split view" : "Source view"}, to edit the markdown. Switch back to Live when you have finished.
      </span>
      <button
        type="button"
        onClick={onBack}
        title="Back to Live (Ctrl/Cmd+Alt+4)"
        className="shrink-0 cursor-pointer bg-ink px-2.5 py-1 text-xs uppercase tracking-wider text-paper hover:opacity-90"
      >
        Back to Live
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label="Dismiss"
        className="shrink-0 cursor-pointer px-1.5 text-muted hover:text-ink"
      >
        ×
      </button>
    </div>
  );
}
