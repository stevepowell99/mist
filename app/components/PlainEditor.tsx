import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Compartment, EditorState, Transaction } from "@codemirror/state";
import { EditorView, keymap, highlightActiveLine, highlightActiveLineGutter, lineNumbers } from "@codemirror/view";
import { remember, remembered, rememberedNumber } from "~/lib/remembered";
import { CRITIC_VIEWS, hasSuggestion, type CriticView } from "~/lib/critic";
import { applyChoice, frozen, modeChoice, readingExt, readingView, type ModeChoice } from "~/lib/reading";
import { useSplitDrag } from "~/lib/useSplitDrag";
import SplitGutter from "~/components/SplitGutter";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { editorMarkdown } from "~/lib/cm-markdown";
import { gotoLine, searchKeymap } from "@codemirror/search";
import { selectionHelpers } from "~/lib/cm-selection";
import { bracketMatching, codeFolding, foldGutter, foldKeymap } from "@codemirror/language";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { DEPLOYED_ORIGIN } from "~/shared/constants";
import { mistFolds } from "~/lib/cm-folding";
import { wrapKeymap } from "~/lib/cm-shortcuts";
import { criticMarkup } from "~/lib/cm-criticmarkup";
import { fencedDivStyle } from "~/lib/cm-fenced-divs";
import { bibField, citationSource, setBib } from "~/lib/cm-citations";
import { slashSource, slashWrapSelection } from "~/lib/cm-slash";
import { iconSource } from "~/lib/cm-icons";
import { classSource } from "~/lib/cm-classes";
import { parseCssClasses } from "~/lib/cm-classes";
import DECK_BASE_CSS from "~/styles/deck-base.css?raw";
import { suggestMode } from "~/lib/cm-suggest";
import { selectionToolbar } from "~/lib/cm-selection-toolbar";
import { wordCount } from "~/lib/cm-word-count";
import { useTextThreads } from "~/lib/useTextThreads";
import { commentName, useUserIdentity } from "~/lib/useUserIdentity";
import NamePrompt from "~/components/NamePrompt";
import { wrapOnSelection } from "~/lib/cm-shortcuts";
import PlainReview from "~/components/PlainReview";
import HelperPanel from "~/components/HelperPanel";
import { helperMarksExtension } from "~/lib/cm-helper-marks";
import CommentBox from "~/components/CommentBox";
import { markdownLineStyle } from "~/lib/cm-markdown-style";
import PlainPreview from "~/components/PlainPreview";
import SlidesView, { isSlideDeck } from "~/components/SlidesView";
import { deckIndexForOffset } from "~/lib/slide-cursor";
import PresentLayer from "~/components/PresentLayer";
import { usePresent } from "~/lib/usePresent";
import { ToolbarButton, viewButtons, viewFor } from "~/components/Toolbar";
import DocNavbar from "~/components/DocNavbar";
import HelpPanel from "~/components/HelpPanel";
import { SaveBadge } from "~/components/SaveStatus";
import { idToPath } from "~/lib/localfs-ids";
import { chordKeys, useChords } from "~/lib/chord";
import CommitButton from "~/components/CommitButton";
import OutlinePanel from "~/components/OutlinePanel";
import { assetsChanged, livePreview } from "~/lib/cm-live-preview";
import { resolveAssetSrc, type AssetCtx } from "~/lib/asset-urls";
import { handleImagePaste, uploadImageFile } from "~/lib/image-paste";
import { parseBib, type BibLibrary } from "~/lib/citations";
import { deckLiveCss, extractBibPaths } from "~/lib/slides-build";
import { useFileSync, type FileSyncBuffer, type RecoveryCopy } from "~/lib/useFileSync";
import { rawFrontmatter } from "~/lib/thread-serialization";
import { liveThemeCss } from "~/lib/themes";
import BackToLive from "~/components/BackToLive";
import { useOutlineOpen } from "~/lib/outline-open";
import type { DocMode, DriveMeta } from "~/shared/types";

/**
 * A local file, edited.
 *
 * There is no document here that the editor owns. There is a file, and a buffer
 * in this tab that is a view of it. Everything below follows from that, and it
 * is the whole of the design:
 *
 *  - Save about a second after the typing stops. Saving quickly is what makes
 *    live updating work: the buffer is clean almost all the time, so a change
 *    arriving from elsewhere can be taken silently, with nothing local to weigh
 *    it against. A long interval keeps the buffer dirty and turns every outside
 *    edit into a question.
 *  - Write back the bytes that were read, changed only where the user typed.
 *    Nothing is normalised on the way to disk.
 *  - Poll the file. Clean buffer, take the new version and keep the cursor.
 *    Dirty buffer, say so and let the user choose.
 *  - Never resolve a real clash. Refuse the write, keep a copy, ask.
 */
/**
 * The live layer: the decorations that hide the marks, and the class that
 * typesets what is left.
 *
 * All three, always, together. The decorations alone hide nothing visible and
 * read as plain source; the typography alone leaves every hash and asterisk in
 * place. Each was shipped on its own before this comment existed. The typography lives in `.live-preview` in app.css, and per the
 * repo's own invariant a view-wide class has to ride in `editorAttributes`,
 * never on the DOM node, because CodeMirror rewrites that attribute whenever it
 * takes focus.
 *
 * `resolveSrc` must not throw. A decoration plugin that throws is dropped by
 * CodeMirror without a word, and dropping this one brings back every `#` and
 * `**` in the document at once. It was passed a null context here, which threw
 * on any relative image path and left absolute ones working, so the whole live
 * layer collapsed on some documents and not others.
 */
