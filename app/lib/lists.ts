import type { SyntaxNode, Tree } from "@lezer/common";
import { editorParser } from "./cm-markdown";

/**
 * Numbered and lettered lists: the one reading of what number each item has,
 * for Live view and the rendered page alike. As markdown has it, a list counts
 * on from its first item whatever the later items are typed as, so `1) 1) 6)`
 * reads 1) 2) 3) and `a. a. m.` reads a. b. c.
 *
 * - The delimiter, `.` or `)`, shows as typed. A change of it, or of case, starts
 *   a new list, as CommonMark has it for numbers.
 * - A letter opens a list only with another item after it, so a lone `a. ` stays
 *   as typed, and a capital with a full stop needs two spaces after it, as in
 *   Pandoc, or lines starting with initials (`B. Russell`) would be a list. The
 *   parse is `letterList` in `cm-markdown.ts`.
 */

export type ListStyle = "decimal" | "lower" | "upper";

export interface ListItemMark {
  /** The marker as typed, `6)`. */
  from: number;
  to: number;
  /** Where the item's words start, or null when it opens with another block. */
  words: number | null;
  /** The number it has, and that as shown, `3)`. */
  n: number;
  label: string;
  style: ListStyle;
  delim: string;
  /** The list's first item, whose marker as typed sets the start. */
  first: boolean;
}

type Read = (from: number, to: number) => string;

const MARK = /^(?:(\d{1,9})|([a-z])|([A-Z]))([.)])$/;

function parseMark(text: string): { n: number; style: ListStyle; delim: string } | null {
  const m = MARK.exec(text);
  if (!m) return null;
  if (m[1]) return { n: Number(m[1]), style: "decimal", delim: m[4] };
  return { n: (m[2] ?? m[3]).toLowerCase().charCodeAt(0) - 96, style: m[2] ? "lower" : "upper", delim: m[4] };
}

/** 1 to a, 26 to z, 27 to aa, as CSS's `lower-alpha` counts. */
function letters(n: number): string {
  let out = "";
  for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) out = String.fromCharCode(97 + ((k - 1) % 26)) + out;
  return out;
}

export function listLabel(n: number, style: ListStyle, delim: string): string {
  const s = style === "decimal" ? String(n) : letters(n);
  return (style === "upper" ? s.toUpperCase() : s) + delim;
}

const markOf = (item: SyntaxNode, read: Read) => {
  const mark = item.getChild("ListMark");
  const m = mark && parseMark(read(mark.from, mark.to));
  return m ? { ...m, node: mark } : null;
};

/**
 * The item of a numbered or lettered list, or null for any other node. An item
 * `skip` answers true for is not counted: one a reading view does not show.
 */
export function listItemMark(item: SyntaxNode, read: Read, skip: (item: SyntaxNode) => boolean = () => false): ListItemMark | null {
  const lettered = item.name === "LetterItem";
  if (!lettered && !(item.name === "ListItem" && item.parent?.name === "OrderedList")) return null;
  const own = markOf(item, read);
  if (!own) return null;
  /** The neighbour in the same list. A numbered list is one node, except where
   *  a suggestion opens or closes at the start of an item's line (`{++1) x`):
   *  its delimiters stand between two lists there, as between lettered items. */
  const next = (node: SyntaxNode, forward: boolean): SyntaxNode | null => {
    const step = (x: SyntaxNode) => (forward ? x.nextSibling : x.prevSibling);
    const past = (x: SyntaxNode | null) => {
      while (x && /^(CriticMark|CriticComment|QuoteMark)$/.test(x.name)) x = step(x);
      return x;
    };
    let s = past(step(node));
    if (!s && !lettered && node.parent) {
      const list = past(step(node.parent));
      if (list?.name === "OrderedList") s = forward ? list.firstChild : list.lastChild;
    }
    if (!s || s.name !== item.name) return null;
    const m = markOf(s, read);
    return m && m.style === own.style && m.delim === own.delim ? s : null;
  };
  let before = 0;
  let start = own.n;
  for (let s = next(item, false); s; s = next(s, false)) {
    if (skip(s)) continue;
    before++;
    start = markOf(s, read)?.n ?? start;
  }
  if (lettered && !before && !next(item, true)) return null;
  const n = start + before;
  const words = own.node.nextSibling;
  return {
    from: own.node.from,
    to: own.node.to,
    words: words?.name === "Paragraph" ? words.from : null,
    n,
    label: listLabel(n, own.style, own.delim),
    style: own.style,
    delim: own.delim,
    first: before === 0,
  };
}

/** Text that may hold a list to mark, to skip the parse where it has none. */
const ANY = /(?:^|[ \t>{}+=~-])(?:\d{1,9}\)|[A-Za-z][.)])[ \t]/m;

/**
 * The text with its lists as the markdown renderers can take them, which know
 * only numbers and always print a full stop: a lettered item is given its
 * number, and an empty `<span class="ol-…">` in a list's words says how its
 * markers print (`deck-base.css`). A list numbered `1.` needs nothing.
 */
export function markLists(text: string, tree: Tree | null = null): string {
  if (!ANY.test(text)) return text;
  const read: Read = (a, b) => text.slice(a, b);
  const edits: { from: number; to: number; insert: string }[] = [];
  (tree ?? editorParser.parse(text)).iterate({
    enter: (node) => {
      if (node.name !== "ListItem" && node.name !== "LetterItem") return;
      const m = listItemMark(node.node, read);
      if (!m || (m.style === "decimal" && m.delim === ".")) return;
      // Only the first item's number counts. The others keep to one figure, so
      // a marker is as wide as the letter was and what is indented under the
      // item stays in it.
      if (m.style !== "decimal") edits.push({ from: m.from, to: m.to, insert: `${m.first ? m.n : Math.min(m.n, 9)}${m.delim}` });
      const cls = `ol-${m.style}${m.delim === ")" ? "-paren" : ""}`;
      if (m.words !== null) edits.push({ from: m.words, to: m.words, insert: `<span class="${cls}"></span>` });
    },
  });
  let out = "";
  let p = 0;
  for (const e of edits.sort((a, b) => a.from - b.from)) {
    out += text.slice(p, e.from) + e.insert;
    p = e.to;
  }
  return out + text.slice(p);
}
