import type React from "react";
import type { ModeChoice } from "~/lib/reading";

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

// A slide: the deck on its own.
export const IconDeck = () => svg(<><rect x="2" y="5" width="20" height="13" rx="1.5" /><path d="M6 9.5h12M6 13.5h7" /></>);

/** The exclusive layouts the navbar, keyboard and URL all name. `preview` is a
 *  deck's alone: a document's page is Live view, so a document has no preview. */
export type DocView = "editor" | "live" | "split" | "preview";

export interface ViewButton {
  view: DocView;
  label: string;
  chord: string;
  title: string;
  Icon: () => React.ReactElement;
}

/**
 * The view group a file offers, in the one order both editors use: Source,
 * Live and Split for every file, and Deck for a deck. Each view's Ctrl/Cmd+Alt
 * chord is written once here, for its tooltip and for the Help panel's list.
 */
export function viewButtons(deck: boolean): ViewButton[] {
  const views = [
    { view: "editor" as const, label: "Source: the markdown as written", chord: "1", Icon: IconEditorOnly },
    { view: "live" as const, label: "Live: the page as a reader sees it, with no markdown showing", chord: "4", Icon: IconLive },
    { view: "split" as const, label: deck ? "Split: the source beside the deck" : "Split: the source beside the page", chord: "2", Icon: IconSplit },
    ...(deck ? [{ view: "preview" as const, label: "Deck: the slides alone", chord: "3", Icon: IconDeck }] : []),
  ];
  return views.map((b) => ({ ...b, title: `${b.label} (Ctrl/Cmd+Alt+${b.chord})` }));
}

/** The view a file can show for `v`: a document asked for the deck-only view
 *  (an old link, a saved layout) gets Live. */
export function viewFor(v: DocView, deck: boolean): DocView {
  return v === "preview" && !deck ? "live" : v;
}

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

/** How the row is driven: the pressed button, what a press does, whether this
 *  person can only suggest, and whether the text holds a suggestion to read past. */
export interface ModeControl {
  choice: ModeChoice;
  onChoose: (c: ModeChoice) => void;
  /** A suggest-link holder, who sees no Edit button. */
  locked?: boolean;
  /** Final and Original show only while the text holds a suggestion. */
  suggests: boolean;
}

/**
 * Edit, Suggest, Final and Original as one row: how you are working on the text,
 * for you alone. Final and Original read it with every suggestion accepted or
 * rejected, read-only; the mode you were in comes back when you leave them.
 */
export function ModeRow({ choice, onChoose, locked, suggests }: ModeControl) {
  const buttons: { c: ModeChoice; label: string; title: string; activeClass: string; Icon?: () => React.ReactElement }[] = [
    ...(locked
      ? []
      : [{ c: "edit" as const, label: "Edit", Icon: IconEditing, activeClass: "bg-coral text-paper", title: "Edit: your changes go straight into the text (Ctrl/Cmd+Alt+S switches)" }]),
    {
      c: "suggest",
      label: "Suggest",
      Icon: IconSuggesting,
      activeClass: "bg-amber-500 text-paper",
      title: locked
        ? "Suggest: this link can only suggest changes"
        : "Suggest: your changes become suggestions to accept or reject (Ctrl/Cmd+Alt+S switches)",
    },
    ...(suggests
      ? [
          { c: "final" as const, label: "Final", activeClass: "bg-ink text-paper", title: "Final: read the text with every suggestion accepted (read-only)" },
          { c: "original" as const, label: "Original", activeClass: "bg-ink text-paper", title: "Original: read the text with every suggestion rejected (read-only)" },
        ]
      : []),
  ];
  return (
    <div role="group" aria-label="How you are working on the text" className="text-xs uppercase tracking-wider">
      <ToolbarGroup>
        {buttons.map((b) => (
          <ToolbarToggle key={b.c} active={choice === b.c} onClick={() => onChoose(b.c)} title={b.title} activeClass={b.activeClass}>
            {/* Edit and Suggest are their icons alone (Steve, 1 December 2026); the
                word stays for screen readers, and the title says what each does. */}
            <span className="flex items-center gap-1.5">
              {b.Icon && <b.Icon />}
              <span className={b.Icon ? "sr-only" : ""}>{b.label}</span>
            </span>
          </ToolbarToggle>
        ))}
      </ToolbarGroup>
    </div>
  );
}