function liveLayer(
  resolveSrc: (src: string) => string,
  openSource: (pos: number) => void,
  getMode: () => string,
) {
  return [
    // The text is a comment's only copy here, so its words stay on the page.
    livePreview({ resolveSrc, openSource, getMode, inlineComments: true }),
    // Both classes, because they do different halves of the job: live-preview
    // sets the typography, clean-view hides the delimiters. Only the first is
    // what shipped, which gave headings at heading size with their hashes still
    // in front of them.
    EditorView.editorAttributes.of({ class: "live-preview clean-view" }),
  ];
}

type Status = "loading" | "clean" | "dirty" | "saving" | "conflict" | "error";

type View = "live" | "editor" | "split" | "preview";

/**
 * The view and the contents panel are how this person likes to work, not
 * anything about the document, so they are remembered per browser rather than
 * written into the file. Reading happens after mount: the server renders the
 * default, and a value read during render would not match it.
 */
const VIEW_KEY = "gmist.plain.view";
const REVIEW_KEY = "gmist.plain.review";
const HELPER_KEY = "gmist.plain.helper";
/** Edit or Suggest, and the suggestions read marked up, as Final or as Original
 *  (reading.ts). Kept per file (each key ends with the file's id), so a new file
 *  opens at Edit with its suggestions marked up. */
const MODE_KEY = "gmist.plain.mode";
const CRITIC_VIEW_KEY = "gmist.plain.criticView";
/** The editor's share of the split, in percent, kept within SPLIT_MIN..SPLIT_MAX. */
const SPLIT_KEY = "gmist.plain.split";
const SPLIT_MIN = 20;
const SPLIT_MAX = 80;

/** The class names the deck stylesheet defines, for the `.`-picker. */
const CSS_CLASSES = parseCssClasses(DECK_BASE_CSS);

