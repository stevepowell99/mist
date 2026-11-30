import type React from "react";

/**
 * The navbar's shared vocabulary: the glyphs and the segmented toggle that the
 * Mode and View groups are built from.
 *
 * It lives here rather than in either editor because there are two, and they
 * are meant to be one app. They had drifted into looking nothing like each
 * other: the Drive editor drew icon toggles, the local one drew lowercase words
 * in a different order, so the same four views were two different controls
 * depending on which file you happened to have open. Unifying the order and the
 * keyboard chords did not fix that, because neither is visible.
 */

// Stroke-only 18px glyphs so they sit quietly in the bar.
const svg = (paths: React.ReactNode) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {paths}
  </svg>
);

// No two glyphs in the bar share a shape. Four of them used to be stacks of
// horizontal lines (outline, editor, live, comments), so the bar read as a row
// of identical hamburgers and the tooltip was the only way to tell them apart.
export const IconEditing = () => svg(<><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></>);
// A highlighter: marking up someone's text rather than rewriting it.
export const IconSuggesting = () => svg(<><path d="m9 11-6 6v3h9l3-3" /><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" /></>);
// The markdown source: code brackets, since this is the view that shows the marks.
export const IconEditorOnly = () => svg(<><path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" /></>);
// Live preview: the same lines as the editor icon, but the top one is a heading
// bar, so the pair reads as "source" then "typeset".
export const IconLive = () => svg(<><path d="M4 6h9" strokeWidth="3.5" /><path d="M4 11h16M4 15h16M4 19h10" /></>);
export const IconSplit = () => svg(<><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M12 4v16" /></>);
export const IconPreviewOnly = () => svg(<><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></>);
// A tree of headings, for the outline (or a deck's slide list).
export const IconOutline = () => svg(<>
  <path d="M21 12h-8" /><path d="M21 6H8" /><path d="M21 18h-8" />
  <path d="M3 6v4c0 1.1.9 2 2 2h3" /><path d="M3 10v6c0 1.1.9 2 2 2h3" />
</>);
export const IconPresent = () => svg(<>
  <rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" />
  <path d="M10 8.5 14.5 11 10 13.5Z" fill="currentColor" stroke="none" />
</>);
export const IconPrint = () => svg(<>
  <path d="M6 9V2h12v7" />
  <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
  <rect x="6" y="14" width="12" height="8" rx="1" />
</>);
// A speech bubble with text, for the comments and suggestions panel.
export const IconComments = () => svg(<>
  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" /><path d="M13 8H7" /><path d="M17 12H7" />
</>);
// A four-point spark, for the helper: the one glyph here that is not a document part.
export const IconHelper = () => svg(<>
  <path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9Z" /><path d="M19 17v4M17 19h4" />
</>);
export const IconMore = () => svg(<>
  <circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" />
</>);

/** The four exclusive layouts the navbar, keyboard and URL all name. */
export type DocView = "editor" | "live" | "split" | "preview";

/**
 * The view group, in the one order both editors use. Each view's Ctrl/Cmd+Alt
 * chord is written once here, for its tooltip and for the Help panel's list.
 */
export const VIEW_BUTTONS: { view: DocView; label: string; chord: string; title: string; Icon: () => React.ReactElement }[] = [
  { view: "editor" as const, label: "Source: the markdown as written", chord: "1", Icon: IconEditorOnly },
  { view: "live" as const, label: "Live: the page as a reader sees it, with no markdown showing", chord: "4", Icon: IconLive },
  { view: "split" as const, label: "Split: the source beside the preview", chord: "2", Icon: IconSplit },
  { view: "preview" as const, label: "Preview only", chord: "3", Icon: IconPreviewOnly },
].map((b) => ({ ...b, title: `${b.label} (Ctrl/Cmd+Alt+${b.chord})` }));

/** A segmented navbar toggle, kept DRY across the Mode and View groups. */
export function ToolbarToggle({
  active,
  onClick,
  title,
  disabled,
  activeClass,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  disabled?: boolean;
  activeClass: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-pressed={active}
      className={`flex items-center px-3 py-1.5 transition-colors ${
        active ? activeClass : "text-muted hover:bg-border hover:text-ink"
      } ${disabled ? "opacity-40" : "cursor-pointer"}`}
    >
      {children}
    </button>
  );
}

/** The bordered, divided shell both segmented groups sit in. */
export function ToolbarGroup({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex divide-x divide-border overflow-hidden rounded-md border border-border">{children}</div>
  );
}

/** A plain (non-segmented) navbar action: the icon buttons between the groups. */
export function ToolbarButton({
  onClick,
  href,
  title,
  active,
  children,
}: {
  onClick?: () => void;
  /** Renders an anchor instead, for the actions that open a new tab. */
  href?: string;
  title: string;
  active?: boolean;
  children: React.ReactNode;
}) {
  const cls = `flex shrink-0 cursor-pointer items-center gap-1.5 px-3 text-sm uppercase tracking-wider transition-colors ${
    active ? "bg-ink text-paper" : "text-muted hover:bg-border hover:text-ink"
  }`;
  if (href) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" title={title} className={cls}>
        {children}
      </a>
    );
  }
  return (
    <button type="button" onClick={onClick} title={title} aria-pressed={active} className={cls}>
      {children}
    </button>
  );
}

/**
 * Editing or Suggesting, as one labelled button rather than a two-part toggle:
 * the word says which mode you are in, the colour says it again, and a click
 * switches. `locked` is a suggest-link holder, who can only suggest.
 */
export function ModeToggle({
  mode,
  onToggle,
  locked,
}: {
  mode: "edit" | "suggest";
  onToggle: () => void;
  locked?: boolean;
}) {
  const editing = mode === "edit";
  return (
    <button
      type="button"
      onClick={locked ? undefined : onToggle}
      disabled={locked}
      aria-pressed={!editing}
      title={
        locked
          ? "Suggesting: this link can only suggest changes"
          : editing
            ? "Editing: your edits are applied. Click to suggest instead (Ctrl/Cmd+Alt+S)"
            : "Suggesting: your edits become tracked changes. Click to edit instead (Ctrl/Cmd+Alt+S)"
      }
      className={`flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm uppercase tracking-wider text-paper transition-colors ${
        editing ? "bg-coral" : "bg-amber-500"
      } ${locked ? "cursor-default opacity-80" : "cursor-pointer hover:opacity-90"}`}
    >
      {editing ? <IconEditing /> : <IconSuggesting />}
      <span className="hidden sm:inline">{editing ? "Editing" : "Suggesting"}</span>
    </button>
  );
}
