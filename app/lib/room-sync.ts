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
 * Every comparison is on content (`fileKey`), never on a revision id or a
 * timestamp: Drive for Desktop re-uploads unchanged bytes under a new revision
 * id. Content is the whole file, the body and the frontmatter as written;
 * comments are text in the body (`cm-comments.ts`).
 *
 * The rules are local mode's (`useFileSync`, `outside-change.ts`), carried
 * over: follow the file when following loses nothing, never resolve a
 * divergence, and do not take a revert or a wipe silently.
 */
import { rawFrontmatter, stripFrontmatter, stripMistKey } from "./thread-serialization";
import { shouldOfferRatherThanTake } from "./outside-change";
import { quickHash } from "~/shared/hash";

/** Why the room is holding its writes and asking which version to keep. */
export type DivergeReason =
  /** The room and Drive have both changed since they last agreed. */
  | "both"
  /** Drive went back to a version this room has already saved or adopted. */
  | "reverted"
  /** Drive's version is materially shorter than the room's. */
  | "shrank";

/** The content of a file in one comparable form: the body, and the
 *  frontmatter as written, its trailing blank lines aside. */
export function fileKey(text: string): string {
  return JSON.stringify([stripFrontmatter(text), rawFrontmatter(text).trimEnd()]);
}

/** `fileKey` without the `mist:` block: all that a baseline recorded before
 *  baselines held the whole file (that block was left out) can vouch for. */
export function keyWithoutThreads(text: string): string {
  return JSON.stringify([stripFrontmatter(text), stripMistKey(rawFrontmatter(text)).trimEnd()]);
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
