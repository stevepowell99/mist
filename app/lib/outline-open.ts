/**
 * When the outline opens by itself: a document's headings, or a deck's slide
 * list, beside the editor. One rule for both editors and both kinds of file.
 */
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
