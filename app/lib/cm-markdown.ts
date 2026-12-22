import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { LanguageSupport, syntaxTree } from "@codemirror/language";
import { Prec } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import type { BlockContext, Element, Line, MarkdownConfig, MarkdownParser } from "@lezer/markdown";
import { criticCloserLength, criticLead, criticSpanAt, isCriticOpenerAt, type CriticType } from "./critic";

/**
 * The editors' markdown parse: GFM (so tables and `~~strikethrough~~` parse),
 * with each CriticMarkup span a node of its own. The span is taken before any
 * markdown construct can claim its delimiters: without this, a substitution's
 * `{~~` and `~~}` read as GFM strikethrough, and Live view drew the
 * replacement struck through (in Final, accepted text looked deleted).
 *
 * A span's content is parsed as markdown, as before; its delimiters, and a
 * substitution's `~>`, are `CriticMark`s. Which characters a span covers is
 * `critic.ts`'s one grammar. Inline parsing runs a paragraph at a time, so a
 * span that crosses paragraphs is not a node here: its opener, closer and any
 * `~>` are lone `CriticMark`s, which still keeps markdown off them (GFM's
 * subscript would take a lone `~>`). Live view's styling and hiding read the
 * spans from the whole text (`criticSpans`), not from this.
 */
const NODE: Record<CriticType, string> = {
  addition: "CriticAddition",
  deletion: "CriticDeletion",
  substitution: "CriticSubstitution",
  highlight: "CriticHighlight",
  comment: "CriticComment",
};

const OPEN_BRACE = 123; // `{`
/** First characters of the closers `++}`, `--}`, `~~}`, `==}`, `<<}` and `~>`. */
const CLOSER_FIRST = new Set([43, 45, 126, 61, 60]);

/** The blocks a line's leading CriticMarkup can hide, and those of them that
 *  end a paragraph without a blank line before them, as CommonMark has it. */
const BEHIND_LEAD = /^(ATXHeading\d|BulletList|OrderedList|LetterItem|Blockquote|FencedCode|HorizontalRule)$/;
const INTERRUPTS = /^(ATXHeading\d|BulletList|Blockquote|FencedCode|HorizontalRule)$/;

/**
 * The block a line holds behind its leading CriticMarkup (`{++# Heading`,
 * `++}# Heading`, `{--- item`), by the parser's own reading of the rest of the
 * line, with the lead's ranges; null where there is no lead or the rest is
 * only paragraph text, which keeps the span inline (and whole) in its paragraph.
 */
function blockBehindLead(cx: BlockContext, line: Line) {
  if (line.next !== OPEN_BRACE && !CLOSER_FIRST.has(line.next)) return null;
  const lead = criticLead(line.text, line.pos);
  if (!lead.length) return null;
  const name = cx.parser.parse(line.text.slice(lead[lead.length - 1].to)).topNode.firstChild?.name ?? "";
  return BEHIND_LEAD.test(name) ? { name, lead } : null;
}

/** Whether a block named `name` is open around the line. */
function within(cx: BlockContext, name: string): boolean {
  for (let d = 0; d < cx.depth; d++) if (cx.parentType(d).name === name) return true;
  return false;
}

export const criticMarkupParse: MarkdownConfig = {
  defineNodes: [...Object.values(NODE), "CriticMark"],
  // A delimiter at the start of a line hides the line's block syntax, so a
  // heading inside or just after a long suggestion read as a paragraph with a
  // literal `#`. The lead becomes marks (a comment, a `CriticComment`), the
  // line's base moves past it, and the block parsers read the rest.
  parseBlock: [
    {
      name: "CriticLead",
      after: "IndentedCode",
      parse(cx, line) {
        const found = blockBehindLead(cx, line);
        if (!found) return false;
        for (const { from, to, comment } of found.lead) {
          const a = cx.lineStart + from;
          const b = cx.lineStart + to;
          cx.addElement(
            comment
              ? cx.elt("CriticComment", a, b, [cx.elt("CriticMark", a, a + 3), cx.elt("CriticMark", b - 3, b)])
              : cx.elt("CriticMark", a, b),
          );
        }
        line.moveBase(found.lead[found.lead.length - 1].to);
        return null;
      },
      endLeaf: (cx, line) => {
        const name = blockBehindLead(cx, line)?.name ?? "";
        // A number or letter ends a paragraph only where a list is open.
        return INTERRUPTS.test(name) || (/^(OrderedList|LetterItem)$/.test(name) && within(cx, name));
      },
    },
  ],
  parseInline: [
    {
      name: "CriticMarkup",
      before: "Strikethrough",
      parse(cx, next, pos) {
        if (next !== OPEN_BRACE && !CLOSER_FIRST.has(next)) return -1;
        const i = pos - cx.offset;
        const mark = (from: number, to: number) => cx.elt("CriticMark", from, to);
        if (next !== OPEN_BRACE) {
          const len = criticCloserLength(cx.text, i);
          return len ? cx.addElement(mark(pos, pos + len)) : -1;
        }
        if (!isCriticOpenerAt(cx.text, i)) return -1;
        const s = criticSpanAt(cx.text, i, cx.offset);
        if (!s) return cx.addElement(mark(pos, pos + 3));
        const inner = (from: number, to: number): Element[] => cx.parser.parseInline(cx.slice(from, to), from);
        const body = s.sep
          ? [...inner(s.contentFrom, s.sep.from), mark(s.sep.from, s.sep.to), ...inner(s.sep.to, s.contentTo)]
          : inner(s.contentFrom, s.contentTo);
        return cx.addElement(
          cx.elt(NODE[s.type], s.from, s.to, [mark(s.from, s.contentFrom), ...body, mark(s.contentTo, s.to)]),
        );
      },
    },
  ],
};