export default function PlainEditor({
  fileId,
  name,
  folderId,
  assetToken,
}: {
  fileId: string;
  name: string;
  folderId?: string;
  assetToken: string | null;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  /** The file's content, from the moment it is read until the editor exists to
   *  hold it. The sync layer reads the file before there is anywhere to put it,
   *  because the editor is built around what it finds. */
  const initial = useRef<string | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  /** The file has moved under us and the buffer is frozen. Read by the toolbar
   *  and the comment action, which must not re-subscribe when it changes. */
  const conflicted = useRef(false);
  /** Holds the conflict's freeze (`frozen`), so a conflict holds the buffer in place. */
  const editable = useRef(new Compartment());
  const [note, setNote] = useState<string | null>(null);
  /** The comment being typed: the range it is about, and where to float the box. */
  const [commentAt, setCommentAt] = useState<
    { from: number; to: number; selected: string; x: number; y: number } | null
  >(null);
  // Live is the default for prose: the document typeset in place, which is what
  // you want when writing. The three-pane arrangement earns its keep for a deck,
  // where the slide and its source are different things.
  const [layout, setLayout] = useState<View>("live");
  /** Set the view AND remember it. One place, so the header pills and the
   *  Ctrl/Cmd+Alt+1..4 chords cannot persist differently. */
  /** The view a click in Live opened, while it stays open (`BackToLive`). */
  const [liveReturn, setLiveReturn] = useState<View | null>(null);
  const setLayoutPersist = useCallback(
    (v: View) => {
      remember(`${VIEW_KEY}:${fileId}`, v);
      setLayout(v);
      setLiveReturn(null);
    },
    [fileId],
  );
  /** The same value, readable at the moment the editor is built. The editor is
   *  created after a fetch, so the remembered view has long since been restored
   *  by then, but the creation effect cannot see the state it landed in. */
  const layoutRef = useRef<View>("live");
  /** Split view: the editor's width, dragged on the divider and remembered per browser. */
  const [splitPct, setSplitPct] = useState(50);
  const splitRef = useRef<HTMLDivElement | null>(null);
  const setSplitClamped = useCallback((p: number) => setSplitPct(Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, p))), []);
  const startSplitDrag = useSplitDrag(splitRef, setSplitClamped);
  // Debounced: a drag changes the width every frame.
  useEffect(() => {
    const t = setTimeout(() => remember(SPLIT_KEY, String(Math.round(splitPct))), 300);
    return () => clearTimeout(t);
  }, [splitPct]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [helperOpen, setHelperOpen] = useState(false);
  const toggleHelper = useCallback(
    () =>
      setHelperOpen((o) => {
        remember(HELPER_KEY, o ? "no" : "yes");
        return !o;
      }),
    [],
  );
  /** Suggesting turns every edit into CriticMarkup instead of applying it. It is
   *  a mode of typing, not of storage: the marks are characters in the file. */
  const [mode, setMode] = useState<DocMode>("edit");
  const modeRef = useRef<DocMode>("edit");
  const [criticView, setCriticView] = useState<CriticView>("suggestions");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the server has no localStorage, so this corrects the default after mount, per file.
    setMode(remembered(`${MODE_KEY}:${fileId}`, ["edit", "suggest"] as const, "edit"));
    setCriticView(remembered(`${CRITIC_VIEW_KEY}:${fileId}`, CRITIC_VIEWS, "suggestions"));
  }, [fileId]);
  const choose = useCallback(
    (c: ModeChoice) => {
      const next = applyChoice(c);
      if (next.mode) {
        setMode(next.mode);
        remember(`${MODE_KEY}:${fileId}`, next.mode);
      }
      setCriticView(next.view);
      remember(`${CRITIC_VIEW_KEY}:${fileId}`, next.view);
    },
    [fileId],
  );
  /** Final or Original freezes the buffer, like a conflict, by its own compartment. */
  const readingComp = useRef(new Compartment());
  /** So the outline can move the cursor and the live layer can be reconfigured. */
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  /** The document text, mirrored into React so the preview can render it. The
   *  editor remains the owner; this is a copy for display, never a second
   *  source of truth. */
  const [text, setText] = useState("");
  // Comment threads, read from the text as the room reads them. A note starts
  // with its writer's name once they have chosen one.
  const identity = useUserIdentity();
  const comments = useTextThreads({ view: editorView, text, author: commentName(identity.user, identity.named) });
  const { createComment, setActiveThreadId, threadAtPos } = comments;
  // Bumped when the editor toolbar asks to reply to a thread: the review panel
  // opens, and that thread's reply input with it.
  const [replySignal, setReplySignal] = useState<{ id: string; n: number } | null>(null);
  useEffect(() => {
    const onReply = (e: Event) => {
      const t = threadAtPos((e as CustomEvent<number>).detail);
      if (!t) return;
      setActiveThreadId(t.id);
      setReviewOpen(true);
      setReplySignal((s) => ({ id: t.id, n: (s?.n ?? 0) + 1 }));
    };
    window.addEventListener("mist-reply", onReply);
    return () => window.removeEventListener("mist-reply", onReply);
  }, [threadAtPos, setActiveThreadId]);
  /** A deck is the same document with a different preview: the source is
   *  markdown either way, and the editor does not change. */
  const deck = useMemo(() => isSlideDeck(text), [text]);
  /** The view shown: the one chosen, except that a document has no Deck view
   *  of its own, so a remembered one shows as Live. */
  const shown = viewFor(layout, deck);
  const { open: outlineOpen, setOpen: setOutlineOpen, toggle: toggleOutline } = useOutlineOpen(text, deck);
  const suggests = useMemo(() => hasSuggestion(text), [text]);
  const reading = readingView(criticView, suggests);
  const readingRef = useRef<CriticView>("suggestions");
  useEffect(() => {
    readingRef.current = reading;
    editorView?.dispatch({ effects: readingComp.current.reconfigure(readingExt(reading)) });
  }, [editorView, reading]);
  /** Where the cursor is, so a deck can show the slide being written. */
  const [cursorOffset, setCursorOffset] = useState(0);
  /** The slide the deck last reported, which is what Present's notes follow. */
  const [deckSlide, setDeckSlide] = useState<number | null>(null);
  const [bibLib, setBibLib] = useState<BibLibrary | null>(null);
  /** Spellcheck language, from a `lang:` in the frontmatter. British by default,
   *  which is the house style. */
  const langRef = useRef("en-GB");
  const bibRef = useRef<BibLibrary | null>(null);
  /** Live typesetting, on or off, without rebuilding the editor. */
  const liveOn = useRef(new Compartment());

  /**
   * An image's src, as a URL the browser can fetch.
   *
   * Read through a ref at decoration time, the way the Drive editor does, so a
   * change of folder does not rebuild the editor. It is the same context the
   * preview beside it uses, so the two agree on every image.
   */
  const assetCtx = useRef<AssetCtx>({ drive: null, origin: "", driveToken: "" });
  useEffect(() => {
    assetCtx.current = {
      drive: folderId ? ({ fileId, name, folderId } as DriveMeta) : null,
      origin: typeof window === "undefined" ? "" : window.location.origin,
      driveToken: folderId ? assetToken ?? "" : "",
    };
    // Live's drawn slides and tables resolve their images once: redraw them.
    view.current?.dispatch({ effects: assetsChanged.of(null) });
  }, [fileId, name, folderId, assetToken]);
  const resolveSrc = useCallback((src: string) => resolveAssetSrc(src, assetCtx.current), []);
  // A pasted picture goes into an `img/` folder beside the file (`image-paste.ts`).
  // Any edit not marked remote counts as the user's here, so the inserted line
  // saves without the Drive editor's `markEdited`.
  const uploadRef = useRef<((file: File) => Promise<string | null>) | undefined>(undefined);
  useEffect(() => {
    uploadRef.current = folderId ? (file: File) => uploadImageFile(fileId, file) : undefined;
  }, [fileId, folderId]);

  // Citations. The route resolves the document's `bibliography:` paths if it has
  // them (including an absolute or ~ path, the only way to reach a library that
  // is not an ancestor of the file), else walks up the folders for a `.bib`.
  const frontmatter = useMemo(() => rawFrontmatter(text), [text]);
  // A document's page is its Live view, so Live wears the document's theme; a
  // deck's cards wear the deck's theme and its own `<style>` blocks.
  const liveTheme = useMemo(() => (deck ? deckLiveCss(text) : liveThemeCss(frontmatter)), [deck, text, frontmatter]);
  useEffect(() => {
    const m = /^\s*lang(?:uage)?:\s*(.+)$/m.exec(frontmatter);
    langRef.current = m ? m[1].trim().replace(/^["']|["']$/g, "") : "en-GB";
  }, [frontmatter]);

  const bibPaths = useMemo(() => extractBibPaths(frontmatter).join("|"), [frontmatter]);
  useEffect(() => {
    let stopped = false;
    void (async () => {
      if (!folderId) {
        setBibLib(null);
        return;
      }
      const q = new URLSearchParams({ folder: folderId });
      for (const path of bibPaths.split("|").filter(Boolean)) q.append("path", path);
      try {
        const res = await fetch(`/drive/bib?${q}`);
        if (!res.ok || stopped) return;
        const raw = await res.text();
        if (!stopped) setBibLib(raw.trim() ? parseBib(raw) : null);
      } catch {
        // no library is a normal state, not an error
      }
    })();
    return () => {
      stopped = true;
    };
  }, [folderId, bibPaths]);

  // The library lives in the editor state (`bibField`), so it arrives as a
  // transaction and the live layer redraws its citations, inline and on slides,
  // without a rebuild. The ref seeds the field if the editor is built later.
  useEffect(() => {
    bibRef.current = bibLib;
    const v = view.current;
    if (v && v.state.field(bibField, false) !== bibLib) v.dispatch({ effects: setBib.of(bibLib) });
  }, [bibLib]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  /**
   * The toolbar's Comment button, and Ctrl/Cmd+Alt+M.
   *
   * A comment is `{>>note<<}` written into the document, wrapping the selection
   * in `{==…==}` when there is one, so the note is anchored by the words it is
   * about rather than by an offset that the next edit invalidates.
   */
  useEffect(() => {
    const onComment = () => {
      const v = view.current;
      // Frozen by a conflict, or by Final or Original: nothing to write a comment into.
      if (!v || v.state.readOnly) return;
      const { from, to } = v.state.selection.main;
      const c = v.coordsAtPos(to) ?? v.coordsAtPos(from);
      setCommentAt({ from, to, selected: v.state.sliceDoc(from, to), x: c?.left ?? 0, y: c?.bottom ?? 0 });
    };
    window.addEventListener("mist-comment", onComment);
    return () => window.removeEventListener("mist-comment", onComment);
  }, []);

  const saveComment = (note: string) => {
    const v = view.current;
    const at = commentAt;
    setCommentAt(null);
    if (!v || !at || v.state.readOnly) return;
    // The file can move while the box is open; if the words are no longer where
    // they were, comment at the cursor rather than on the wrong text.
    let { from, to } = at;
    if (to > v.state.doc.length || v.state.sliceDoc(from, to) !== at.selected) {
      ({ from, to } = v.state.selection.main);
    }
    createComment(note, { from, to });
  };

  // Restore the remembered view and panel once, on the client. The server has
  // no localStorage, so this is a deliberate post-mount correction rather than
  // state that could have been initialised.
  // The view is the file's own (Steve, 1 December 2026): Live until this file is
  // left in another, never the view some other file was left in.
  useEffect(() => {
    const view = remembered(`${VIEW_KEY}:${fileId}`, ["live", "editor", "split", "preview"] as const, "live");
    layoutRef.current = view;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the server has no localStorage, so it rendered the default; this is a correction after mount, not state that could have been initialised.
    setLayout(view);
  }, [fileId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- as above: a correction after mount.
    setReviewOpen(remembered(REVIEW_KEY, ["yes", "no"] as const, "no") === "yes");
    setHelperOpen(remembered(HELPER_KEY, ["yes", "no"] as const, "no") === "yes");
    setSplitPct(rememberedNumber(SPLIT_KEY, SPLIT_MIN, SPLIT_MAX, 50));
  }, []);

  /** A click on a drawn block in Live view asks for its source: Split, with the
   *  cursor put at the block once Live view is off (the effect below). */
  const pendingSource = useRef<number | null>(null);
  const openSource = useCallback(
    (pos: number) => {
      pendingSource.current = pos;
      // A visit from Live, not a layout to remember: the file still opens in Live.
      setLayout("split");
      setLiveReturn("split");
    },
    [],
  );
  const liveLayerHere = useCallback(
    () => liveLayer(resolveSrc, openSource, () => modeRef.current),
    [resolveSrc, openSource],
  );

  useEffect(() => {
    layoutRef.current = shown;
    const v = view.current;
    v?.dispatch({
      effects: liveOn.current.reconfigure(shown === "live" ? liveLayerHere() : []),
    });
    const pos = pendingSource.current;
    if (v && shown !== "live" && pos !== null) {
      pendingSource.current = null;
      const at = Math.min(pos, v.state.doc.length);
      v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
      v.focus();
    }
  }, [shown, liveLayerHere]);

  /** Replace only the span that differs, so the cursor and the scroll position
   *  survive an outside edit that did not touch the line being worked on. */
  const adopt = useCallback((text: string) => {
    const v = view.current;
    if (!v) return;
    const current = v.state.doc.toString();
    if (current === text) return;
    let head = 0;
    const max = Math.min(current.length, text.length);
    while (head < max && current[head] === text[head]) head++;
    let tail = 0;
    while (tail < max - head && current[current.length - 1 - tail] === text[text.length - 1 - tail]) {
      tail++;
    }
    v.dispatch({
      changes: {
        from: head,
        to: current.length - tail,
        insert: text.slice(head, text.length - tail),
      },
      // Not a user edit, so it must not mark the buffer dirty or start a save.
      annotations: Transaction.remote.of(true),
    });
    setText(text);
  }, []);

  /**
   * A CodeMirror document, in the terms the sync layer asks for.
   *
   * The simpler of the two buffers: what is on screen is the file, so nothing is
   * normalised on the way in or out. The one wrinkle is that the file is read
   * before the editor exists, because the editor is built around what it finds,
   * so the first content waits in a ref until there is a view to put it in.
   */
  const buffer = useMemo<FileSyncBuffer>(
    () => ({
      normalise: (text) => text,
      held: () => view.current?.state.doc.toString() ?? initial.current,
      put(text, first) {
        if (first || !view.current) initial.current = text;
        else adopt(text);
      },
      serialise: () => view.current?.state.doc.toString() ?? null,
    }),
    [adopt],
  );

  const raiseConflictRef = useRef<(why: string) => void>(() => {});
  /** The typing signal and the explicit save, read at edit time so a new
   *  callback identity does not tear down and rebuild the editor. */
  const touchedRef = useRef<() => void>(() => {});
  const saveNowRef = useRef<() => void>(() => {});

  const sync = useFileSync(fileId, buffer, {
    onAdopted: (text) => {
      setText(text);
      setStatus("clean");
    },
    onOffered: (why) =>
      raiseConflictRef.current(
        why === "dirty"
          ? "The file changed on disk while you were typing."
          : why === "reverted"
            ? "Something put the file back to a version you have already seen."
            : "Something rewrote the file on disk and it is shorter than what you have.",
      ),
    onConflict: () => raiseConflictRef.current("The file changed on disk while you were typing."),
    onSaved: () => {
      setStatus("clean");
      setNote(null);
    },
    onError: (message) => {
      setStatus("error");
      setNote(message);
    },
  });

  /** Another window has this file, so this one reads nothing and writes nothing. */
  const alreadyOpen = sync.alreadyOpen;

  const folderLabel = useMemo(() => folderTrail(fileId), [fileId]);
  const slideProps = {
    markdown: text,
    drive: folderId ? ({ fileId, name, folderId } as DriveMeta) : null,
    assetToken,
    frontmatter,
    cursorOffset,
    followCursor: true,
    bibLib,
    followDeck: () => view.current,
  };

  /** Present: the deck fills this window and the notes get one of their own. */
  const present = usePresent(deck);
  const presenting = present.presenting;
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { type?: string; h?: number } | null;
      if (d?.type === "mist-slide" && typeof d.h === "number") setDeckSlide(d.h);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  const presentSlide = useMemo(
    () => deckSlide ?? (deck ? deckIndexForOffset(text, cursorOffset) : 0),
    [deckSlide, deck, text, cursorOffset],
  );

  /**
   * Print: a deck's slides or a document's A4 pages, in a print page of their
   * own, where the browser's Save as PDF makes the file. Local gmist has no
   * headless browser to make it on the server (its BROWSER binding answers "Not
   * implemented"). The page reads the file, not this buffer, so anything unsaved
   * is written first, a local write short enough to stay inside the click's
   * popup allowance. The tab must open straight onto the print URL: TagFox's
   * gmist window recognises a deck print by the URL a new window opens with,
   * refuses the window and saves the PDF beside the file itself. A refused window
   * is indistinguishable from a blocked popup here, so there is no same-tab
   * fallback, which would send the editor to the print view behind TagFox's back.
   */
  const print = useCallback(async () => {
    const url = deck ? `/slides/${fileId}?print-pdf&combine-fragments` : `/print/${fileId}?autoprint`;
    if (status === "dirty") await sync.save();
    window.open(url, "_blank");
  }, [deck, fileId, status, sync]);

  // The deck runtime intercepts Ctrl/Cmd+P inside its iframe and posts this, so
  // the sandboxed iframe is never printed. (Its F and Esc go to usePresent.)
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "mist-print") void print();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [print]);

  // Ctrl/Cmd+P prints through the print page, not the editor around it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "p" || e.key === "P") && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        void print();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [print]);

  /**
   * The same chords as the Drive editor, in the same registry (app/lib/chord.ts),
   * because the two are meant to be one app and a shortcut that works in one and
   * not the other is just a trap. Local has no folder sidebar, split nudge or
   * deck-to-editor jump, so G stays CodeMirror's go-to-line. The Help panel lists
   * whatever is registered.
   */
  useChords([
    {
      key: "s",
      label: "Switch between editing and suggesting",
      group: "view",
      run: () => choose(modeRef.current === "edit" ? "suggest" : "edit"),
    },
    ...viewButtons(deck).map((b) => ({ key: b.chord, label: b.label, group: "view" as const, run: () => setLayoutPersist(b.view) })),
    ...(deck
      ? [
          {
            key: "p",
            label: "Present: the deck fills the window, notes in a floating window",
            group: "view" as const,
            run: () => (present.presenting ? present.exit() : present.enter()),
          },
          {
            key: "n",
            label: "Present: speaker notes window (notes, next slide, timer)",
            group: "view" as const,
            run: () => present.presenting && present.toggleNotes(),
          },
        ]
      : []),
    {
      key: "d",
      label: "Outline / slide list",
      group: "panels",
      run: toggleOutline,
    },
    {
      key: "c",
      label: "Comments panel",
      group: "panels",
      run: () => setReviewOpen((v) => { remember(REVIEW_KEY, v ? "no" : "yes"); return !v; }),
    },
    {
      key: "h",
      label: "Helper: ask Claude about this document, or to change it",
      group: "panels",
      run: toggleHelper,
    },
    {
      key: "m",
      label: "Comment on the selection, or a point note at the cursor",
      group: "editor",
      deck: false,
      run: () => { window.dispatchEvent(new CustomEvent("mist-comment")); },
    },
    {
      key: "g",
      label: "Go to line",
      group: "editor",
      deck: false,
      fallback: true,
      run: () => (view.current ? gotoLine(view.current) : false),
    },
  ]);

  /**
   * The file moved under us, and taking the change would lose something.
   *
   * Stop saving, because every attempt would be refused and retrying only hides
   * the real problem. That leaves the buffer as the only copy of what is here,
   * which is exactly the state a crashed tab loses, so write it beside the
   * document straight away. The user then chooses, with nothing at risk either
   * way.
   */
  const raiseConflict = useCallback(
    async (why: string) => {
      if (conflicted.current) return;
      conflicted.current = true;
      sync.halt();
      setStatus("conflict");
      setNote(why);
      // Freeze the buffer. Carrying on typing into something that cannot be
      // saved only builds up work that will have to be merged by hand later, and
      // the copy written below means nothing typed so far is at risk.
      view.current?.dispatch({
        effects: editable.current.reconfigure(frozen()),
      });
      const saved = await sync.saveRecovery();
      if (saved) setNote(`${why} Your version is safe in "${saved}".`);
    },
    [sync],
  );

  useEffect(() => {
    raiseConflictRef.current = (why: string) => void raiseConflict(why);
    touchedRef.current = sync.touched;
    saveNowRef.current = () => sync.save();
  });


  // Build the editor once the file has been read, around what it found. The
  // reading, the polling and the saving are all the sync layer's; this effect
  // owns the view and nothing else.
  useEffect(() => {
    if (!sync.ready || view.current || !host.current || initial.current === null) return;
    const first = initial.current;
    {
      {
        const state = EditorState.create({
          doc: first,
          extensions: [
            lineNumbers(),
            history(),
            selectionHelpers,
            highlightActiveLine(),
            highlightActiveLineGutter(),
            editorMarkdown({ codeLanguages: [] }),
            markdownLineStyle,
            EditorView.lineWrapping,
            // Browser spellcheck, in the document's own language if it names one.
            EditorView.contentAttributes.of({
              spellcheck: "true",
              autocorrect: "off",
              autocapitalize: "off",
              lang: langRef.current,
            }),
            readingComp.current.of(readingExt(readingRef.current)),
            editable.current.of([]),
            // The document typeset where you type it. Marks stay in the text and
            // are hidden by decorations, so nothing about the file changes. It
            // is only on for the Live view: built unconditionally, a remembered
            // Editor view opened typeset anyway, because the effect that turns
            // it off had already run and found no editor to reconfigure.
            bibField.init(() => bibRef.current),
            liveOn.current.of(layoutRef.current === "live" ? liveLayerHere() : []),
            bracketMatching(),
            closeBrackets(),
            codeFolding(),
            foldGutter(),
            mistFolds,
            criticMarkup,
            fencedDivStyle,
            // What the helper changed: highlighted for a moment, kept for its Undo.
            helperMarksExtension,
            autocompletion({
              override: [
                slashSource(),
                citationSource(),
                classSource(() => CSS_CLASSES),
                iconSource(),
              ],
              icons: false,
            }),
            wrapKeymap,
            wrapOnSelection,
            // Typing "/" over a selection wraps it as a styled span/div; with no
            // selection it falls through to the slash-command menu.
            slashWrapSelection,
            suggestMode(() => modeRef.current),
            // The floating bar on a selection: Comment, and the three tracked
            // changes. All four write CriticMarkup into the text, so none of
            // them needs anything stored anywhere.
            selectionToolbar(() => !conflicted.current),
            // Comments here are the text and nothing else, so no view may hide
            // one: this class keeps them on screen, set off as notes (app.css).
            EditorView.editorAttributes.of({ class: "inline-comments" }),
            wordCount,
            // Registered Ctrl/Cmd+Alt chords (M comments), ahead of the keymaps below.
            chordKeys,
            keymap.of([
              {
                key: "Mod-s",
                run: () => {
                  saveNowRef.current();
                  return true;
                },
              },
              ...closeBracketsKeymap,
              ...completionKeymap,
              ...foldKeymap,
              ...defaultKeymap,
              ...historyKeymap,
              ...searchKeymap,
              indentWithTab,
            ]),
            EditorView.domEventHandlers({ paste: (e, v) => handleImagePaste(e, v, uploadRef.current) }),
            EditorView.updateListener.of((u) => {
              if (u.selectionSet && !u.docChanged) setCursorOffset(u.state.selection.main.head);
              if (!u.docChanged) return;
              setText(u.state.doc.toString());
              setCursorOffset(u.state.selection.main.head);
              const fromUser = u.transactions.some((tr) => !tr.annotation(Transaction.remote));
              if (!fromUser) return;
              if (conflicted.current) return; // the user has a choice to make first
              setStatus("dirty");
              touchedRef.current();
            }),
          ],
        });
        view.current = new EditorView({ state, parent: host.current });
        setEditorView(view.current);
        setText(first);
        setStatus("clean");
      }
    }

    return () => {
      // Hand the buffer back to the ref the editor is built from, so a rebuild
      // starts from what is on screen rather than from what the file held when
      // it was first read.
      if (view.current) initial.current = view.current.state.doc.toString();
      view.current?.destroy();
      view.current = null;
      setEditorView(null);
    };
  }, [sync.ready, liveLayerHere]);

  /** Take the version on disk, keeping a copy of this buffer first. */
  const takeDisk = useCallback(async () => {
    if (!view.current) return;
    // Names the copy the conflict already wrote, rather than writing another.
    const saved = await sync.saveRecovery();
    await sync.takeDisk();
    conflicted.current = false;
    view.current?.dispatch({
      effects: editable.current.reconfigure([]),
    });
    setNote(saved ? `Loaded the file from disk. Your version is safe in "${saved}".` : "Loaded the file from disk.");
  }, [sync]);

  /** Move the recovery copies the file now holds exactly to `.gmist-trash`. */
  const binSettled = useCallback(async () => {
    const r = await sync.binSettled();
    if (!r) {
      setNote("Could not move the old copies to .gmist-trash; they are still beside the file.");
      return;
    }
    const moved = r.binned.length ? `Moved ${r.binned.join(", ")} to .gmist-trash.` : "";
    const kept = r.kept.length ? ` Kept ${r.kept.join(", ")}, which the file no longer matches.` : "";
    setNote((moved + kept).trim() || null);
  }, [sync]);

  return (
    <div className="flex h-screen flex-col bg-paper">
      <DocNavbar
        homeHref="/go"
        outline={{
          open: outlineOpen,
          onToggle: toggleOutline,
        }}
        deck={deck}
        folder={folderLabel ? { label: folderLabel } : null}
        title={name}
        status={
          <>
            <LocalSaveBadge status={status} note={note} save={() => saveNowRef.current()} load={takeDisk} />
            {sync.settled.length > 0 && status !== "conflict" && (
              <SettledCopiesButton copies={sync.settled} onBin={() => void binSettled()} />
            )}
            <CommitButton
              fileId={fileId}
              unsaved={status === "dirty" || status === "saving"}
              saveNow={() => saveNowRef.current()}
            />
            {note && status !== "conflict" && status !== "error" && (
              <span className="hidden max-w-[16rem] items-center truncate px-2 text-xs text-muted lg:flex">{note}</span>
            )}
          </>
        }
        mode={{ choice: modeChoice(mode, criticView, suggests), onChoose: choose, suggests }}
        view={{ value: shown, onChange: setLayoutPersist, allowSplit: true }}
        onPresent={deck ? present.enter : undefined}
        share={
          // A local file has no address to share, so this slot takes it to the
          // online gmist, where it can be shared or presented to others.
          <ToolbarButton
            href={`${DEPLOYED_ORIGIN}/go?q=${encodeURIComponent(name)}`}
            title="Find this file in the online gmist, where it can be shared or presented to others"
          >
            Online ↗
          </ToolbarButton>
        }
        menu={[
          {
            label: "Print to PDF",
            keys: "Ctrl+P",
            title: "Opens a print view, where Save as PDF makes the file. The online gmist makes the PDF file itself",
            onSelect: () => void print(),
          },
        ]}
        helper={{ open: helperOpen, onToggle: toggleHelper }}
        comments={{
          open: reviewOpen,
          onToggle: () =>
            setReviewOpen((o) => {
              remember(REVIEW_KEY, o ? "no" : "yes");
              return !o;
            }),
        }}
      />
      {alreadyOpen && (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
          <span className="text-sm uppercase tracking-wider text-amber-600">
            Already open in another window
          </span>
          <p className="max-w-md text-sm text-muted">
            This file is open in another tab or window, possibly a minimised one. Two windows on
            one file are two separate copies, and whichever saves last wins, so this one will not
            read or write it. Close the other window and this page will open by itself. Chrome's
            tab search, Ctrl+Shift+A, finds a tab you cannot see.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="cursor-pointer rounded border border-border px-3 py-1.5 text-sm uppercase tracking-wider text-ink hover:bg-border"
          >
            Reload anyway
          </button>
        </div>
      )}
      {presenting && (
        <PresentLayer
          present={present}
          markdown={text}
          frontmatter={frontmatter}
          currentSlide={presentSlide}
          slidesOpen={outlineOpen}
          onToggleSlides={() => setOutlineOpen((v) => !v)}
          className="fixed inset-0 z-50 bg-black"
        >
          <SlidesView {...slideProps} />
          {/* The slide list, reachable while presenting exactly as on the Drive
              side (Ctrl/Cmd+Alt+D, or the Slides button). */}
          {outlineOpen && (
            <OutlinePanel
              view={editorView}
              text={text}
              deck={deck}
              canEdit={false}
              currentSlide={presentSlide}
              overlay
              onClose={() => setOutlineOpen(false)}
              onMouseLeave={() => setOutlineOpen(false)}
            />
          )}
        </PresentLayer>
      )}
      <div className={`flex min-h-0 flex-1 ${alreadyOpen || presenting ? "hidden" : ""}`}>
        {outlineOpen && (
          <OutlinePanel
            view={editorView}
            text={text}
            deck={deck}
            canEdit={status !== "conflict"}
            onClose={toggleOutline}
          />
        )}
        <div ref={splitRef} className="flex min-h-0 min-w-0 flex-1">
          {liveTheme && <style>{liveTheme}</style>}
          <div
            ref={host}
            className={`min-h-0 overflow-auto ${
              shown === "preview"
                ? "hidden"
                : shown === "split"
                  ? "flex shrink-0 flex-col"
                  : "flex flex-1 flex-col"
            }`}
            style={shown === "split" ? { width: `${splitPct}%` } : undefined}
          />
          {shown === "split" && !presenting && <SplitGutter onMouseDown={startSplitDrag} />}
          {/* Live is the editor alone, typeset in place. Only split and preview put a
              second pane beside it. For a deck that pane is the deck itself, and it
              is not mounted while presenting: two decks would both report slides
              and both take the speaker window's steps. */}
          {(shown === "split" || shown === "preview") && !presenting && (
            <div className="min-h-0 min-w-0 flex-1">
              {deck ? (
                <SlidesView {...slideProps} />
              ) : (
                <PlainPreview
                  markdown={text}
                  drive={folderId ? ({ fileId, name, folderId } as DriveMeta) : null}
                  assetToken={assetToken}
                  bibLib={bibLib}
                  criticView={reading}
                />
              )}
            </div>
          )}
        </div>
        {helperOpen && (
          <div className="min-h-0 w-96 shrink-0">
            <HelperPanel
              view={editorView}
              fileId={fileId}
              name={name}
              mode={mode}
              frozen={status === "conflict"}
              onClose={toggleHelper}
            />
          </div>
        )}
        {reviewOpen && (
          <div className="min-h-0 w-72 shrink-0">
            <PlainReview
              view={editorView}
              text={text}
              reading={reading}
              comments={comments}
              replySignal={replySignal}
              onClose={() => setReviewOpen(false)}
            />
          </div>
        )}
      </div>
      {liveReturn === shown && !presenting && (
        <BackToLive split onBack={() => setLayoutPersist("live")} onClose={() => setLiveReturn(null)} />
      )}
      {commentAt && (
        <CommentBox
          x={commentAt.x}
          y={commentAt.y}
          onSave={saveComment}
          onCancel={() => {
            setCommentAt(null);
            view.current?.focus();
          }}
        />
      )}
      <NamePrompt needsName={identity.needsName} setUserName={identity.setName} dismissNamePrompt={identity.dismissNamePrompt} />
      <HelpPanel editor="local" />
    </div>
  );
}

