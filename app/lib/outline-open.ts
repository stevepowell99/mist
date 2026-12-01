/**
 * When the outline opens by itself: a document's headings, or a deck's slide
 * list, beside the editor. One rule for both editors and both kinds of file.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { remember, remembered } from "~/lib/remembered";
import { extractOutlineFromText } from "~/lib/outline";

/** Entries (a document's headings, a deck's slides) a file needs before its
 *  outline opens unasked. */
export const OUTLINE_MIN_ENTRIES = 3;

/** The reader's own choice, per browser, kept apart for decks and documents:
 *  a slide list wanted beside every deck says nothing about documents. */
const KEY = { doc: "gmist.doc.outline", deck: "gmist.deck.outline" } as const;

/**
 * Whether the outline opens when a file's text first arrives. The reader's last
 * choice for that kind of file wins; with none made, it opens for a file with at
 * least OUTLINE_MIN_ENTRIES entries. Either way, only on a screen wide enough to
 * spare the column.
 */
export function outlineOpensUnasked(text: string, deck: boolean, wide: boolean): boolean {
  if (!wide) return false;
  const choice = remembered(KEY[deck ? "deck" : "doc"], ["yes", "no", "unset"] as const, "unset");
  return choice === "unset" ? extractOutlineFromText(text).length >= OUTLINE_MIN_ENTRIES : choice === "yes";
}

/** Remember the reader's own toggle, for every later file of the same kind. */
export function rememberOutline(deck: boolean, open: boolean): void {
  remember(KEY[deck ? "deck" : "doc"], open ? "yes" : "no");
}

/** Wide enough for the outline column beside the editor. */
export function outlineFits(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;
}

/**
 * The outline's open state for an editor: opened by itself, or not, once the
 * file's text first arrives, and the reader's own toggle remembered. `setOpen`
 * is for the moments that must not be remembered: a peek on hover, and the
 * slide list over a deck being presented.
 */
export function useOutlineOpen(text: string, deck: boolean) {
  const [open, setOpen] = useState(false);
  const decided = useRef(false);
  useEffect(() => {
    if (decided.current || !text) return;
    decided.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- decided once, on text that arrives after mount.
    if (outlineOpensUnasked(text, deck, outlineFits())) setOpen(true);
  }, [text, deck]);
  const toggle = useCallback(
    () =>
      setOpen((v) => {
        rememberOutline(deck, !v);
        return !v;
      }),
    [deck],
  );
  return { open, setOpen, toggle };
}
