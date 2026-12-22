import { findClusterBreak } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { criticSpans } from "./critic";
import { citationSpans, type BibLibrary } from "./citations";
import { editorParser } from "./cm-markdown";
import type { Notes } from "./footnotes";
import { wikiLinkHref, wikiLinkSpans } from "./wikilinks";
import type { HideRange } from "./cm-live-preview";

/**
 * The editing rules of Live view, as pure functions over the text and what Live
 * view draws over it, so each rule tests without a DOM. Live view never shows
 * markdown: the marks are hidden whatever the cursor does, and every block is
 * drawn. So the keys must behave as a reader sees the page, and must never
 * leave a mark half-deleted where it would come back into view:
 *
 *  - Backspace and Delete aim at the nearest visible character, stepping over
 *    hidden marks rather than deleting them one key press at a time.
 *  - At the start of a heading, Backspace takes one hash and typing `#` adds
 *    one, as if the hashes were in view; the last hash gone, the line is a
 *    plain paragraph.
 *  - At the start of a quote or list item, Backspace removes the hidden prefix
 *    (`> `, `- `): the line becomes a plain paragraph.
 *  - Deleting a selection that starts or ends inside a span keeps the span's
 *    marks, and deleting all of a span's text deletes its marks too, so a bold
 *    word deleted letter by letter never leaves an empty `****` behind.
 *  - The caret never rests inside a drawn block or before a line's hidden
 *    prefix, typing never lands inside a drawn block, and an empty line next to
 *    a block stays the blank line that separates them (a line typed straight
 *    after a table would join the table).
 *  - A copy is the markdown of the selection with each span it cuts into
 *    closed again, so a paste brings back the formatting it had.
 */

export interface LiveModel {
  text: string;
  /** What Live view hides over the text, at least on the lines concerned. */
  hides: readonly HideRange[];
  /** The line spans of the drawn blocks (tables, divs, diagrams, slides). */
  blocks: readonly { from: number; to: number }[];
}

export interface LiveEdit {
  changes: { from: number; to: number; insert?: string }[];
  cursor: number;
}

/** Hidden with nothing in its place: crossed in one key press, never deleted alone. */
function isHidden(r: HideRange): boolean {
  return !r.prefix && !r.show;
}
/** Skipped by Backspace and Delete: hidden marks, and a comment's marker,
 *  which is removed from the comments panel rather than by a stray key. */
function isSkipped(r: HideRange): boolean {
  return isHidden(r) || (!!r.show && "note" in r.show);
}
/** Drawn in place of its source and deleted as one: a picture, a citation, an
 *  icon, an entity. */
function isUnit(r: HideRange): boolean {
  return !r.prefix && !!r.show && ("image" in r.show || "text" in r.show || "icon" in r.show);
}

export function lineAt(text: string, pos: number): { from: number; to: number } {
  const from = text.lastIndexOf("\n", pos - 1) + 1;
  const nl = text.indexOf("\n", pos);
  return { from, to: nl < 0 ? text.length : nl };
}

const isBlank = (text: string, line: { from: number; to: number }) => text.slice(line.from, line.to).trim() === "";

function touchesBlock(m: LiveModel, line: { from: number; to: number }): boolean {
  return m.blocks.some((b) => b.from <= line.to && b.to >= line.from);
}

/**
 * Whether deleting the newline at `n` keeps every drawn block whole. Joining a
 * line onto a block puts text inside it, and a line brought up against a table
 * or an HTML block joins that block too (GFM ends a table, and CommonMark an
 * HTML block, only at a blank line).
 */
export function joinSafe(m: LiveModel, n: number): boolean {
  const a = lineAt(m.text, n);
  const b = lineAt(m.text, n + 1);
  if (touchesBlock(m, a) || touchesBlock(m, b)) return false;
  if (isBlank(m.text, a) && !isBlank(m.text, b) && a.from > 0 && touchesBlock(m, lineAt(m.text, a.from - 1))) return false;
  if (isBlank(m.text, b) && !isBlank(m.text, a) && b.to < m.text.length && touchesBlock(m, lineAt(m.text, b.to + 1))) return false;
  return true;
}

