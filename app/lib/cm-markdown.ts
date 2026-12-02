import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import type { Element, MarkdownConfig, MarkdownParser } from "@lezer/markdown";
import { criticCloserLength, criticSpanAt, isCriticOpenerAt, type CriticType } from "./critic";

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

export const criticMarkupParse: MarkdownConfig = {
  defineNodes: [...Object.values(NODE), "CriticMark"],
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

/** The markdown support both editors load. */
export function editorMarkdown(config: Omit<NonNullable<Parameters<typeof markdown>[0]>, "base" | "extensions"> = {}) {
  return markdown({ ...config, base: markdownLanguage, extensions: [criticMarkupParse] });
}

/** The same parse without an editor, for the pure functions and their tests. */
export const editorParser = (markdownLanguage.parser as MarkdownParser).configure([criticMarkupParse]);
