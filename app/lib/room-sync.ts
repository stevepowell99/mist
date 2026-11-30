/**
 * What a Drive-bound room may do about the file in Drive: the decisions, with
 * no I/O, so the agent (`agents/document.ts`) acts on them and tests can read
 * them as a table.
 *
 * Three texts meet here:
 *
 *  - `room`: what the room holds now (the editor's text, or what a save would
 *    write);
 *  - `base`: the text the room last adopted from Drive or saved to it
 *    (`lastCommitMd`), so the version both sides last agreed on;
 *  - `drive`: what Drive holds now.
 *
 * Every comparison is on content (`fileKey`), never on a revision id, a
 * timestamp or the bytes: Drive for Desktop re-uploads unchanged bytes under
 * a new revision id, and the editor rewrites the `mist:` block's YAML on every
 * save of a document with comments. Content is the whole file: the body, the
 * file's own frontmatter, and the comment threads, since a reply or a
 * resolve made outside the room changes only the `mist:` block.
 *
 * The rules are local mode's (`useFileSync`, `outside-change.ts`), carried
 * over: follow the file when following loses nothing, never resolve a
 * divergence, and do not take a revert or a wipe silently.
 */
import { deserializeThreads, stripFrontmatter } from "./thread-serialization";
import { shouldOfferRatherThanTake } from "./outside-change";
import { quickHash } from "~/shared/hash";
import type { ThreadData } from "~/shared/types";

/** Why the room is holding its writes and asking which version to keep. */
export type DivergeReason =
  /** The room and Drive have both changed since they last agreed. */
  | "both"
  /** Drive went back to a version this room has already saved or adopted. */
  | "reverted"
  /** Drive's version is materially shorter than the room's. */
  | "shrank";

/** A comment thread as people wrote and decided it: the comment, its
 *  highlight, who wrote it, whether it is resolved, and the replies. Ids and
 *  timestamps are left out: reading a file gives its threads new ids, and a
 *  thread written without a time is given the time it is read. */
export function threadKey(t: ThreadData): string {
  return JSON.stringify([
    t.commentText,
    t.highlightText ?? null,
    t.author.name,
    t.author.color,
    t.resolved,
    t.replies.map((r) => [r.author.name, r.author.color, r.text]),
  ]);
}

/** The content of a file in one comparable form: the body, the file's own
 *  frontmatter as written (the `mist:` block taken out), and its threads by
 *  `threadKey`, sorted, since a file lists them in document order. */
export function fileKey(text: string): string {
  const { body, threads, frontmatter } = deserializeThreads(text);
  return JSON.stringify([body, frontmatter.trimEnd(), threads.map(threadKey).sort()]);
}

/** `fileKey` without the threads: all that a baseline recorded before
 *  baselines held the whole file (its `mist:` block was left out) can vouch for. */
export function keyWithoutThreads(text: string): string {
  const { body, frontmatter } = deserializeThreads(text);
  return JSON.stringify([body, frontmatter.trimEnd()]);
}

/** A version's identity, for the set of versions a room has saved or adopted.
 *  The body's length rides along so two versions must also be the same size
 *  to collide. */
export function contentKey(text: string): string {
  return `${stripFrontmatter(text).length}:${quickHash(fileKey(text))}`;
}

export type UpstreamAction =
  /** Drive holds the baseline's content: nothing changed outside, at most the
   *  revision id (a re-upload). Re-anchor to Drive's revision. */
  | { kind: "current" }
  /** Drive changed, to exactly the content the room holds. Re-anchor. */
  | { kind: "matches-room" }
  /** Drive changed and the room has nothing that taking it would lose. */
  | { kind: "adopt" }
  /** Taking Drive's version would lose something: hold writes and ask. */
  | { kind: "ask"; reason: DivergeReason };

/** What to do about Drive's text when the room looks at it (on connect, on a
 *  poll). `room` is the room as a file, threads included. `seen` holds
 *  `contentKey`s of versions this room has saved or adopted. */
export function upstreamAction({
  room,
  base,
  drive,
  seen,
}: {
  room: string;
  base: string | null;
  drive: string;
  seen: ReadonlySet<string>;
}): UpstreamAction {
  const driveKey = fileKey(drive);
  const roomKey = fileKey(room);
  const baseKey = base == null ? null : fileKey(base);
  if (driveKey === baseKey) return { kind: "current" };
  if (driveKey === roomKey) return { kind: "matches-room" };
  // A room with no baseline (made before one was recorded) cannot show it has
  // nothing unsaved, so it counts as having edits.
  const dirty = baseKey == null || roomKey !== baseKey;
  const reverted = seen.has(contentKey(drive));
  const offer = shouldOfferRatherThanTake({
    dirty,
    reverted,
    currentLength: stripFrontmatter(room).length,
    incomingLength: stripFrontmatter(drive).length,
  });
  if (!offer) return { kind: "adopt" };
  return { kind: "ask", reason: dirty ? "both" : reverted ? "reverted" : "shrank" };
}

export type SaveAction = { kind: "write" } | { kind: "ask"; reason: DivergeReason };

/**
 * May `pending` be written over what Drive holds now?
 *
 * Only when Drive still holds the baseline's content, so the write replaces
 * nothing the room has not seen. Drive already holding the pending content
 * is the one other safe case: writing it loses nothing. Anything else means
 * Drive changed since the room last agreed with it, and the room has changed
 * too, so the write is refused and the person is asked.
 */
export function saveAction({
  pending,
  base,
  drive,
  seen,
}: {
  pending: string;
  base: string | null;
  drive: string;
  seen: ReadonlySet<string>;
}): SaveAction {
  const driveKey = fileKey(drive);
  if (base != null && driveKey === fileKey(base)) return { kind: "write" };
  if (driveKey === fileKey(pending)) return { kind: "write" };
  return { kind: "ask", reason: seen.has(contentKey(drive)) ? "reverted" : "both" };
}
