import { useDocument } from "~/lib/DocumentContext";
import type { DivergeReason } from "~/lib/room-sync";

/** What happened, in the person's terms, for each reason the room asks. */
const WHAT_HAPPENED: Record<DivergeReason, string> = {
  both: "This file was changed in Drive while it was also being edited here.",
  reverted: "Drive now holds an earlier version of this file, one this document had already moved on from.",
  shrank: "The version in Drive is much shorter than the one here.",
};

/**
 * The question a Drive-bound room asks when it and Drive disagree: keep the
 * version here, or load Drive's. Until someone with the edit link answers,
 * nothing is written to Drive; either answer saves the other version alongside
 * the file first. A suggest-link visitor is told what is happening and that
 * their suggestions are safe, without the buttons: the choice overwrites a
 * version on everyone's behalf.
 */
export default function VersionChooser() {
  const { diverged, role, keepThisVersion, loadDriveVersion, drive } = useDocument();
  if (!diverged) return null;
  const n = (x: number) => x.toLocaleString("en-GB");
  const editor = role === "edit";
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm"
    >
      <p className="min-w-0 flex-1">
        <span className="font-semibold">{WHAT_HAPPENED[diverged.reason]}</span>{" "}
        {editor
          ? "Nothing is saved to Drive until you choose which version to keep; the other is saved alongside it in the same folder."
          : "Your suggestions are kept here. Someone with the edit link will choose which version to keep."}{" "}
        <span className="text-muted">
          Characters of text: {n(diverged.roomChars)} here, {n(diverged.driveChars)} in Drive.
        </span>
      </p>
      {editor && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={keepThisVersion}
            title="Writes the text here to Drive. Drive's version is saved alongside first, as a copy in the same folder."
            className="rounded-sm bg-ink px-3 py-1 font-medium text-paper hover:bg-chartreuse hover:text-[#1a1a1a]"
          >
            Keep this version
          </button>
          <button
            type="button"
            onClick={loadDriveVersion}
            title="Replaces the text here with Drive's version. The text here is saved alongside first, as a copy in the same folder."
            className="rounded-sm border border-ink px-3 py-1 font-medium hover:bg-border"
          >
            Load Drive's version
          </button>
          {drive && (
            <a
              href={`https://drive.google.com/file/d/${encodeURIComponent(drive.fileId)}/view`}
              target="_blank"
              rel="noreferrer"
              className="px-1 text-muted underline hover:text-ink"
            >
              See Drive's version
            </a>
          )}
        </div>
      )}
    </div>
  );
}
