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
 * Every comparison is on the body (`stripFrontmatter`), never on a revision id
 * or a timestamp: Drive for Desktop re-uploads unchanged bytes under a new
 * revision id, and the editor rewrites the frontmatter's YAML on every save
 * of a document with comments, so neither tells whether the text changed.
 *
 * The rules are local mode's (`useFileSync`, `outside-change.ts`), carried
 * over: follow the file when following loses nothing, never resolve a
 * divergence, and do not take a revert or a wipe silently.
 */
import { stripFrontmatter } from "./thread-serialization";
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

/** A body's identity, for the set of bodies a room has saved or adopted. The
 *  length rides along so two bodies must also be the same size to collide. */
export function bodyKey(text: string): string {
  const body = stripFrontmatter(text);
  return `${body.length}:${quickHash(body)}`;
}

export type UpstreamAction =
  /** Drive's body is the baseline's: nothing changed outside, at most the
   *  revision id (a re-upload). Re-anchor to Drive's revision. */
  | { kind: "current" }
  /** Drive changed, to exactly the body the room holds. Re-anchor. */
  | { kind: "matches-room" }
  /** Drive changed and the room has nothing that taking it would lose. */
  | { kind: "adopt" }
  /** Taking Drive's version would lose something: hold writes and ask. */
  | { kind: "ask"; reason: DivergeReason };

/** What to do about Drive's text when the room looks at it (on connect, on a
 *  poll). `seen` holds `bodyKey`s of bodies this room has saved or adopted. */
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
  const driveBody = stripFrontmatter(drive);
  const roomBody = stripFrontmatter(room);
  if (base != null && driveBody === stripFrontmatter(base)) return { kind: "current" };
  if (driveBody === roomBody) return { kind: "matches-room" };
  // A room with no baseline (made before one was recorded) cannot show it has
  // nothing unsaved, so it counts as having edits.
  const dirty = base == null || roomBody !== stripFrontmatter(base);
  const reverted = seen.has(bodyKey(drive));
  const offer = shouldOfferRatherThanTake({
    dirty,
    reverted,
    currentLength: roomBody.length,
    incomingLength: driveBody.length,
  });
  if (!offer) return { kind: "adopt" };
  return { kind: "ask", reason: dirty ? "both" : reverted ? "reverted" : "shrank" };
}

export type SaveAction = { kind: "write" } | { kind: "ask"; reason: DivergeReason };

/**
 * May `pending` be written over what Drive holds now?
 *
 * Only when Drive's body is still the baseline's, so the write replaces
 * nothing the room has not seen. Drive already holding the pending body is
 * the one other safe case: writing it loses no text. Anything else means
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
  const driveBody = stripFrontmatter(drive);
  if (base != null && driveBody === stripFrontmatter(base)) return { kind: "write" };
  if (driveBody === stripFrontmatter(pending)) return { kind: "write" };
  return { kind: "ask", reason: seen.has(bodyKey(drive)) ? "reverted" : "both" };
}
