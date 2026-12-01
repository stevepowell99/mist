import { stringify, parse } from "yaml";
import type { ThreadData } from "~/shared/types";
import { criticSpans } from "./critic";

const FRONTMATTER_RE = /^---\n([\s\S]*?\n)---\n\n?/;

/** Parse a bare YAML string (no `---` fences) to an object, tolerating errors. */
function parseYaml(yamlStr: string): Record<string, unknown> {
  try {
    const result = parse(yamlStr);
    return result && typeof result === "object" ? result : {};
  } catch {
    return {};
  }
}

export function stripFrontmatter(markdown: string): string {
  return markdown.replace(FRONTMATTER_RE, "");
}

/** The exact inner YAML text of the frontmatter (between the --- fences), or "". */
export function rawFrontmatter(markdown: string): string {
  const m = FRONTMATTER_RE.exec(markdown);
  return m ? m[1] : "";
}

/**
 * A document as a file: its frontmatter exactly as written, a blank line, then
 * the body. Comments are CriticMarkup in the body (`cm-comments.ts`), so
 * nothing is folded in. A `mist:` block an earlier gmist wrote is ordinary
 * frontmatter now, kept as it is. `frontmatter` stands in only when the text
 * has none of its own: the earliest rooms kept it in a meta map.
 */
export function fileText(markdown: string, frontmatter = ""): string {
  const body = stripFrontmatter(markdown);
  const raw = rawFrontmatter(markdown) || frontmatter;
  if (!raw.trim()) return body;
  return `---\n${raw.endsWith("\n") ? raw : `${raw}\n`}---\n\n${body}`;
}

/** Raw frontmatter text without its top-level `mist:` block, the rest verbatim. */
export function stripMistKey(raw: string): string {
  const cleaned = raw.replace(/^mist:[^\n]*\n(?:[ \t]+[^\n]*\n?)*/m, "");
  return cleaned.trim() === "" ? "" : cleaned;
}

/** The top-level `mist:` block of raw frontmatter text, verbatim, or "". */
function mistBlock(raw: string): string {
  return /^mist:[^\n]*\n(?:[ \t]+[^\n]*\n?)*/m.exec(raw)?.[0] ?? "";
}

/**
 * `text` with its `mist:` block made `source`'s. Nothing writes that block any
 * more, so a save that changes it comes from a tab still running the gmist that
 * folded comment threads into it (opened before 1 December 2026), and would
 * overwrite the comment history a file holds there. The room keeps its own.
 */
export function keepMistBlock(text: string, source: string): string {
  const raw = rawFrontmatter(text);
  const want = mistBlock(rawFrontmatter(source));
  if (mistBlock(raw) === want) return text;
  const head = [stripMistKey(raw), want]
    .filter((s) => s.trim())
    .map((s) => (s.endsWith("\n") ? s : `${s}\n`))
    .join("");
  const body = stripFrontmatter(text);
  return head ? `---\n${head}---\n\n${body}` : body;
}

interface SerializedThread {
  comment: string;
  highlight?: string;
  author: string;
  color: string;
  created: string;
  resolved: boolean;
  replies?: {
    author: string;
    color: string;
    text: string;
    created: string;
  }[];
}

/** Threads in the order that gmist's editor saved them: those whose comment is
 *  in the text by where it is, then the rest by age. */
function inSavedOrder(body: string, threads: ThreadData[]): ThreadData[] {
  const notes = criticSpans(body)
    .filter((s) => s.type === "comment")
    .map((s) => ({ text: body.slice(s.contentFrom, s.contentTo), at: s.from }));
  const used = new Set<number>();
  const placed = [...threads]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((t) => {
      const i = notes.findIndex((n, j) => !used.has(j) && n.text === t.commentText);
      if (i >= 0) used.add(i);
      return { t, at: i >= 0 ? notes[i].at : null };
    });
  placed.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.t.createdAt - b.t.createdAt);
  return placed.map((p) => p.t);
}

/**
 * The file a room made before 1 December 2026 would have saved: its text with
 * the comment threads of its `threads` map folded into a `mist:` block, in the
 * editor's order, so a room that has changed nothing gives back the file it
 * last saved. Used once per such room, to move that block into the room's text
 * (`DocumentAgent.foldLegacyThreads`).
 */
export function foldThreads(markdown: string, unordered: ThreadData[], baseFrontmatter = ""): string {
  const body = stripFrontmatter(markdown);
  const raw = baseFrontmatter || rawFrontmatter(markdown);
  if (unordered.length === 0) return fileText(markdown, baseFrontmatter);
  const threads = inSavedOrder(body, unordered);
  const existing = { ...parseYaml(raw) };
  const serialized: SerializedThread[] = threads.map((t) => {
    const entry: SerializedThread = {
      comment: t.commentText,
      author: t.author.name,
      color: t.author.color,
      created: new Date(t.createdAt).toISOString(),
      resolved: t.resolved,
    };
    if (t.highlightText) entry.highlight = t.highlightText;
    if (t.replies.length > 0) {
      entry.replies = t.replies.map((r) => ({
        author: r.author.name,
        color: r.author.color,
        text: r.text,
        created: new Date(r.createdAt).toISOString(),
      }));
    }
    return entry;
  });
  // The author's own frontmatter stays as written, with the `mist:` block
  // spliced in beside it, as the earlier gmist wrote it.
  const existingMist =
    existing.mist && typeof existing.mist === "object" ? { ...(existing.mist as Record<string, unknown>) } : {};
  delete existingMist.threads;
  const mistYaml = stringify({ mist: { ...existingMist, threads: serialized } }, { lineWidth: 0 });
  const kept = stripMistKey(raw);
  const nl = "\n";
  const keptText = kept.trim() ? (kept.endsWith(nl) ? kept : kept + nl) : "";
  return `---${nl}${keptText}${mistYaml}---${nl}${nl}${body}`;
}
