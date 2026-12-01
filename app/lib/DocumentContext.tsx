import { createContext, useContext, useState, useCallback, useMemo, useEffect, useRef } from "react";
import type { EditorView } from "@codemirror/view";
import * as Y from "yjs";
import type { CapturedSelection, DocMode, DocRole, DriveMeta } from "~/shared/types";
import type { MatchedThread } from "~/lib/comment-threads";
import type { useYjsEditor } from "~/lib/useYjsEditor";
import { useTextThreads } from "~/lib/useTextThreads";
import { commentTextAt } from "~/lib/cm-comments";
import { serializeThreads, rawFrontmatter } from "~/lib/thread-serialization";
import { quickHash } from "~/shared/hash";
import type { DivergeReason } from "~/lib/room-sync";
import { useQuietPoll } from "~/lib/useQuietPoll";
import { driveAssetUrl } from "~/lib/asset-urls";
import { extractCssPaths, extractBibPaths } from "~/lib/slides-build";
import { parseCssClasses } from "~/lib/cm-classes";
import { parseBib, type BibLibrary } from "~/lib/citations";
import { hasSuggestion, type CriticView } from "~/lib/critic";
import { readingView } from "~/lib/reading";
import DECK_BASE_CSS from "~/styles/deck-base.css?raw";

// The house framework classes are always available to the `.` picker, even on a
// document with no deck `css:`, since gmist applies deck-base.css by default.
const DEFAULT_CLASSES = parseCssClasses(DECK_BASE_CSS);

export interface DocumentContextValue {
  docId: string;
  createdAt: number | null;
  yjs: ReturnType<typeof useYjsEditor>;
  /** The CodeMirror view backing the editor (Y.Text core). */
  view: EditorView | null;
  markdown: string;
  /** Editor cursor offset, for cursor-driven slide-preview sync. */
  cursorOffset: number;
  setCursor: (offset: number) => void;
  /** The document's own YAML frontmatter (theme, css, format...), held in the
   *  doc so it survives import and round-trips on commit-back. "" if none. */
  frontmatter: string;

  // Access role from the secret link; suggest-role users can never edit
  role: DocRole;
  docKey: string | null;
  suggestKey: string | null;

  // Google Drive source, if this doc was opened from Drive
  drive: DriveMeta | null;
  /** True when the doc is bound to a Drive backend and writes back */
  backed: boolean;
  /** Force an immediate write of the doc back to Drive */
  saveNow: () => void;
  /** Whether edits auto-save to the backend. A user toggle (persisted) for
   *  diagnosing sync issues; manual save (Ctrl+S / the badge) always works. */
  autoSave: boolean;
  setAutoSave: (on: boolean) => void;
  /** Whether the slide preview follows the editor cursor (a perf toggle for big
   *  decks). */
  followCursor: boolean;
  setFollowCursor: (on: boolean) => void;
  /** True when the document has edits not yet written back to its backend */
  unsaved: boolean;
  /** Set while the room and Drive disagree: the room writes nothing to Drive
   *  until someone with the edit link chooses which version to keep. */
  diverged: Divergence | null;
  /** Keep this room's version: write it to Drive, Drive's saved alongside. */
  keepThisVersion: () => void;
  /** Load Drive's version, this room's saved alongside first. */
  loadDriveVersion: () => void;
  /** Set when a choice saved a version alongside the file, naming it. */
  kept: KeptCopy | null;
  /** Dismiss the kept-copy notice. */
  clearKept: () => void;
  /** Why the last save, or the last choice, did not happen. */
  saveError: string | null;
  /** Parsed BibTeX library for citation rendering, if found in the repo */
  bibLib: BibLibrary | null;
  /** Class names from the deck's CSS, for the editor's `.`-class picker. */
  cssClasses: string[];
  /** Short-lived token for fetching private-Drive assets (slides + preview). */
  assetToken: string | null;
  /** Upload a pasted image into the doc's Drive folder; resolves to the markdown
   *  path to reference, or null if not a Drive doc / the upload failed. */
  uploadImage: (file: File) => Promise<string | null>;

  // How this person works on the text (reading.ts): their own, never shared.
  mode: DocMode;
  setMode: (mode: DocMode) => void;
  toggleMode: () => void;

  // Preview
  showPreview: boolean;
  /** The persistent preview toggle, without the transient hover-peek; this is
   *  what the per-file layout remembers. */
  previewToggled: boolean;
  togglePreview: () => void;
  setPreview: (show: boolean) => void;
  setPreviewHeld: (held: boolean) => void;