/**
 * Recovery copies beside the file that it now holds exactly, so they keep
 * nothing, offered for the bin. Only such copies are listed (`useFileSync`),
 * and the route checks both texts again before each one goes.
 */
function SettledCopiesButton({ copies, onBin }: { copies: RecoveryCopy[]; onBin: () => void }) {
  const one = copies.length === 1;
  const names = copies.map((c) => c.name).join(", ");
  return (
    <button
      type="button"
      onClick={onBin}
      title={`The file now holds exactly what ${one ? "this copy holds" : "these copies hold"}: ${names}. Click to move ${one ? "it" : "them"} to .gmist-trash beside the file.`}
      className="flex h-full cursor-pointer items-center whitespace-nowrap px-3 text-sm uppercase tracking-wider text-muted transition-colors hover:bg-border hover:text-ink"
    >
      Bin {copies.length} old {one ? "copy" : "copies"}
    </button>
  );
}

/** The file's save state, drawn by the same badge the Drive editor uses. */
function LocalSaveBadge({
  status,
  note,
  save,
  load,
}: {
  status: Status;
  note: string | null;
  save: () => void;
  load: () => void;
}) {
  if (status === "loading") return <SaveBadge state="opening" label="Opening" title="Reading the file" />;
  if (status === "conflict") {
    return (
      <SaveBadge
        state="changed"
        label="File changed on disk — load it"
        onClick={load}
        title={`${note ?? "The file changed on disk."} Click to load it; your version is saved beside the file first.`}
      />
    );
  }
  if (status === "error") {
    return <SaveBadge state="error" label="Not saved" onClick={save} title={`${note ?? "The last save failed."} Click to try again.`} />;
  }
  if (status === "dirty") return <SaveBadge state="unsaved" label="Unsaved" onClick={save} title="Not yet on disk. Click to save now." />;
  if (status === "saving") return <SaveBadge state="saving" label="Saving…" title="Writing to disk" />;
  return <SaveBadge state="saved" label="Saved" onClick={save} title="This copy matches the file on disk" />;
}

/**
 * The last few folders above a file, for the navbar. The immediate parent is
 * not enough: `rubicon/docs/principles.md` and
 * `rubicon-function/app/rubicon/docs/principles.md` both showed as "docs /
 * principles", which is how forty minutes of editing went into a directory a
 * deploy script rebuilds from scratch.
 */
function folderTrail(fileId: string): string | null {
  const path = idToPath(fileId);
  if (!path) return null;
  const parts = path.split("\\").join("/").split("/").filter(Boolean);
  return parts.slice(Math.max(0, parts.length - 4), parts.length - 1).join("/") || null;
}