/** The hashes in a line's hidden prefix, which may follow a quote's `> `. */
function hashesOf(m: LiveModel, prefix: HideRange): { from: number; to: number } | null {
  const found = /(#{1,6})[ \t]*$/.exec(m.text.slice(prefix.from, prefix.to));
  return found && { from: prefix.from + found.index, to: prefix.from + found.index + found[1].length };
}

/** `#` typed with the caret at a heading's visible start: one level deeper, or
 *  no change at level 6. Null anywhere else, where the `#` is ordinary text. */
export function deepenHeading(m: LiveModel, pos: number): LiveEdit | null {
  const prefix = m.hides.find((r) => r.prefix && r.to === pos && r.from < pos);
  const hashes = prefix && hashesOf(m, prefix);
  if (!hashes) return null;
  if (hashes.to - hashes.from >= 6) return { changes: [], cursor: pos };
  return { changes: [{ from: hashes.from, to: hashes.from, insert: "#" }], cursor: pos + 1 };
}

/** Backspace with the caret at `pos`. Null: nothing to delete, or a join that
 *  would break a drawn block; the key is spent either way. */
export function backspaceAt(m: LiveModel, pos: number, suggest: boolean): LiveEdit | null {
  let p = pos;
  for (;;) {
    const prefix = m.hides.find((r) => r.prefix && r.to === p && r.from < p);
    if (prefix) {
      // A heading's level or a list's bullet is formatting, which CriticMarkup
      // cannot suggest: in suggest mode the caret steps to the line above.
      if (suggest) {
        const line = lineAt(m.text, prefix.from);
        return line.from > 0 ? { changes: [], cursor: line.from - 1 } : null;
      }
      const hashes = hashesOf(m, prefix);
      if (hashes && hashes.to - hashes.from > 1) {
        return { changes: [{ from: hashes.from, to: hashes.from + 1 }], cursor: p - 1 };
      }
      return { changes: [{ from: prefix.from, to: p }], cursor: prefix.from };
    }
    const skip = m.hides.find((r) => isSkipped(r) && r.to === p && r.from < p);
    if (!skip) break;
    p = skip.from;
  }
  const unit = m.hides.find((r) => isUnit(r) && r.to === p && r.from < p);
  if (unit) return { changes: [{ from: unit.from, to: unit.to }], cursor: unit.from };
  if (p === 0) return null;
  const c = findClusterBreak(m.text, p, false);
  if (m.text.slice(c, p) === "\n" && !joinSafe(m, c)) return null;
  return { changes: [{ from: c, to: p }], cursor: c };
}

/** Delete (forward) with the caret at `pos`; null as for `backspaceAt`. */
export function deleteForwardAt(m: LiveModel, pos: number, suggest: boolean): LiveEdit | null {
  let p = pos;
  for (;;) {
    const skip = m.hides.find((r) => isSkipped(r) && r.from === p && r.to > p);
    if (!skip) break;
    p = skip.to;
  }
  const unit = m.hides.find((r) => isUnit(r) && r.from === p && r.to > p);
  if (unit) return { changes: [{ from: unit.from, to: unit.to }], cursor: unit.from };
  if (p >= m.text.length) return null;
  if (m.text[p] === "\n") {
    if (!joinSafe(m, p)) return null;
    // The next line's hidden prefix goes with the newline, so its text joins
    // this line as plain text; in suggest mode the caret steps over instead.
    const prefix = m.hides.find((r) => r.prefix && r.to > r.from && lineAt(m.text, r.from).from === p + 1);
    if (prefix) return suggest ? { changes: [], cursor: prefix.to } : { changes: [{ from: p, to: prefix.to }], cursor: p };
  }
  return { changes: [{ from: p, to: findClusterBreak(m.text, p, true) }], cursor: pos };
}

/** Where a caret at `pos` may rest: outside every drawn block (moving the way
 *  it was going, or the other way at the end of the text) and after a line's
 *  hidden prefix. Left alone when no such place exists. */
export function snapCaret(m: LiveModel, pos: number, forward: boolean): number {
  let p = pos;
  for (let i = 0; i < 16; i++) {
    const b = m.blocks.find((x) => p >= x.from && p <= x.to);
    if (b) {
      const after = b.to < m.text.length ? b.to + 1 : -1;
      const before = b.from > 0 ? b.from - 1 : -1;
      const next = forward ? (after >= 0 ? after : before) : before >= 0 ? before : after;
      if (next < 0) return pos;
      p = next;
      continue;
    }
    const prefix = m.hides.find((r) => r.prefix && r.from === p && r.to > p);
    if (!prefix) return p;
    p = prefix.to;
  }
  return pos;
}

/**
 * A user's insertion or deletion of [from, to) with `insert`, made safe for
 * Live view: "drop" when it would cut into a drawn block, a replacement change
 * when it must move or carry a separator, null when it stands as it is.
 */
export function safeInsert(
  m: LiveModel,
  from: number,
  to: number,
  insert: string,
): "drop" | { from: number; to: number; insert: string; cursor: number } | null {
  for (const b of m.blocks) {
    const whole = from <= b.from && to >= b.to;
    if (to > from && from < b.to && to > b.from && !whole) return "drop";
    if (insert && from >= b.from && from <= b.to && !(to > from && whole)) return "drop";
  }
  if (!insert || to !== from) return null;
  const prefix = m.hides.find((r) => r.prefix && r.from === from && r.to > from);
  if (prefix) return { from: prefix.to, to: prefix.to, insert, cursor: prefix.to + insert.length };
  const line = lineAt(m.text, from);
  if (!isBlank(m.text, line) || insert.startsWith("\n")) return null;
  const above = line.from > 0 && touchesBlock(m, lineAt(m.text, line.from - 1));
  const below = line.to < m.text.length && touchesBlock(m, lineAt(m.text, line.to + 1));
  if (!above && !below) return null;
  const lead = above ? "\n" : "";
  return { from, to, insert: lead + insert + (below ? "\n" : ""), cursor: from + lead.length + insert.length };
}

/**
 * A link's destination, `(https://…)`: its `URL` after the closing bracket, or
 * null for a link without one (a span, a bare label, a reference link). The
 * parser also gives a bare address in the link's words a `URL` node, so the
 * first `URL` child is not always the destination.
 */
export function linkDestination(link: SyntaxNode): SyntaxNode | null {
  const close = link.getChildren("LinkMark")[1];
  return close ? (link.getChildren("URL").find((u) => u.from >= close.to) ?? null) : null;
}

/** A web or email address the rendered page links by itself (`addressAt`). */
export interface Address {
  from: number;
  to: number;
  /** An autolink, `<https://example.org/page/>`: the range includes its angle
   *  brackets, which Live view hides. Otherwise a bare address, which GFM
   *  links as written: `https://example.org/page/`, `www.example.org`,
   *  `name@example.org`. */
  bracketed: boolean;
}

/**
 * The address at a node of the tree, or null. In running text the parser gives
 * an autolink an `Autolink` node and a bare address a `URL` node, which it also
 * gives a bare address in a link's words or an image's description, where the
 * page links the whole link or draws the picture instead. A line that is only
 * `[label]: address` it reads as a link reference definition, whose `URL` node
 * holds the address as written; that counts where the parser reads the text on
 * its own as an address, which also leaves out a full stop after a bare one, as
 * the page does.
 */
export function addressAt(node: SyntaxNode, read: (from: number, to: number) => string): Address | null {
  if (node.name === "Autolink") return { from: node.from, to: node.to, bracketed: true };
  if (node.name !== "URL" || !node.parent || node.parent.name === "Autolink") return null;
  if (node.parent.name === "LinkReference") {
    const src = read(node.from, node.to);
    const inner = editorParser.parse(src).topNode.firstChild?.firstChild;
    if (!inner || inner.from !== 0) return null;
    if (inner.name === "Autolink" && inner.to === src.length) return { from: node.from, to: node.to, bracketed: true };
    return inner.name === "URL" ? { from: node.from, to: node.from + inner.to, bracketed: false } : null;
  }
  // Within a link to somewhere, its destination or its words; a span's or a
  // bare label's words are not a link, so an address in them is one.
  for (let p: SyntaxNode | null = node.parent; p; p = p.parent) {
    if (p.name === "Image" || (p.name === "Link" && (linkDestination(p) || p.getChild("LinkLabel")))) return null;
  }
  return { from: node.from, to: node.to, bracketed: false };
}

/**
 * An address Live view draws as a link (`addressAt`): any in running text,
 * and in a link reference definition only a footnote's, whose note is only the
 * address (`notes`, the document's `scanNotes`). Any other reference
 * definition shows as typed, since the rendered page prints nothing for it.
 */
export function drawnAddressAt(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
  notes: Notes | null | undefined,
): Address | null {
  const a = addressAt(node, read);
  if (!a || node.parent?.name !== "LinkReference") return a;
  return notes?.defs.some((d) => a.from >= d.label.to && a.to <= d.to) ? a : null;
}

/** Where an address goes, as the rendered page links it: a bare `www.` one to
 *  `http://`, and an email address, the one without a scheme, to `mailto:`. */
export function addressHref(address: string): string {
  if (/^www\./i.test(address)) return `http://${address}`;
  return /^[a-z][a-z0-9+.-]*:/i.test(address) ? address : `mailto:${address}`;
}

/** An inline span with marks around its text: emphasis, strong, strikethrough,
 *  inline code, a link, an autolink, or a CriticMarkup span. */
interface Wrap {
  from: number;
  to: number;
  /** The opening mark, and everything after the text (a link's `](url)`). */
  open: { from: number; to: number };
  close: { from: number; to: number };
  /** Marks between the two, kept like them: a substitution's `~>`. */
  inner: { from: number; to: number }[];
  /** A copy that cuts into the span leaves its marks out rather than closing
   *  it again: a suggestion's braces, which a paste must not open unclosed, and
   *  an autolink's brackets, which around part of an address would make
   *  another address. */
  dropWhenCut: boolean;
}

function markWrap(node: SyntaxNode, text: string): Wrap | null {
  if (/^(Emphasis|StrongEmphasis|Strikethrough|InlineCode)$/.test(node.name)) {
    const first = node.firstChild;
    const last = node.lastChild;
    if (!first || !last || first.from === last.from) return null;
    return { from: node.from, to: node.to, open: { from: first.from, to: first.to }, close: { from: last.from, to: node.to }, inner: [], dropWhenCut: false };
  }
  if (node.name === "Link") {
    const marks: SyntaxNode[] = [];
    for (let c = node.firstChild; c; c = c.nextSibling) if (c.name === "LinkMark") marks.push(c);
    if (marks.length < 2 || marks[0].from !== node.from) return null;
    return { from: node.from, to: node.to, open: { from: marks[0].from, to: marks[0].to }, close: { from: marks[1].from, to: node.to }, inner: [], dropWhenCut: false };
  }
  // A bare address has no marks, so it is not a span.
  const a = addressAt(node, (x, y) => text.slice(x, y));
  if (!a?.bracketed) return null;
  return { from: a.from, to: a.to, open: { from: a.from, to: a.from + 1 }, close: { from: a.to - 1, to: a.to }, inner: [], dropWhenCut: true };
}

/** Every span that overlaps [from, to], innermost first. */
function wrapsOver(text: string, tree: Tree, from: number, to: number): Wrap[] {
  const out: Wrap[] = [];
  tree.iterate({
    from,
    to,
    enter: (n) => {
      const w = markWrap(n.node, text);
      if (w) out.push(w);
    },
  });
  for (const s of criticSpans(text)) {
    if (s.to < from || s.from > to) continue;
    out.push({
      from: s.from,
      to: s.to,
      open: { from: s.from, to: s.contentFrom },
      close: { from: s.contentTo, to: s.to },
      inner: s.sep ? [s.sep] : [],
      dropWhenCut: true,
    });
  }
  return out.filter((w) => w.from < to && w.to > from).sort((a, b) => a.to - a.from - (b.to - b.from));
}

/**
 * The ranges to delete for a deletion of [from, to) in edit mode: a span the
 * deletion only partly covers keeps its marks, and a span whose text is all
 * deleted goes whole, unless the deletion is `replacing` it with typed text.
 * Also where that typed text goes: at the first character deleted, so it takes
 * the style of the text it replaces.
 */
export function keepMarks(
  text: string,
  tree: Tree,
  from: number,
  to: number,
  replacing = false,
): { ranges: { from: number; to: number }[]; insertAt: number } {
  const wraps = wrapsOver(text, tree, from, to);
  const lo = Math.min(from, ...wraps.map((w) => w.from));
  const hi = Math.max(to, ...wraps.map((w) => w.to));
  const del = new Array<boolean>(hi - lo).fill(false);
  for (let i = from; i < to; i++) del[i - lo] = true;
  const all = (a: number, b: number) => {
    for (let i = a; i < b; i++) if (!del[i - lo]) return false;
    return true;
  };
  const set = (a: number, b: number, v: boolean) => {
    for (let i = a; i < b; i++) del[i - lo] = v;
  };
  for (const w of wraps) {
    if (from <= w.from && to >= w.to) continue;
    // The text is what lies between the marks, a substitution's `~>` aside.
    const textGone =
      !replacing &&
      all(w.open.to, w.close.from) &&
      w.inner.every((m) => all(w.open.to, m.from) && all(m.to, w.close.from));
    if (textGone) set(w.from, w.to, true);
    else for (const m of [w.open, ...w.inner, w.close]) set(m.from, m.to, false);
  }
  const ranges: { from: number; to: number }[] = [];
  for (let i = lo; i < hi; i++) {
    if (!del[i - lo]) continue;
    const last = ranges[ranges.length - 1];
    if (last && last.to === i) last.to = i + 1;
    else ranges.push({ from: i, to: i + 1 });
  }
  return { ranges, insertAt: ranges.find((r) => r.from >= from)?.from ?? from };
}

/** The end of the run of hidden marks that `pos` starts or sits in. */
function hiddenRunEnd(m: LiveModel, pos: number): number {
  let p = pos;
  for (let r = m.hides.find((h) => isHidden(h) && h.from <= p && h.to > p); r; r = m.hides.find((h) => isHidden(h) && h.from <= p && h.to > p)) p = r.to;
  return p;
}

/** The start of the run of hidden marks that `pos` ends or sits in. */
function hiddenRunStart(m: LiveModel, pos: number): number {
  let p = pos;
  for (let r = m.hides.find((h) => isHidden(h) && h.from < p && h.to >= p); r; r = m.hides.find((h) => isHidden(h) && h.from < p && h.to >= p)) p = r.from;
  return p;
}

/**
 * Where a line break typed at `pos` goes. A caret drawn at the edge of a
 * span's words, with only the span's hidden marks between it and the outside,
 * looks the same on either side of the marks, and a break inside them splits
 * the span (`[words\n]{.teal}`, `**bold\n**`), which a reader never means. So
 * the break goes outside: after a closing run, before an opening one. A break
 * between a span's words still splits it, and a span whose marks show (as
 * written, or a bare `[words]`) keeps the caret where it is drawn.
 */
export function breakOutside(m: LiveModel, tree: Tree, pos: number): number {
  let p = pos;
  // Innermost first, so a break leaves nested spans one at a time.
  for (const w of wrapsOver(m.text, tree, pos, pos)) {
    if (!(w.from < p && p < w.to)) continue;
    if (p === w.close.from) {
      const end = hiddenRunEnd(m, p);
      if (end < w.close.to) break;
      p = end;
    } else if (p === w.open.to) {
      const start = hiddenRunStart(m, p);
      if (start > w.open.from) break;
      p = start;
    } else break;
  }
  return p;
}

/**
 * The text a copy of [from, to] puts on the clipboard: the markdown of the
 * selection, with each span it cuts into closed again (a copy from the middle
 * of a bold word is bold), and the delimiters of a CriticMarkup span or an
 * autolink it cuts into left out (`dropWhenCut`), so a paste can never open a
 * suggestion it does not close, and part of an address copies as plain text.
 */
export function copyText(text: string, tree: Tree, from: number, to: number): string {
  const wraps = wrapsOver(text, tree, from, to).filter((w) => !(from <= w.from && to >= w.to));
  // Delimiters of the cut spans that drop them, left out of the copied text.
  const drop: { from: number; to: number }[] = [];
  let head = "";
  let tail = "";
  // Outermost first, so the openings nest the right way round.
  for (const w of [...wraps].reverse()) {
    if (w.dropWhenCut) {
      for (const m of [w.open, ...w.inner, w.close]) if (m.from >= from && m.to <= to) drop.push(m);
      continue;
    }
    if (from >= w.open.to) head += text.slice(w.open.from, w.open.to);
    if (to <= w.close.from) tail = text.slice(w.close.from, w.close.to) + tail;
  }
  let body = "";
  let p = from;
  for (const d of drop.sort((a, b) => a.from - b.from)) {
    if (d.from < p) continue;
    body += text.slice(p, d.from);
    p = d.to;
  }
  body += text.slice(p, to);
  return head + body + tail;
}

/** A Pandoc attribute block, `{.rounded}`, `{#id}`, `{width=4cm}`, which Live
 *  view hides. Use with `matchAll` only, which leaves the shared `lastIndex` be. */
export const ATTR_RE = /\{[.#][^{}\n]*\}|\{[a-z-]+=[^{}\n]*\}/g;

/** What Live view hides that a person may want to change, under the caret. */
export interface Hidden {
  /** The construct, shown as written for editing (`showHere`). */
  from: number;
  to: number;
  /** A markdown link or an address, a wikilink, a citation (shown as its
   *  reference), a Pandoc style: a span's `[words]{.teal}` or an attribute
   *  block on its own, or a footnote: a reference shown as its number, or its
   *  note's label. */
  kind: "link" | "wiki" | "cite" | "style" | "note";
  /** What the tooltip shows and Edit selects: a link's URL (inside any angle
   *  brackets), a wikilink's target, a citation's keys, a style's classes, a
   *  footnote's name. */
  address: string;
  addressFrom: number;
  /** Where a link goes, to follow from the tooltip: a link's URL, an
   *  address's as the page links it (`addressHref`), a wikilink's published page
   *  (`wikiLinkHref`). */
  href?: string;
  /** What the tooltip shows where that is not the address: at a footnote's
   *  reference, the note's words. */
  label?: string;
}

/**
 * The hidden construct the caret is in or against, or null. Live view never
 * shows these as written, so the tooltip over this is the one way to read and
 * edit them in place. A bare address shows as written, but is followed from
 * the same tooltip, like every other link. The markdown parser reads a wikilink, a citation's
 * brackets and a span as link labels without a URL, so each is found first.
 * Citations count only with the document's library, since without one they
 * show as written. Footnotes count only where they are numbered (`notes`, the
 * document's `scanNotes`): a reference shows its note's words, and the label
 * of a note's definition its name.
 */
export function hiddenAt(
  text: string,
  tree: Tree,
  pos: number,
  bib?: BibLibrary | null,
  notes?: Notes | null,
): Hidden | null {
  const lineFrom = text.lastIndexOf("\n", pos - 1) + 1;
  const nl = text.indexOf("\n", pos);
  const line = text.slice(lineFrom, nl < 0 ? text.length : nl);
  const at = (from: number, to: number, kind: Hidden["kind"], addressFrom: number, addressTo: number): Hidden => ({
    from,
    to,
    kind,
    address: text.slice(addressFrom, addressTo),
    addressFrom,
  });

  // A footnote's reference is drawn as one atom, so the caret is only ever
  // against it; its name is the text between `[^` and `]`.
  for (const r of notes?.refs ?? []) {
    if (r.n === null || pos < r.from || pos > r.to) continue;
    const def = notes?.defs.find((d) => d.n === r.n);
    const words = def ? text.slice(def.label.to, def.to).replace(/\s+/g, " ").trim() : "";
    return { ...at(r.from, r.to, "note", r.from + 2, r.to - 1), ...(words ? { label: words } : {}) };
  }
  for (const d of notes?.defs ?? []) {
    if (d.n === null || pos < d.label.from || pos > d.label.to) continue;
    const open = text.indexOf("[^", d.label.from) + 2;
    return at(d.label.from, d.label.to, "note", open, text.indexOf("]", open));
  }

  for (const w of wikiLinkSpans(line, lineFrom)) {
    if (w.embed || pos <= w.from || pos > w.to || inCodeAt(tree, w.from)) continue;
    const h = at(w.from, w.to, "wiki", w.target.from, w.target.to);
    const href = wikiLinkHref(h.address);
    return href ? { ...h, href } : h;
  }
  // A citation is drawn as one atom, so the caret is only ever against it.
  for (const c of bib ? citationSpans(line, bib, lineFrom) : []) {
    if (pos < c.from || pos > c.to || inCodeAt(tree, c.from)) continue;
    const bracketed = text[c.from] === "[";
    return at(c.from, c.to, "cite", c.from + (bracketed ? 1 : 0), c.to - (bracketed ? 1 : 0));
  }
  for (let n: SyntaxNode | null = tree.resolveInner(pos, -1); n; n = n.parent) {
    // An address is its own words: an autolink's between brackets Live view
    // hides, a bare one as written.
    const addr = drawnAddressAt(n, (a, b) => text.slice(a, b), notes);
    if (addr) {
      const edge = addr.bracketed ? 1 : 0;
      const h = at(addr.from, addr.to, "link", addr.from + edge, addr.to - edge);
      return { ...h, href: addressHref(h.address) };
    }
    if (n.name !== "Link") continue;
    const url = linkDestination(n);
    if (url) {
      const angled = text[url.from] === "<";
      const h = at(n.from, n.to, "link", url.from + (angled ? 1 : 0), url.to - (angled && text[url.to - 1] === ">" ? 1 : 0));
      return { ...h, href: h.address };
    }
    // A span, `[words]{.teal}`: its words show, its brackets and classes do not.
    const close = text[n.to] === "{" ? text.indexOf("}", n.to) : -1;
    if (close > 0 && close < (nl < 0 ? text.length : nl)) return at(n.from, close + 1, "style", n.to + 1, close);
    break;
  }
  // An attribute block on its own (a heading's, an image's), hidden as an atom.
  for (const m of line.matchAll(ATTR_RE)) {
    const from = lineFrom + (m.index ?? 0);
    const to = from + m[0].length;
    if (pos < from || pos > to || inCodeAt(tree, from)) continue;
    return at(from, to, "style", from + 1, to - 1);
  }
  return null;
}

/** Whether `pos` is in code, where markdown's characters are content. */
export function inCodeAt(tree: Tree, pos: number): boolean {
  for (let n: SyntaxNode | null = tree.resolveInner(pos, 1); n; n = n.parent) {
    if (/^(FencedCode|CodeBlock|CodeText|InlineCode)$/.test(n.name)) return true;
  }
  return false;
}