  /** How this person reads the suggestions: marked up, Final or Original. */
  criticView: CriticView;
  /** The text holds a suggestion, so Final and Original are on offer. */
  suggests: boolean;
  /** The reading view in force (`readingView`): anything but "suggestions" is
   *  read-only, and every action that would change the file refuses. */
  reading: CriticView;
  setCriticView: (view: CriticView) => void;

  // Comments
  commentActive: boolean;
  commentSelection: CapturedSelection | null;
  commentHighlight: { from: number; to: number } | null;
  openCommentInput: () => void;
  /** Open the sidebar comment input on a whole slide instead of the editor
   *  selection (Comment on this slide, over the deck). `slideStart` is the
   *  offset of the slide's first line and `label` names the slide above the
   *  input; saving writes the comment under the slide's heading
   *  (`slideCommentChange`), through the same thread path as any comment. */
  openSlideComment: (slideStart: number, label: string) => void;
  /** The label of the slide the open comment input is on, if it is on one. */
  commentSlideLabel: string | null;
  handleCommentActiveChange: (active: boolean) => void;
  /** Insert a comment (on the captured selection, or a point at the cursor). */
  insertComment: (text: string) => void;
  handleResolveAtCursor: () => void;
  handleDeleteAtCursor: () => void;

  // Threads
  threads: MatchedThread[];
  activeThreadId: string | null;
  setActiveThreadId: (id: string | null) => void;
  /** Activate a thread AND scroll the editor to its markup (the panel click). */
  jumpToThread: (thread: MatchedThread) => void;
  /** Bumped to ask a thread's panel to open its reply input (editor "Reply"). */
  replySignal: { id: string; n: number } | null;
  activeCommentRange: { from: number; to: number } | null;
  addReply: (threadId: string, text: string) => void;
  resolveThread: (threadId: string) => void;
  deleteThread: (threadId: string) => void;

  // Editor lifecycle
  handleViewReady: (view: EditorView | null) => void;
  setEditorText: (text: string) => void;
  /** Mark that the user themselves edited, so the save baseline freezes (called by
   *  the editor on a userEvent transaction and by the comment/thread actions). */
  markUserEdited: () => void;
  handleCommentClick: (commentText: string) => void;
}

/**
 * How long the editing has to stop before a live save writes to Drive.
 *
 * Five minutes. The room is the live copy: everyone in the document sees an
 * edit at once, whatever Drive holds, so the write to Drive is for the file's
 * other readers (Obsidian, a local editor, an agent), not for collaborators.
 * Those readers are served badly by a file that is rewritten every few seconds
 * while someone is mid-sentence: a read is stale within a breath and a write
 * lands in the middle of somebody's work. A working session should produce a
 * handful of Drive revisions.
 *
 * Waiting this long is only safe because leaving flushes: blurring the window
 * and hiding the tab both save at once (below), the badge saves on a click,
 * and closing with unsaved edits warns.
 */
const AUTOSAVE_DEBOUNCE_MS = 5 * 60_000;

/**
 * A save the room refused because Drive changed too pauses auto-save. The
 * common cause is transient: Google Drive for Desktop pushing a stale local
 * copy up, which goes back to our content within seconds. The room writes only
 * once Drive's body is its baseline again, so re-attempting the save clears
 * that churn with no copy and no question. Re-attempt on a widening backoff;
 * a real outside edit keeps disagreeing, and the chooser stands until someone
 * decides, so the attempts are capped rather than run forever.
 */
const DIVERGED_RETRY_BASE_MS = 8000;
const DIVERGED_RETRY_LIMIT = 5;

/** The room and Drive disagree; the room holds its writes until a choice. */
export interface Divergence {
  reason: DivergeReason;
  /** Characters in each body, so the chooser can say how they differ. */
  driveChars: number;
  roomChars: number;
}

/** A version saved alongside the file by a choice: Drive's (`drive`) when this
 *  room's was kept, this room's (`room`) when Drive's was loaded. */
export interface KeptCopy {
  side: "drive" | "room";
  name: string | null;
}

/** How often an open tab asks the room to look at Drive, widening while nothing
 *  changes. The room's own throttle (UPSTREAM_CHECK_MS in the agent) bounds the
 *  Drive calls however many tabs are open. */
const DRIVE_POLL_MS = 20_000;
const DRIVE_POLL_MAX_MS = 120_000;

