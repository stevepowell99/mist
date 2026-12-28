/**
 * Resolve relative asset paths (images) to loadable URLs for a Drive document
 * (the /drive/asset proxy). Shared by the slides view and the document preview
 * so both resolve images the same way.
 */
import { maskCode, restoreCode } from "~/lib/code-mask";
import type { DriveMeta } from "~/shared/types";

/** /drive/asset proxy URL for a deck/doc-relative path; token rides as a query
 *  param since iframe/img tags cannot set a header. */
export function driveAssetUrl(drive: DriveMeta, origin: string, relPath: string, token: string): string {
  // Encode each path segment but keep literal "/" separators. The full reveal.js
  // markdown renderer re-encodes URLs in slide content, so an escaped "%2F"
  // becomes "%252F" and the proxy can no longer split the path. Real slashes
  // survive that pass untouched. A segment the author already percent-encoded
  // (`![](Clipboard%20image.png)`, which Obsidian writes for a space) is decoded
  // first, as markdown means it, so the proxy looks up the file's real name.
  const encPath = relPath
    .split("/")
    .map((seg) => encodeURIComponent(decodeSegment(seg)))
    .join("/");
  return `${origin}/drive/asset?deck=${encodeURIComponent(drive.fileId)}&path=${encPath}&token=${encodeURIComponent(token)}`;
}

/** A path segment as markdown means it: `%20` is a space. A segment that is not
 *  valid percent-encoding (`100% done.png`) is a literal name. */
function decodeSegment(seg: string): string {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

export interface AssetCtx {
  drive: DriveMeta | null;
  origin: string;
  driveToken: string;
}

/** Resolve one src; absolute, root-relative and data URLs pass through. A
 *  `drive:<fileId>` reference (a shared-library image) resolves by id, so it is
 *  portable across decks regardless of folder; relative paths resolve against the
 *  deck's own folder as before. */
export function resolveAssetSrc(path: string, ctx: AssetCtx): string {
  if (/^https?:\/\//.test(path) || path.startsWith("/") || path.startsWith("data:")) return path;
  const driveId = path.match(/^drive:(.+)$/);
  if (driveId && ctx.driveToken) {
    return `${ctx.origin}/drive/asset?id=${encodeURIComponent(driveId[1])}&token=${encodeURIComponent(ctx.driveToken)}`;
  }
  if (ctx.drive && ctx.driveToken) return driveAssetUrl(ctx.drive, ctx.origin, path, ctx.driveToken);
  return path;
}

/**
 * Rewrite every image so a relative src resolves through the backend. Two forms
 * of markdown image are handled, plus Obsidian's embed and an HTML tag:
 *   ![alt](path "title")      the plain form
 *   ![alt](<path with spaces>)  the angle-bracket form, which is how a path with
 *                               spaces MUST be written, and how Obsidian writes
 *                               one; the old pattern demanded a space-free src,
 *                               so these were left relative and 404ed
 *   ![[path]] / ![[path|alt]]   Obsidian's embed, which nothing here rendered at
 *                               all: it fell through to the wikilink converter
 *                               and came out as the path in plain text
 *   <img src="path" style="...">  a raw HTML image, which is how a document gives
 *                               a picture a size that other renderers keep
 * The embed is rewritten to a markdown image first, so it takes the same route.
 * Image syntax inside code is an example, and stays as written.
 */
export function rewriteImages(md: string, ctx: AssetCtx): string {
  return rewriteImagesWith(md, (src) => resolveAssetSrc(src, ctx));
}

/** A raw `<img>` tag; a quoted attribute may hold a `>`. */
const HTML_IMG = /<img\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
/** Its src, double-quoted, single-quoted or bare. */
const HTML_SRC = /(\ssrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

/** `rewriteImages` with the resolver given as a function: the editors' Live
 *  view holds one (it reads the asset context at call time) rather than a context. */
export function rewriteImagesWith(md: string, resolve: (src: string) => string): string {
  const { text, tokens } = maskCode(md);
  const embedded = text.replace(
    /!\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]/g,
    (whole, target: string, alias: string | undefined) => {
      // Only an image embed becomes an image; ![[note]] stays a wikilink.
      if (!/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(target.trim())) return whole;
      return `![${alias ?? ""}](<${target.trim()}>)`;
    },
  );
  const linked = embedded.replace(
    /!\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^)\s]+))((?:\s+"[^"]*")?)\s*\)/g,
    (_m, alt: string, angled: string | undefined, plain: string | undefined, title: string) => {
      const src = resolve((angled ?? plain ?? "").trim());
      // Angle brackets only where they are needed (a src that kept its spaces
      // because it did not resolve), so the common case stays plain markdown.
      return `![${alt}](${/\s/.test(src) ? `<${src}>` : src}${title})`;
    },
  );
  const tagged = linked.replace(HTML_IMG, (tag) =>
    tag.replace(HTML_SRC, (whole, attr: string, double?: string, single?: string, bare?: string) => {
      const path = (double ?? single ?? bare ?? "").trim().replace(/&amp;/g, "&");
      const src = path && resolve(path);
      return src === path ? whole : `${attr}"${src.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`;
    }),
  );
  return restoreCode(tagged, tokens);
}