/** A lettered item's marker at `text[pos]`, `a.`, `a)`, `A)` or `A.` with two
 *  spaces after it, and a space or the line's end next (`lists.ts` has why). */
const LETTER_MARK = /^(?:[a-z][.)]|[A-Z]\)|[A-Z]\.(?=[ \t]{2}|[ \t]*$))(?=[ \t]|$)/;

/**
 * Lettered lists: each `a. words` is a `LetterItem`, a block that holds what is
 * indented under it as a `ListItem` does. The items of a list are siblings, and
 * `listItemMark` (`lists.ts`) says which make a list. As with a number, only
 * the first letter opens one straight after a paragraph's line.
 */
const letterList: MarkdownConfig = {
  defineNodes: [
    {
      name: "LetterItem",
      block: true,
      composite(_cx, line, value) {
        if (line.indent < line.baseIndent + value && line.next > -1) return false;
        line.moveBaseColumn(line.baseIndent + value);
        return true;
      },
    },
  ],
  parseBlock: [
    {
      name: "LetterList",
      after: "OrderedList",
      parse(cx, line) {
        const mark = LETTER_MARK.exec(line.text.slice(line.pos));
        if (!mark) return false;
        const from = line.pos;
        const to = from + mark[0].length;
        const after = line.countIndent(to, from, line.indent);
        const words = line.countIndent(line.skipSpace(to), to, after);
        // Text set far off its marker is indented code in the item, as for a number.
        const base = words >= after + 5 || line.skipSpace(to) >= line.text.length ? after + 1 : words;
        cx.startComposite("LetterItem", line.basePos, base - line.baseIndent);
        cx.addElement(cx.elt("ListMark", cx.lineStart + from, cx.lineStart + to));
        line.moveBaseColumn(base);
        return null;
      },
      endLeaf(cx, line) {
        const mark = LETTER_MARK.exec(line.text.slice(line.pos));
        if (!mark) return false;
        const empty = line.skipSpace(line.pos + mark[0].length) >= line.text.length;
        return within(cx, "LetterItem") || (!empty && /^a/i.test(mark[0]));
      },
    },
  ],
};

/** Enter in a lettered item starts the next one, and in an empty one ends the
 *  list, as the markdown keymap does for a number or a bullet. */
export function continueLetterItem(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  if (state.readOnly || !sel.empty || state.selection.ranges.length !== 1) return false;
  const line = state.doc.lineAt(sel.head);
  // The last marker on the line is the one its words belong to.
  let mark: SyntaxNode | null = null;
  syntaxTree(state).iterate({
    from: line.from,
    to: line.to,
    enter: (n) => {
      if (n.name === "ListMark" && n.from >= line.from && n.to <= line.to) mark = n.node;
    },
  });
  if (!mark) return false;
  const { from: markFrom, to: markTo, parent: item } = mark as SyntaxNode;
  if (item?.name !== "LetterItem" || sel.head < markTo) return false;
  const typed = state.sliceDoc(markFrom, markTo);
  // A lone letter other than the first may be an initial, not a list.
  if (!/^a/i.test(typed) && item.prevSibling?.name !== "LetterItem") return false;
  if (!state.sliceDoc(markTo, line.to).trim()) {
    view.dispatch({ changes: { from: markFrom, to: line.to }, selection: { anchor: markFrom }, userEvent: "input", scrollIntoView: true });
    return true;
  }
  const next = /^z/i.test(typed) ? typed[0] : String.fromCharCode(typed.charCodeAt(0) + 1);
  const gap = /^[ \t]*/.exec(state.sliceDoc(markTo, line.to))![0];
  const indent = state.sliceDoc(line.from, markFrom).replace(/[^\s>]/g, "");
  const insert = `${state.lineBreak}${indent}${next}${typed[1]}${gap}`;
  view.dispatch({ changes: { from: sel.head, insert }, selection: { anchor: sel.head + insert.length }, userEvent: "input", scrollIntoView: true });
  return true;
}

/** The markdown support both editors load. */
export function editorMarkdown(config: Omit<NonNullable<Parameters<typeof markdown>[0]>, "base" | "extensions"> = {}) {
  const md = markdown({ ...config, base: markdownLanguage, extensions: [criticMarkupParse, letterList] });
  return new LanguageSupport(md.language, [Prec.high(keymap.of([{ key: "Enter", run: continueLetterItem }])), md.support]);
}

/** The same parse without an editor, for the pure functions and their tests. */
export const editorParser = (markdownLanguage.parser as MarkdownParser).configure([criticMarkupParse, letterList]);