// Named _DocumentContext so test helpers can provide mock values directly
export const _DocumentContext = createContext<DocumentContextValue | null>(null);

export function useDocument(): DocumentContextValue {
  const ctx = useContext(_DocumentContext);
  if (!ctx) {
    throw new Error("useDocument must be used within a DocumentProvider");
  }
  return ctx;
}

export function DocumentProvider({
  docId,
  createdAt,
  yjs,
  role = "edit",
  docKey = null,
  suggestKey = null,
  drive = null,
  initialPreview = false,
  assetToken = null,
  children,
}: {
  docId: string;
  createdAt: number | null;
  yjs: ReturnType<typeof useYjsEditor>;
  role?: DocRole;
  docKey?: string | null;
  suggestKey?: string | null;
  drive?: DriveMeta | null;
  initialPreview?: boolean;
  assetToken?: string | null;
  children: React.ReactNode;
}) {
  // A Drive backend means edits are relayed for write-back to the source file.
  const backed = !!drive;
  const [markdown, setMarkdown] = useState("");
  const [view, setView] = useState<EditorView | null>(null);
  const [cursorOffset, setCursorOffset] = useState(0);
  // Throttle cursor-offset state: every cursor move re-renders the document tree
  // and re-derives the slide it sits in, which is heavy on a large deck. Coalesce
  // to ~10/sec (trailing) so the editor stays responsive; the slide-follow lags
  // imperceptibly. The editor's own cursor is unaffected (this is only the React
  // mirror that downstream views read).
  const cursorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingCursor = useRef(0);
  const setCursor = useCallback((o: number) => {
    pendingCursor.current = o;
    if (cursorTimer.current != null) return;
    cursorTimer.current = setTimeout(() => {
      cursorTimer.current = null;
      setCursorOffset(pendingCursor.current);
    }, 90);
  }, []);

  // The editor body now carries the file's own YAML frontmatter (the Y.Text
  // core makes that safe), so derive it from the markdown. Fall back to the
  // legacy Yjs "meta" map for rooms created before this unification, so their
  // frontmatter still round-trips on save.
  const [metaFrontmatter, setMetaFrontmatter] = useState("");
  useEffect(() => {
    const meta = yjs.doc.getMap<string>("meta");
    const read = () => setMetaFrontmatter((meta.get("frontmatter") as string) ?? "");
    read();
    meta.observe(read);
    return () => meta.unobserve(read);
  }, [yjs.doc]);
  const frontmatter = useMemo(
    () => rawFrontmatter(markdown) || metaFrontmatter,
    [markdown, metaFrontmatter],
  );
  const [previewToggled, setPreviewToggled] = useState(initialPreview);
  const [previewHeld, setPreviewHeld] = useState(false);
  const [commentActive, setCommentActive] = useState(false);
  const [commentSelection, setCommentSelection] = useState<CapturedSelection | null>(null);
  const [commentHighlight, setCommentHighlight] = useState<{ from: number; to: number } | null>(null);
  // The slide a slide comment is for, held as a Yjs relative position so an
  // edit elsewhere (a collaborator typing above) cannot shift it while the
  // comment is being typed.
  const [commentSlide, setCommentSlide] = useState<{ at: Y.RelativePosition; label: string } | null>(null);
  const [ownMode, setOwnMode] = useState<DocMode>("edit");
  const [criticView, setCriticView] = useState<CriticView>("suggestions");
  // Bumped when the editor toolbar asks to reply to a thread; ThreadList passes
  // the count to the matching panel, which opens its reply input on a change.
  const [replySignal, setReplySignal] = useState<{ id: string; n: number } | null>(null);

  const showPreview = previewToggled || previewHeld;

  const {
    threads,
    createComment,
    addReply,
    resolveThread,
    deleteThread,
    resolveAtCursor,
    deleteAtCursor,
    activeThreadId,
    setActiveThreadId,
    activeRange,
    jumpToThread,
  } = useTextThreads({ doc: yjs.doc, view, text: markdown, user: yjs.user });
  const suggests = useMemo(() => hasSuggestion(markdown), [markdown]);
  const reading = readingView(criticView, suggests);
  // Final and Original change nothing: the editor is frozen (`readingExt`), and
  // the comment actions below refuse, since a thread lives outside the text.
  const readOnly = reading !== "suggestions";

  // The comments panel tracks the editor: when the cursor lands inside a comment
  // (or its highlight), that thread becomes active, and its panel scrolls itself
  // into view. Only re-evaluated when the cursor itself moves, so activating a
  // thread that has no markup left (a resolved one) is not undone by this.
  const lastCursorRef = useRef(-1);
  useEffect(() => {
    if (cursorOffset === lastCursorRef.current) return;
    lastCursorRef.current = cursorOffset;
    const commentText = commentTextAt(markdown, cursorOffset);
    const id = commentText
      ? threads.find((t) => t.commentText === commentText)?.id ?? null
      : null;
    setActiveThreadId((prev) => (prev === id ? prev : id));
  }, [cursorOffset, markdown, threads, setActiveThreadId]);

  const setMode = useCallback((m: DocMode) => setOwnMode(m), []);
  // The S chord: the other mode, back on the marked-up text.
  const toggleMode = useCallback(() => {
    if (role !== "edit") return;
    setOwnMode((m) => (m === "edit" ? "suggest" : "edit"));
    setCriticView("suggestions");
  }, [role]);

  // Hand the serialized document to the transport. For a room that relays it to
  // the agent, which writes it out on an explicit save; for a local file it IS
  // the save, and only commitNow writes.
  const sendDoc = useCallback(
    (commitNow: boolean) => {
      if (!backed) return;
      yjs.transport.send(serializeThreads(markdown, threads, frontmatter), commitNow);
    },
    [backed, yjs.transport, markdown, threads, frontmatter],
  );

  const saveNow = useCallback(() => sendDoc(true), [sendDoc]);

  // Upload a pasted image into the doc's own Drive folder; the editor inserts
  // the returned filename as a relative image. Drive docs only.
  const uploadImage = useCallback(
    async (file: File): Promise<string | null> => {
      if (!drive) return null;
      try {
        const res = await fetch(`/drive/upload?deck=${encodeURIComponent(drive.fileId)}`, {
          method: "POST",
          headers: { "Content-Type": file.type || "application/octet-stream" },
          body: file,
        });
        if (!res.ok) return null;
        const body = (await res.json()) as { path?: string };
        return body.path ?? null;
      } catch {
        return null;
      }
    },
    [drive],
  );

  // The two answers to "which version do you want to keep?". Both carry this
  // editor's full serialization, comments included, so the copy the room saves
  // alongside is the document as it is here.
  const keepThisVersion = useCallback(() => {
    if (role !== "edit") return;
    yjs.transport.keep(serializeThreads(markdown, threads, frontmatter));
  }, [role, yjs.transport, markdown, threads, frontmatter]);
  const loadDriveVersion = useCallback(() => {
    if (role !== "edit") return;
    yjs.transport.pull(serializeThreads(markdown, threads, frontmatter));
  }, [role, yjs.transport, markdown, threads, frontmatter]);

  // SAVE / DIRTY STATE MACHINE (Drive-backed docs). The badge is driven by a few
  // interacting flags; the lifecycle is:
  //   load        -> userEdited=false; the effect below baselines lastCommittedHash
  //                  to the editor's own currentHash through the sync settle. While
  //                  userEdited is false the doc reads "Synced" (a load is in sync
  //                  by definition), so there is no flash and no write.
  //   first edit  -> markUserEdited() sets userEdited=true and freezes the baseline.
  //                  unsaved = currentHash !== lastCommittedHash from here on, so
  //                  reverting an edit clears the badge.
  //   autosave    -> when unsaved (and not diverged), saveNow() relays the
  //                  content; the agent writes to Drive and broadcasts
  //                  `committed{hash}`, which sets lastCommittedHash = that hash
  //                  (it matches because the relay wrote our exact serialization).
  //   diverged    -> the room and Drive disagree; the agent writes nothing until
  //                  an edit-link user keeps this version or loads Drive's.
  //                  Autosave pauses; a capped retry clears a transient churn.
  //   in-sync     -> Drive agrees with the room again; the question goes away.
  //   kept        -> a choice saved the other version alongside, by name.
  //   save-error  -> a save or a choice did not happen; the badge says so.
  //   reloaded    -> re-arms the load state (userEdited=false, baseline cleared).
  // Content is the only truth: every comparison is on the body, never a revision id
  // or timestamp (see CLAUDE.md "content is the source of truth").
  // Track whether the shown document matches what was last saved to Drive.
  const [lastCommittedHash, setLastCommittedHash] = useState<string | null>(null);
  const [diverged, setDiverged] = useState<Divergence | null>(null);
  const [kept, setKept] = useState<KeptCopy | null>(null);
  const clearKept = useCallback(() => setKept(null), []);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Flipped on the user's first real edit (typing, or a comment/reply/resolve).
  // The ref is the synchronous guard for the baseline effect below; the state
  // gates the unsaved badge so it never shows "Saving" before this user has
  // actually changed anything (a fresh load is, by definition, in sync).
  const userEditedRef = useRef(false);
  const [userEdited, setUserEdited] = useState(false);
  const markUserEdited = useCallback(() => {
    userEditedRef.current = true;
    setUserEdited(true);
  }, []);
  const currentHash = useMemo(
    () => (backed ? quickHash(serializeThreads(markdown, threads, frontmatter)) : null),
    [backed, markdown, threads, frontmatter],
  );

  // The freshly opened content came from the backend, so it is already saved.
  // Baseline against the editor's OWN serialization (currentHash), NOT the file
  // bytes on Drive. The editor body carries no `mist:` block (threads live in a
  // map) and serializeThreads reformats the YAML, so the editor's serialization
  // and the stored file differ cosmetically even when the content is identical,
  // and comparing across the two flashed a spurious "Saving" (plus a real write)
  // on every open of a commented doc. Keep re-baselining through the post-sync
  // settle (the body, the `threads` map and the legacy `meta` map land on separate
  // ticks, and useTextThreads may auto-create thread metadata), and FREEZE on the
  // user's first edit; from then on currentHash drives the unsaved badge.
  useEffect(() => {
    if (!backed || userEditedRef.current || !yjs.synced || !markdown) return;
    if (currentHash !== lastCommittedHash) {
      setLastCommittedHash(currentHash); // eslint-disable-line react-hooks/set-state-in-effect
    }
  }, [backed, yjs.synced, markdown, currentHash, lastCommittedHash]);

  // saveNow read through a ref so the socket listener below does not re-subscribe
  // on every keystroke (saveNow changes with the content).
  const saveNowRef = useRef(saveNow);
  useEffect(() => {
    saveNowRef.current = saveNow;
  });

  // Read through a ref for the same reason as saveNow: the leave-flush listeners
  // below must not re-subscribe on every keystroke.
  const unsavedRef = useRef(false);

  // Clear the unsaved state when the agent confirms a commit.
  useEffect(() => {
    return yjs.transport.subscribe((m) => {
      {
        if (m.type === "committed" && typeof m.hash === "string") {
          // A save landed: the agent confirms the hash it wrote. This is what
          // clears the unsaved badge after a real edit; it matches the client's
          // currentHash because the relay wrote exactly the client's pending
          // serialization.
          setLastCommittedHash(m.hash);
          setDiverged(null);
          setSaveError(null);
        } else if (m.type === "diverged") {
          setDiverged({ reason: m.reason, driveChars: m.driveChars, roomChars: m.roomChars });
        } else if (m.type === "in-sync") {
          setDiverged(null);
        } else if (m.type === "kept") {
          setKept({ side: m.side, name: typeof m.name === "string" ? m.name : null });
        } else if (m.type === "save-error") {
          setSaveError(m.message);
        } else if (m.type === "reloaded") {
          // The relay refreshed the body from Drive; the new content arrives via
          // the Yjs binding. Re-arm the load-time baselining so the adopted content
          // reads as saved, and clear flags.
          userEditedRef.current = false;
          setUserEdited(false);
          setLastCommittedHash(null);
          setDiverged(null);
          setSaveError(null);
        }
      }
    });
  }, [yjs.transport]);

  // Not "unsaved" until this user has edited: a freshly loaded file is in sync, so
  // the badge stays "Synced" through the load settle instead of flashing "Saving".
  // After the first edit, the editor's own baseline (above) decides, so reverting
  // an edit still clears the badge.
  const unsaved = backed && userEdited && !!currentHash && currentHash !== lastCommittedHash;

  useEffect(() => {
    unsavedRef.current = unsaved;
  }, [unsaved]);

  // Auto-save toggle (persisted), so sync issues can be isolated by turning it
  // off. Manual save still works when off. Read after mount to avoid SSR drift.
  const [autoSave, setAutoSaveState] = useState(true);
  useEffect(() => {
    if (typeof window !== "undefined" && window.localStorage.getItem("mistAutoSave") === "off") {
      setAutoSaveState(false); // eslint-disable-line react-hooks/set-state-in-effect
    }
  }, []);
  const setAutoSave = useCallback((on: boolean) => {
    setAutoSaveState(on);
    try {
      window.localStorage.setItem("mistAutoSave", on ? "on" : "off");
    } catch {
      // storage unavailable; the toggle still applies for this session
    }
  }, []);

  // Whether the slide preview follows the editor cursor. On a large deck this
  // sync is the main per-cursor-move cost, so turning it off makes the editor
  // snappier. Persistence is per-file, handled by the layout (doc-settings).
  const [followCursor, setFollowCursor] = useState(true);

  // Live save: once the document core became a faithful Y.Text (#13), a save is
  // byte-identical, so auto-save is safe. Wait for the typing to stop, and let
  // the backend write conditionally (it refuses rather than clobbering an
  // upstream edit). A divergence pauses auto-save until someone chooses.
  useEffect(() => {
    if (!autoSave || !unsaved || diverged) return;
    const t = setTimeout(saveNow, AUTOSAVE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [autoSave, unsaved, diverged, saveNow]);

  // Notice an outside edit while the document is open, as local mode's file
  // sync does: Obsidian, an agent or Drive for Desktop changing the file is the
  // normal case. A clean room takes the change at once, so a comment or an edit
  // made later lands on the current text rather than on a copy hours old; a
  // room with edits is told to ask. Quiet while the tab is hidden, quick again
  // on focus (`useQuietPoll`).
  useQuietPoll(
    () => {
      yjs.transport.check();
      return false;
    },
    { base: DRIVE_POLL_MS, max: DRIVE_POLL_MAX_MS, enabled: backed && yjs.synced && !yjs.paused },
  );

  // Waiting for a pause is only safe if leaving flushes. Blur and hiding the tab
  // are the moments the user stops thinking about the document, and they are the
  // moments an agent is most likely to pick it up, so save on both rather than
  // letting the longer pause become a longer window in which work is unwritten.
  useEffect(() => {
    if (!autoSave) return;
    const flush = () => {
      if (unsavedRef.current) saveNowRef.current();
    };
    const onHidden = () => {
      if (document.hidden) flush();
    };
    window.addEventListener("blur", flush);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("blur", flush);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [autoSave]);

  // Clear a divergence caused by transient Drive-for-Desktop churn. While the
  // room and Drive disagree over a save of ours, re-attempt it on a widening
  // backoff: the room writes only once Drive's body is its baseline again, so
  // a churn clears itself and emits `committed` (which clears `diverged`,
  // cancelling this loop). A real outside edit keeps disagreeing, so the
  // attempts are capped and the chooser stands. saveNow is read through its
  // ref so this does not re-subscribe on every keystroke.
  const retrySave = autoSave && diverged?.reason === "both" && unsaved;
  useEffect(() => {
    if (!retrySave) return;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      attempt += 1;
      saveNowRef.current();
      if (attempt < DIVERGED_RETRY_LIMIT) timer = setTimeout(tick, DIVERGED_RETRY_BASE_MS * attempt);
    };
    timer = setTimeout(tick, DIVERGED_RETRY_BASE_MS);
    return () => clearTimeout(timer);
  }, [retrySave]);

  // Fetch and parse the Drive folder's BibTeX library once, so the `@`-citation
  // picker and rendering work. Resolved through the Drive asset proxy.
  const [bibLib, setBibLib] = useState<BibLibrary | null>(null);
  // The doc's own `bibliography:` paths (if any), so the bib is resolved directly
  // rather than folder-guessed. Re-fetch when it appears (frontmatter loads).
  const bibKey = useMemo(() => extractBibPaths(frontmatter).join("|"), [frontmatter]);
  // Class names from the deck's own CSS, for the editor's `.`-class picker.
  const [cssClasses, setCssClasses] = useState<string[]>(DEFAULT_CLASSES);
  const cssKey = useMemo(() => extractCssPaths(frontmatter).join("|"), [frontmatter]);
  useEffect(() => {
    if (!drive || !assetToken || !cssKey) return;
    const origin = window.location.origin;
    let cancelled = false;
    (async () => {
      const all = new Set<string>(DEFAULT_CLASSES);
      for (const path of cssKey.split("|")) {
        try {
          const res = await fetch(driveAssetUrl(drive, origin, path, assetToken));
          if (!res.ok) continue;
          for (const c of parseCssClasses(await res.text())) all.add(c);
        } catch {
          // a missing stylesheet just yields no classes
        }
      }
      if (!cancelled) setCssClasses([...all].sort());
    })();
    return () => {
      cancelled = true;
    };
  }, [drive, assetToken, cssKey]);
  useEffect(() => {
    if (!drive) return;
    let cancelled = false;
    (async () => {
      // Resolve the doc's `bibliography:` paths if it has them, else find a .bib
      // in the doc's folder (or assets/), walking up.
      if (!drive.folderId) return;
      const q = bibKey
        ? bibKey.split("|").filter(Boolean).map((p) => `&path=${encodeURIComponent(p)}`).join("")
        : "";
      try {
        const res = await fetch(`/drive/bib?folder=${encodeURIComponent(drive.folderId)}${q}`);
        if (res.ok && !cancelled) setBibLib(parseBib(await res.text()));
      } catch {
        // no library available
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [drive, bibKey]);

  const togglePreview = useCallback(() => {
    setPreviewToggled((v) => !v);
  }, []);

  const setPreview = useCallback((show: boolean) => {
    setPreviewToggled(show);
  }, []);

  const handleViewReady = useCallback((v: EditorView | null) => {
    setView(v);
  }, []);
  // Present unmounts the editor, which is what pushes its text here. Until it
  // is back, follow the Y.Text itself, so the deck shows others' edits and a
  // slide comment is placed against the current text. Only once an editor has
  // existed, so the first load still takes its text from the editor.
  const hadView = useRef(false);
  if (view) hadView.current = true;
  useEffect(() => {
    if (view || !hadView.current) return;
    const ytext = yjs.doc.getText("body");
    const read = () => setMarkdown(ytext.toString());
    read();
    ytext.observe(read);
    return () => ytext.unobserve(read);
  }, [view, yjs.doc]);
  // The CodeMirror editor pushes its text on every change; markdown IS the body
  // (an identity, no serialization), so save and preview read it directly.
  const setEditorText = useCallback((text: string) => setMarkdown(text), []);

  const handleCommentClick = useCallback(
    (commentText: string) => {
      const match = threads.find((t) => t.commentText === commentText);
      if (match) setActiveThreadId(activeThreadId === match.id ? null : match.id);
    },
    [threads, activeThreadId, setActiveThreadId],
  );

  const openCommentInput = useCallback(() => {
    if (readOnly) return;
    setCommentSlide(null);
    if (view) {
      const { from, to } = view.state.selection.main;
      if (to > from) {
        const text = view.state.doc.sliceString(from, to);
        setCommentSelection({ from, to, text });
        setCommentHighlight({ from, to });
      } else {
        setCommentSelection(null);
        setCommentHighlight(null);
      }
    }
    setCommentActive(true);
  }, [view, readOnly]);

  const openSlideComment = useCallback(
    (slideStart: number, label: string) => {
      if (readOnly) return;
      setCommentSlide({ at: Y.createRelativePositionFromTypeIndex(yjs.doc.getText("body"), slideStart), label });
      setCommentSelection(null);
      setCommentHighlight(null);
      setCommentActive(true);
    },
    [yjs.doc, readOnly],
  );

  // The editor selection toolbar's "Comment" posts this; open the sidebar input
  // on the live selection (same path as the header "New" button).
  useEffect(() => {
    const onComment = () => openCommentInput();
    window.addEventListener("mist-comment", onComment);
    return () => window.removeEventListener("mist-comment", onComment);
  }, [openCommentInput]);

  // The editor toolbar's "Reply" (selection over a comment) posts this: activate
  // that thread and signal its panel to open a reply input.
  useEffect(() => {
    const onReply = (e: Event) => {
      const commentText = (e as CustomEvent<string>).detail;
      const match = threads.find((t) => t.commentText === commentText);
      if (!match) return;
      setActiveThreadId(match.id);
      setReplySignal((s) => ({ id: match.id, n: (s?.n ?? 0) + 1 }));
    };
    window.addEventListener("mist-reply", onReply);
    return () => window.removeEventListener("mist-reply", onReply);
  }, [threads, setActiveThreadId]);

  // Insert a comment on the captured selection (or a point at the cursor).
  const insertComment = useCallback(
    (text: string) => {
      if (readOnly) return;
      markUserEdited();
      if (commentSlide) {
        const at = Y.createAbsolutePositionFromRelativePosition(commentSlide.at, yjs.doc);
        if (at) createComment(text, { slide: at.index });
      } else {
        createComment(text, commentSelection ? { from: commentSelection.from, to: commentSelection.to } : undefined);
      }
      setCommentActive(false);
      setCommentSelection(null);
      setCommentHighlight(null);
      setCommentSlide(null);
    },
    [createComment, commentSelection, commentSlide, yjs.doc, markUserEdited, readOnly],
  );

  // Thread-metadata edits (reply, resolve/unresolve, delete) can change only the
  // Yjs threads map without touching the editor text, so the editor's user-edit
  // signal would miss them. Mark the edit here so the save baseline freezes and
  // the change is written back.
  const addReplyEdited = useCallback(
    (threadId: string, text: string) => { if (readOnly) return; markUserEdited(); addReply(threadId, text); },
    [addReply, markUserEdited, readOnly],
  );
  const resolveThreadEdited = useCallback(
    (threadId: string) => { if (readOnly) return; markUserEdited(); resolveThread(threadId); },
    [resolveThread, markUserEdited, readOnly],
  );
  const deleteThreadEdited = useCallback(
    (threadId: string) => { if (readOnly) return; markUserEdited(); deleteThread(threadId); },
    [deleteThread, markUserEdited, readOnly],
  );

  // The editor toolbar's comment Resolve/Delete (selection over a comment) post
  // these with the comment text, so they resolve/delete the matching thread (and
  // its inline markup) by content, no reliance on cursor position.
  useEffect(() => {
    const find = (e: Event) => threads.find((t) => t.commentText === (e as CustomEvent<string>).detail);
    const onResolve = (e: Event) => { const t = find(e); if (t) resolveThreadEdited(t.id); };
    const onDelete = (e: Event) => { const t = find(e); if (t) deleteThreadEdited(t.id); };
    window.addEventListener("mist-comment-resolve", onResolve);
    window.addEventListener("mist-comment-delete", onDelete);
    return () => {
      window.removeEventListener("mist-comment-resolve", onResolve);
      window.removeEventListener("mist-comment-delete", onDelete);
    };
  }, [threads, resolveThreadEdited, deleteThreadEdited]);

  const handleCommentActiveChange = useCallback(
    (active: boolean) => {
      if (active) {
        openCommentInput();
      } else {
        setCommentActive(false);
        setCommentSelection(null);
        setCommentHighlight(null);
        setCommentSlide(null);
      }
    },
    [openCommentInput],
  );

  const handleResolveAtCursor = useCallback(() => { if (readOnly) return; markUserEdited(); resolveAtCursor(); }, [resolveAtCursor, markUserEdited, readOnly]);
  const handleDeleteAtCursor = useCallback(() => { if (readOnly) return; markUserEdited(); deleteAtCursor(); }, [deleteAtCursor, markUserEdited, readOnly]);

  // The range to tint for the active comment, derived from the live text.
  const activeCommentRange = activeRange;

  const value: DocumentContextValue = {
    docId,
    createdAt,
    yjs,
    view,
    markdown,
    cursorOffset,
    setCursor,
    frontmatter,
    role,
    docKey,
    suggestKey,
    drive,
    backed,
    saveNow,
    autoSave,
    setAutoSave,
    followCursor,
    setFollowCursor,
    unsaved,
    diverged,
    keepThisVersion,
    loadDriveVersion,
    kept,
    clearKept,
    saveError,
    bibLib,
    cssClasses,
    assetToken,
    uploadImage,
    // Suggest-role users are locked to suggest whatever they last chose
    mode: role === "suggest" ? "suggest" : ownMode,
    setMode,
    toggleMode,
    showPreview,
    previewToggled,
    togglePreview,
    setPreview,
    setPreviewHeld,
    criticView,
    setCriticView,
    suggests,
    reading,
    commentActive,
    commentSelection,
    commentHighlight,
    openCommentInput,
    openSlideComment,
    commentSlideLabel: commentSlide?.label ?? null,
    handleCommentActiveChange,
    insertComment,
    handleResolveAtCursor,
    handleDeleteAtCursor,
    threads,
    activeThreadId,
    setActiveThreadId,
    jumpToThread,
    replySignal,
    activeCommentRange,
    addReply: addReplyEdited,
    resolveThread: resolveThreadEdited,
    deleteThread: deleteThreadEdited,
    handleViewReady,
    setEditorText,
    markUserEdited,
    handleCommentClick,
  };

  return (
    <_DocumentContext.Provider value={value}>
      {children}
    </_DocumentContext.Provider>
  );
}
