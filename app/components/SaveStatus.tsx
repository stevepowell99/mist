import { useEffect } from "react";
import { useDocument } from "~/lib/DocumentContext";

/**
 * Header indicator for a Drive-bound room. Edits are live in the room at once
 * and reach Drive after a quiet spell or on leaving the tab
 * (`AUTOSAVE_DEBOUNCE_MS`), so this shows "Edited" while the room is ahead of
 * Drive and "Synced" once the room confirms the write. A click writes at once.
 * While the room and Drive disagree it says so, and the chooser under the
 * navbar (`VersionChooser`) asks which version to keep; after a choice it names
 * the copy saved alongside. A save that did not happen says so too. Also warns
 * before closing with unsaved edits.
 */
export default function SaveStatus() {
  const { backed, unsaved, diverged, saveNow, kept, clearKept, saveError } = useDocument();

  useEffect(() => {
    if (!unsaved && !diverged) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [unsaved, diverged]);

  if (!backed) return null;

  // A choice saved the other version alongside the file. Click to dismiss.
  if (kept) {
    const what = kept.side === "drive" ? "Drive's version" : "The version that was here";
    const where = kept.name ? `as "${kept.name}"` : "in the same folder";
    return (
      <SaveBadge
        state="kept"
        label="Kept a copy"
        onClick={clearKept}
        title={`${what} was saved alongside the file ${where}. Click to dismiss.`}
      />
    );
  }

  if (diverged) {
    return (
      <SaveBadge
        state="changed"
        label="Changed in Drive too"
        title="This file changed in Drive while it also changed here. Nothing is saved to Drive until someone with the edit link chooses which version to keep, under the menu bar."
      />
    );
  }

  if (saveError) {
    return (
      <SaveBadge state="error" label="Not saved" onClick={saveNow} title={`${saveError} Click to try again.`} />
    );
  }

  return unsaved ? (
    <SaveBadge
      state="saving"
      label="Edited"
      onClick={saveNow}
      title="Changes here are live for everyone in the document. They are written to Drive after five minutes without an edit, or as soon as you leave this tab. Click to save to Drive now."
    />
  ) : (
    <SaveBadge
      state="saved"
      label="Synced"
      onClick={saveNow}
      title="In sync with Drive (this copy matches the file in Drive)"
    />
  );
}

/** What a save indicator can say, in either editor. */
export type SaveState = "opening" | "saved" | "unsaved" | "saving" | "changed" | "conflict" | "kept" | "error";

/**
 * The save indicator both editors draw: the Drive editor through SaveStatus
 * above, the local editor from its own file sync. Only the look lives here; each
 * editor decides the state, the words and what a click does, because a Drive
 * room and a file on disk fail in different ways.
 */
export function SaveBadge({
  state,
  label,
  title,
  onClick,
}: {
  state: SaveState;
  label: string;
  title: string;
  onClick?: () => void;
}) {
  const look =
    state === "changed"
      ? "upstream-flash font-semibold"
      : state === "conflict" || state === "kept" || state === "error"
        ? "bg-amber-500/15 text-amber-600 hover:bg-amber-500/25"
        : state === "unsaved" || state === "saving"
          ? "text-coral hover:bg-coral/10"
          : "text-muted hover:bg-border";
  const mark =
    state === "saved" ? (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="20 6 9 17 4 12" />
      </svg>
    ) : state === "opening" ? null : (
      <span
        className={`inline-block h-2 w-2 shrink-0 rounded-full ${
          state === "changed" ? "bg-current" : state === "unsaved" || state === "saving" ? "bg-coral" : "bg-amber-500"
        }`}
      />
    );
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      title={title}
      aria-label={label}
      className={`flex h-full items-center gap-2 whitespace-nowrap px-3 text-sm uppercase tracking-wider transition-colors ${look} ${
        onClick ? "cursor-pointer" : "cursor-default"
      }`}
    >
      {mark}
      {label}
    </button>
  );
}
