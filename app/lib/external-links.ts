/**
 * A plain click on a link to another site opens it in a new tab.
 *
 * gmist draws a document's links as ordinary anchors, in the Preview, in Live's
 * drawn blocks and in the deck, and an anchor with no target replaces the page
 * it is on: the editor, or in the deck's sandboxed iframe the deck itself, which
 * most sites then refuse to be framed in. So the app and the deck runtime both
 * listen for clicks with this one function, which gives the clicked anchor a new
 * tab as its target and lets the browser follow it. The browser's own route is
 * a tab, where `window.open` with features opens a popup window, and
 * `noreferrer` keeps a room's secret link from reaching the site. A click with a
 * modifier, or one a handler has already cancelled, and a link that names its
 * own target are left to the browser; so is a link within gmist.
 *
 * The deck runs this function's own source text (`deckRuntimeScript`), so it
 * must stay self-contained: no imports and no named inner functions (a bundler
 * may wrap those in a helper the deck does not have).
 */
export function openExternalLink(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  const el = e.target as Element | null;
  const a = el && typeof el.closest === "function" ? (el.closest("a[href]") as HTMLAnchorElement | null) : null;
  if (!a || (a.target && a.target !== "_self")) return;
  let url: URL;
  try {
    url = new URL(a.href, location.href);
  } catch {
    return;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.origin === location.origin) return;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
}

/**
 * A click on a footnote's number in a rendered document (`footnotes.ts`) goes
 * to its note, and a click on a note's arrow back to the reference, by
 * scrolling the page the document is drawn in. The address is left alone:
 * followed as a link, the fragment would be written into the editor's own URL.
 */
export function followNoteLink(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  const a = e.target instanceof Element ? e.target.closest('.preview a[href^="#fn"]') : null;
  const id = a?.getAttribute("href")?.slice(1);
  const target = id ? a?.closest(".preview")?.querySelector(`[id="${id}"]`) : null;
  if (!target) return;
  e.preventDefault();
  target.scrollIntoView({ block: "center" });
}

/** The app's one listener for a click on a link a document draws, installed
 *  in `root.tsx`: a footnote's link within the page, then a link to another
 *  site. */
export function followLink(e: MouseEvent): void {
  followNoteLink(e);
  openExternalLink(e);
}
