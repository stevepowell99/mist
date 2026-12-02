import { useEffect, useRef } from "react";
import * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import { Compartment, EditorState, Prec, Transaction } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, codeFolding, foldGutter, foldKeymap } from "@codemirror/language";
import { mistFolds } from "~/lib/cm-folding";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { gotoLine, searchKeymap } from "@codemirror/search";
import { selectionHelpers } from "~/lib/cm-selection";
import { editorMarkdown } from "~/lib/cm-markdown";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import { criticMarkup } from "~/lib/cm-criticmarkup";
import { selectionToolbar } from "~/lib/cm-selection-toolbar";
import { wordCount } from "~/lib/cm-word-count";
import { markdownLineStyle } from "~/lib/cm-markdown-style";
import { assetsChanged, livePreview } from "~/lib/cm-live-preview";
import { fencedDivStyle } from "~/lib/cm-fenced-divs";
import { suggestMode } from "~/lib/cm-suggest";
import { wrapKeymap, wrapOnSelection } from "~/lib/cm-shortcuts";
import { activeCommentField, setActiveComment } from "~/lib/cm-active-comment";
import { bibField, citationSource, setBib } from "~/lib/cm-citations";
import { classSource } from "~/lib/cm-classes";
import { slashSource, slashWrapSelection } from "~/lib/cm-slash";
import { iconSource } from "~/lib/cm-icons";
import { chordKeys, useChords } from "~/lib/chord";
import type { BibLibrary } from "~/lib/citations";
import type { DocMode } from "~/shared/types";
import type { CriticView } from "~/lib/critic";
import { readingExt } from "~/lib/reading";

/**
 * Paste handler: when the clipboard holds an image (a screenshot, a copied
 * picture), upload it and insert `![](path)` at the cursor. A placeholder marks
 * the spot while the upload runs and is found by text (not position), so it
 * lands right even after concurrent edits. The dispatches carry no user event,
 * so suggest mode leaves them alone. Returns false for non-image pastes so text
 * paste is untouched.
 */
function handleImagePaste(
  event: ClipboardEvent,
  view: EditorView,
  onImagePaste: ((file: File) => Promise<string | null>) | undefined,
  markEdited: () => void,
): boolean {
  if (!onImagePaste) return false;
  const items = event.clipboardData?.items;
  if (!items) return false;
  const imageItem = Array.from(items).find((it) => it.kind === "file" && it.type.startsWith("image/"));
  const file = imageItem?.getAsFile();
  if (!file) return false;
  event.preventDefault();

  const marker = `![uploading ${Math.random().toString(36).slice(2, 8)}…]()`;
  const sel = view.state.selection.main;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: marker },
    selection: { anchor: sel.from + marker.length },
  });
  // The dispatches carry no userEvent, so nothing here counts as a user edit and
  // the save baseline would go on re-baselining: paste an image, and the picture
  // lands in the folder while the document never saves the line referring to it.
  // Say so directly instead.
  markEdited();

  void (async () => {
    let replacement = "";
    try {
      const path = await onImagePaste(file);
      replacement = path ? `![](${path})` : "";
    } catch {
      replacement = "";
    }
    const idx = view.state.doc.toString().indexOf(marker);
    if (idx >= 0) view.dispatch({ changes: { from: idx, to: idx + marker.length, insert: replacement } });
    markEdited();
  })();
  return true;
}

/**
 * Y.Text core (#13). A CodeMirror 6 editor bound to `doc.getText("body")` via
 * y-codemirror.next, so the markdown source IS the CRDT. CriticMarkup is
 * literal text styled by decorations; suggest mode rewrites edits into
 * CriticMarkup; clean view hides the delimiters via a class. Collaborative
 * cursors come from the binding; undo is the Yjs UndoManager, so a remote edit
 * is never undone by a local Ctrl+Z. Body text only; frontmatter stays in the
 * Yjs meta map.
 */
