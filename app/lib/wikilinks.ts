// Obsidian-style internal links: [[target]], [[target|alias]], [[target#heading]].
// Non-image embeds (![[note]]) are treated as links too. Image embeds (![[x.png]])
// are handled earlier by the image rewriter and should not reach here.
const WIKILINK_RE = /!?\[\[([^\]]+)\]\]/g;

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Display text for a wikilink target: the alias if given, else the target without any #heading. */
export function wikiLinkDisplay(inner: string): string {
  const [target, alias] = inner.split("|");
  return (alias ?? target.split("#")[0]).trim();
}

/** A wikilink as the editor reads it, in absolute positions: the whole
 *  `[[target|alias]]`, its target, and its alias when it has one. */
export interface WikiSpan {
  from: number;
  to: number;
  /** `![[...]]`, an embed. */
  embed: boolean;
  target: { from: number; to: number };
  alias: { from: number; to: number } | null;
}

/** Every wikilink in `text`, one line each, at `base` plus its offset: what
 *  Live view hides and styles, and what the link under the caret finds. */
export function wikiLinkSpans(text: string, base = 0): WikiSpan[] {
  const out: WikiSpan[] = [];
  for (const m of text.matchAll(/(!?)\[\[([^\]|\n]+?)(?:\|([^\]\n]*))?\]\]/g)) {
    const from = base + (m.index ?? 0);
    const to = from + m[0].length;
    const targetFrom = from + m[1].length + 2;
    const targetTo = targetFrom + m[2].length;
    out.push({
      from,
      to,
      embed: m[1] === "!",
      target: { from: targetFrom, to: targetTo },
      alias: m[3] === undefined ? null : { from: to - 2 - m[3].length, to: to - 2 },
    });
  }
  return out;
}

// Garden notes publish at a short permalink taken from a trailing ((id)) in the
// title, e.g. "005 ... ((minimalist))" is served at <site>/minimalist/.
const PAGE_ID_RE = /\(\(([^)]+)\)\)/;

/** The published permalink id for a wikilink target, or null if it has none. */
export function wikiLinkPageId(inner: string): string | null {
  const target = inner.split("|")[0];
  const m = PAGE_ID_RE.exec(target);
  return m ? m[1].trim() : null;
}

/** Where the Garden publishes its notes, each at <GARDEN_URL>/<id>/. */
export const GARDEN_URL = "https://garden.causalmap.app";

/** The published page a wikilink goes to: <siteBase>/<id>/ when its target
 *  carries a ((id)), else null. The Garden by default; null for no links. */
export function wikiLinkHref(inner: string, siteBase: string | null = GARDEN_URL): string | null {
  const id = siteBase ? wikiLinkPageId(inner) : null;
  return siteBase && id ? `${siteBase.replace(/\/$/, "")}/${encodeURIComponent(id)}/` : null;
}

/**
 * Render Obsidian wikilinks. A target carrying a ((id)) permalink links to its
 * published page (`wikiLinkHref`); any other renders as readable but
 * non-clickable styled text, as does every one when `siteBase` is null.
 */
export function renderWikiLinks(markdown: string, siteBase: string | null = GARDEN_URL): string {
  return markdown.replace(WIKILINK_RE, (_whole, inner: string) => {
    const display = escapeHtml(wikiLinkDisplay(inner));
    const href = wikiLinkHref(inner, siteBase);
    if (href) return `<a class="md-wikilink" href="${href}" target="_blank" rel="noopener noreferrer">${display}</a>`;
    return `<span class="md-wikilink">${display}</span>`;
  });
}
