/**
 * Per-file UI settings (the layout you left a file in), persisted in
 * localStorage. Keyed by a STABLE file identity (the Drive file id, or the doc
 * id) so the settings stick to the file across re-imports, which mint a new mist
 * doc id each time. A `_default` entry holds the most-recently-used panel
 * toggles, which a file with no saved settings (a new one) inherits; its view
 * it does not, so a file opens in Live until it is left in another (Steve,
 * 1 December 2026). Theme and the autosave safety toggle are deliberately NOT
 * here; they stay global.
 */
import type { DocMode, DriveMeta } from "~/shared/types";
import type { CriticView } from "~/lib/critic";

export interface DocSettings {
  /** Editor width as a percentage of the split (100 = no split). */
  editorPct?: number;
  /** Whether the Preview pane is showing (with editorPct, this gives the View). */
  showPreview?: boolean;
  /** Live view: editor-only, with the markdown hidden everywhere and blocks
   *  drawn (the fourth View). */
  livePreview?: boolean;
  /** Slide preview follows the editor cursor (decks). */
  followCursor?: boolean;
  /** Editor cursor follows the deck's slide when you navigate it (decks). */
  followSlide?: boolean;
  /** Editing or suggesting (reading.ts). */
  mode?: DocMode;
  /** Reading the suggestions marked up, as Final or as Original. */
  criticView?: CriticView;
  /** Comments panel collapsed. */
  asideCollapsed?: boolean;
}

const KEY = "mistDocSettings";
const DEFAULT_ENTRY = "_default";
/** Settings a new file does not inherit: a file opens in Live, at Edit (or the
 *  link's Suggest), with its suggestions marked up, whatever the last file was
 *  left in. The view is the three layout values together. */
const FILE_ONLY: (keyof DocSettings)[] = ["mode", "criticView", "livePreview", "showPreview", "editorPct"];

/** A stable key for a file across re-imports: Drive file id, or the doc id for
 *  an unbacked doc. */
export function docFileKey(drive: DriveMeta | null, docId: string): string {
  if (drive) return `drive:${drive.fileId}`;
  return `doc:${docId}`;
}

function readAll(): Record<string, DocSettings> {
  if (typeof window === "undefined") return {};
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) || "{}");
    return v && typeof v === "object" ? (v as Record<string, DocSettings>) : {};
  } catch {
    return {};
  }
}

/** The settings for a file: its own saved set layered over the most-recent
 *  default, without the FILE_ONLY ones (a default saved before they were
 *  FILE_ONLY may still hold them). */
export function loadDocSettings(fileKey: string): DocSettings {
  const all = readAll();
  const inherited = { ...(all[DEFAULT_ENTRY] ?? {}) };
  for (const k of FILE_ONLY) delete inherited[k];
  return { ...inherited, ...(all[fileKey] ?? {}) };
}

/** Merge a change into the file's settings AND the most-recent default (all but
 *  the FILE_ONLY ones). */
export function saveDocSettings(fileKey: string, patch: DocSettings): void {
  if (typeof window === "undefined") return;
  const all = readAll();
  all[fileKey] = { ...(all[fileKey] ?? {}), ...patch };
  const shared = { ...patch };
  for (const k of FILE_ONLY) delete shared[k];
  all[DEFAULT_ENTRY] = { ...(all[DEFAULT_ENTRY] ?? {}), ...shared };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // storage unavailable; settings just won't persist this session
  }
}