export default function CodeMirrorEditor({
  doc,
  awareness,
  mode = "suggest",
  canEdit = false,
  reading = "suggestions",
  live = false,
  resolveSrc,
  activeComment = null,
  bibLibrary = null,
  classList = null,
  lang = "en-GB",
  onTextChange,
  onCursorChange,
  onViewReady,
  onUserEdit,
  onImagePaste,
  onOpenSource,
  className,
}: {
  doc: Y.Doc;
  awareness: Awareness;
  mode?: DocMode;
  /** The user may apply edits (edit-link role): enables the selection toolbar's
   *  accept/reject and comment resolve/delete actions. */
  canEdit?: boolean;
  /** Final or Original: read-only, with the side of each suggestion the view
   *  drops hidden (`reading.ts`). */
  reading?: CriticView;
  /** Live view: the markdown hidden everywhere, blocks drawn. */
  live?: boolean;
  /** Turn an image's markdown src into a loadable URL, for live preview's inline
   *  images. Same resolution the Preview pane uses. */
  resolveSrc?: (src: string) => string;
  activeComment?: { from: number; to: number } | null;
  bibLibrary?: BibLibrary | null;
  /** Pandoc class names from the deck CSS, for the `.`-class picker. */
  classList?: string[] | null;
  /** Spellcheck language (BCP-47, e.g. "en-GB"); turns on browser spellcheck. */
  lang?: string;
  onTextChange?: (text: string) => void;
  onCursorChange?: (offset: number) => void;
  onViewReady?: (view: EditorView | null) => void;
  /** Fired when the user themselves edits the doc (a transaction carrying a
   *  userEvent), as opposed to a remote Yjs sync update, so the save baseline can
   *  freeze on real input rather than on the load-time settle. */
  onUserEdit?: () => void;
  /** Upload a pasted image and return the markdown path to reference, or null
   *  to let the paste fall through (e.g. non-Drive docs). */
  onImagePaste?: (file: File) => Promise<string | null>;
  /** Show the source at a position: Live view calls this for a click on a drawn
   *  block, and the page switches to Split (or to Editor where there is no
   *  Split). The editor puts its cursor there once Live view is off. */
  onOpenSource?: (pos: number) => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onTextChange);
  onChangeRef.current = onTextChange;
  const onCursorRef = useRef(onCursorChange);
  onCursorRef.current = onCursorChange;
  const onViewReadyRef = useRef(onViewReady);
  onViewReadyRef.current = onViewReady;
  const onUserEditRef = useRef(onUserEdit);
  onUserEditRef.current = onUserEdit;
  const onImagePasteRef = useRef(onImagePaste);
  onImagePasteRef.current = onImagePaste;
  const onOpenSourceRef = useRef(onOpenSource);
  onOpenSourceRef.current = onOpenSource;
  // A position Live view asked to show, waiting for Live view to switch off.
  const pendingSourceRef = useRef<number | null>(null);
  // Ctrl/Cmd+Alt+G goes to a line, unless the page gives G another meaning
  // (the room editor's "editor to the shown slide", in a deck), which wins.
  useChords([
    {
      key: "g",
      label: "Go to line",
      group: "editor",
      deck: false,
      fallback: true,
      run: () => (viewRef.current ? gotoLine(viewRef.current) : false),
    },
  ]);
  // Live mode for the suggest filter, read at edit time so the editor never
  // rebuilds when the mode flips.
  const modeRef = useRef<DocMode>(mode);
  modeRef.current = mode;
  // Live edit-permission flag, read when the selection toolbar is built so the
  // editor never rebuilds if the role were to change.
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  // The bib library, for seeding `bibField` when the editor is (re)built; after
  // that a change reaches it as a `setBib` effect, never a rebuild.
  const bibRef = useRef<BibLibrary | null>(bibLibrary);
  bibRef.current = bibLibrary;
  // Live class list for the `.`-picker, read at completion time so the editor
  // never rebuilds when the deck CSS loads.
  const classRef = useRef<string[]>(classList ?? []);
  classRef.current = classList ?? [];
  // Browser spellcheck, reconfigured (not rebuilt) when the language changes.
  const langCompRef = useRef<Compartment | null>(null);
  if (!langCompRef.current) langCompRef.current = new Compartment();
  const langRef = useRef(lang);
  langRef.current = lang;
  // Live preview, reconfigured (not rebuilt) when the View changes.
  const liveCompRef = useRef<Compartment | null>(null);
  if (!liveCompRef.current) liveCompRef.current = new Compartment();
  const liveRef = useRef(live);
  liveRef.current = live;
  // Read at decoration time, so the editor never rebuilds when the asset token
  // or the file's folder changes.
  const srcRef = useRef(resolveSrc);
  srcRef.current = resolveSrc;
  const liveExt = () =>
    livePreview({
      resolveSrc: (s) => srcRef.current?.(s) ?? s,
      getMode: () => modeRef.current,
      openSource: (pos) => {
        const open = onOpenSourceRef.current;
        if (!open) return;
        pendingSourceRef.current = pos;
        open(pos);
      },
    });
  const spellcheckExt = (l: string) =>
    EditorView.contentAttributes.of({ spellcheck: "true", autocorrect: "off", autocapitalize: "off", lang: l });
  // The two view-wide classes (clean view's hidden delimiters, live preview's
  // typography) go through CodeMirror's own attribute facet, NOT
  // `view.dom.classList`. CodeMirror rewrites that class attribute wholesale
  // whenever its own attributes change, so a foreign class is dropped the moment
  // the editor takes focus: click once and the styling vanishes.
  const attrsCompRef = useRef<Compartment | null>(null);
  if (!attrsCompRef.current) attrsCompRef.current = new Compartment();
  // Live view hides the markup everywhere, CriticMarkup's delimiters included.
  const editorClasses = (isLive: boolean) =>
    EditorView.editorAttributes.of({ class: isLive ? "live-preview clean-view" : "" });
  const readingCompRef = useRef<Compartment | null>(null);
  if (!readingCompRef.current) readingCompRef.current = new Compartment();
  const readingRef = useRef(reading);
  readingRef.current = reading;

  useEffect(() => {
    const parent = ref.current;
    if (!parent) return;

    const ytext = doc.getText("body");
    const undoManager = new Y.UndoManager(ytext);

    const state = EditorState.create({
      doc: ytext.toString(),
      extensions: [
        lineNumbers(),
        foldGutter(),
        codeFolding(),
        mistFolds,
        highlightActiveLine(),
        highlightActiveLineGutter(),
        history(),
        selectionHelpers,
        bracketMatching(),
        closeBrackets(),
        wrapOnSelection,
        // Typing "/" over a selection wraps it as a styled span/div; with no
        // selection it falls through to the slash-command menu.
        slashWrapSelection,
        // Rebuild the slide preview now, without waiting out the debounce.
        // Ctrl/Cmd+S (and Ctrl/Cmd+Enter) ask for an immediate render; the deck
        // preview listens for the event. preventDefault stops the browser's save
        // dialog. Highest precedence so it beats any default binding.
        Prec.highest(
          keymap.of([
            {
              key: "Mod-s",
              mac: "Mod-s",
              preventDefault: true,
              run: () => (window.dispatchEvent(new CustomEvent("mist-rebuild-deck")), true),
            },
            {
              key: "Mod-Enter",
              preventDefault: true,
              run: () => (window.dispatchEvent(new CustomEvent("mist-rebuild-deck")), true),
            },
          ]),
        ),
        suggestMode(() => modeRef.current),
        keymap.of([
          ...closeBracketsKeymap,
          ...yUndoManagerKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...completionKeymap,
          ...foldKeymap,
          indentWithTab,
        ]),
        wrapKeymap,
        // GFM with CriticMarkup spans as nodes; live preview reads the same tree.
        editorMarkdown(),
        EditorView.lineWrapping,
        langCompRef.current!.of(spellcheckExt(langRef.current)),
        bibField.init(() => bibRef.current),
        liveCompRef.current!.of(liveRef.current ? liveExt() : []),
        attrsCompRef.current!.of(editorClasses(liveRef.current)),
        readingCompRef.current!.of(readingExt(readingRef.current)),
        autocompletion({
          override: [
            slashSource(),
            citationSource(),
            classSource(() => classRef.current),
            iconSource(),
          ],
          icons: false,
        }),
        markdownLineStyle,
        fencedDivStyle,
        criticMarkup,
        selectionToolbar(() => canEditRef.current),
        wordCount,
        activeCommentField,
        EditorView.domEventHandlers({
          paste: (event, v) =>
            handleImagePaste(event, v, onImagePasteRef.current, () => onUserEditRef.current?.()),
        }),
        // Registered Ctrl/Cmd+Alt chords, ahead of CodeMirror's own keymaps.
        chordKeys,
        yCollab(ytext, awareness, { undoManager }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) {
            onChangeRef.current?.(ytext.toString());
            // A userEvent annotation means this client typed/edited; a remote Yjs
            // sync update carries none. Only real input freezes the save baseline.
            if (u.transactions.some((tr) => tr.annotation(Transaction.userEvent) !== undefined)) {
              onUserEditRef.current?.();
            }
          }
          if (u.docChanged || u.selectionSet) onCursorRef.current?.(u.state.selection.main.head);
        }),
      ],
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;
    onChangeRef.current?.(ytext.toString());
    onViewReadyRef.current?.(view);

    return () => {
      onViewReadyRef.current?.(null);
      view.destroy();
      viewRef.current = null;
      undoManager.destroy();
    };
  }, [doc, awareness]);

  // Reflect the active comment range (from the panel or cursor) as a tint.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: setActiveComment.of(activeComment) });
  }, [activeComment]);

  // Live view styles the whole editor through its class attribute.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !attrsCompRef.current) return;
    view.dispatch({ effects: attrsCompRef.current.reconfigure(editorClasses(live)) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);

  // Final or Original: read-only, with the dropped side of each suggestion hidden.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !readingCompRef.current) return;
    view.dispatch({ effects: readingCompRef.current.reconfigure(readingExt(reading)) });
  }, [reading]);

  // Live preview: swap the decoration extension in.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !liveCompRef.current) return;
    view.dispatch({ effects: liveCompRef.current.reconfigure(live ? liveExt() : []) });
    // Live view asked for the source at a position: now that the source shows,
    // put the cursor there and bring it into view.
    const pos = pendingSourceRef.current;
    if (!live && pos !== null) {
      pendingSourceRef.current = null;
      const at = Math.min(pos, view.state.doc.length);
      view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
      view.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);

  // The asset token is a fetch too, and is renewed: Live's drawn slides and
  // tables resolve their images once, so tell them when the resolver changes.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: assetsChanged.of(null) });
  }, [resolveSrc]);

  // The bib library is a fetch that lands after the first build. Handing it in
  // as a transaction is what makes the live layer redraw its citations.
  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.field(bibField, false) !== bibLibrary) view.dispatch({ effects: setBib.of(bibLibrary) });
  }, [bibLibrary]);

  // Apply a language change (frontmatter `lang:`) without rebuilding the editor.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !langCompRef.current) return;
    view.dispatch({ effects: langCompRef.current.reconfigure(spellcheckExt(lang)) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);

  return <div ref={ref} className={className} />;
}
