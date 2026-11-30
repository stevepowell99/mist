import { Agent } from "agents";
import type { Connection, ConnectionContext, WSMessage } from "agents";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { MSG_SYNC, MSG_AWARENESS, DOC_FORMAT_VERSION } from "../app/shared/constants";
import type { DocRole, DriveMeta, ThreadData } from "../app/shared/types";
import { type DocBackend, DriveBackend } from "../app/lib/backend.server";
import { type DriveEnv, type DriveGrant, driveConfigured } from "../app/lib/google.server";
import { INTERNAL_HEADER, SHARING_TTL_MS } from "../app/shared/constants";
import { quickHash } from "../app/shared/hash";
import { stampDocId, isContaminated } from "../app/shared/doc-integrity";
import { stripFrontmatter, deserializeThreads, serializeThreads, rawFrontmatter } from "../app/lib/thread-serialization";
import {
  contentKey,
  fileKey,
  keyWithoutThreads,
  saveAction,
  threadKey,
  upstreamAction,
  type DivergeReason,
} from "../app/lib/room-sync";
import type { OverwrittenRevision } from "../app/lib/google.server";

/**
 * Durable Objects SQLite accepts Uint8Array for BLOB columns via the
 * template literal API, but the type signature expects string. This
 * helper makes the cast explicit and grep-able.
 */
function sqlBlob(data: Uint8Array): string {
  return data as unknown as string;
}

function textBlob(text: string): string {
  return sqlBlob(new TextEncoder().encode(text));
}

const KEY_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const KEY_LENGTH = 24;

// Origin tag for Y.Text mutations the relay itself makes (pulling a fresh
// version from Drive). The update handler broadcasts these to every client; a
// client-originated update is already relayed in onMessage, so only server ones
// need this path.
const SERVER_ORIGIN = "mist-server";

// Don't re-read Drive on every reconnect storm or every open tab's poll; one
// check per this window is enough to catch an external edit.
const UPSTREAM_CHECK_MS = 10_000;

// How many bodies the room remembers having saved or adopted, to tell a revert
// (Drive put back to one of them) from somebody's new work.
const SEEN_CAP = 30;

/** The divergence a room is holding its writes for, as stored and broadcast. */
interface Divergence {
  reason: DivergeReason;
  /** Characters in Drive's body and in the room's, for the chooser. */
  driveChars: number;
  roomChars: number;
}

const isChangedUpstream = (err: unknown) => err instanceof Error && /changed upstream/.test(err.message);
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function generateSecretKey(): string {
  const bytes = new Uint8Array(KEY_LENGTH);
  crypto.getRandomValues(bytes);
  let key = "";
  for (const b of bytes) key += KEY_CHARS[b % KEY_CHARS.length];
  return key;
}

/** The JSON a create/open POST carries: the file's content and metadata. */
interface SeedBody {
  content?: string;
  threads?: unknown[];
  /** A Drive file as read, `mist:` block included: the room's baseline. */
  file?: string;
  drive?: DriveMeta;
  driveVersion?: string | null;
}

class DocumentAgent extends Agent {
  private doc: Y.Doc | null = null;
  private awareness: awarenessProtocol.Awareness | null = null;
  // Wall-clock of the last Drive upstream check, to throttle reconnect storms.
  private lastUpstreamCheck = 0;
  /** The Yjs client ids each WebSocket has announced. Awareness is keyed by the
   *  Yjs client id, which the browser generates and which has nothing to do with
   *  the Agents SDK connection id, so a close can only clear the right entries by
   *  remembering what that connection announced. */
  private clientsByConnection = new Map<string, Set<number>>();

  /** The role a connection's key gave it, kept on the connection's own state,
   *  which survives the object hibernating while the socket stays open.
   *  Choosing which version to keep needs the edit link: a suggest-link visitor
   *  cannot overwrite Drive, or replace the room's text, on everyone's behalf. */
  private roleOf(connection: Connection): DocRole | null {
    const state = connection.state as { role?: DocRole } | null | undefined;
    return state?.role ?? null;
  }

  private ensureInitialised(): { doc: Y.Doc; awareness: awarenessProtocol.Awareness } {
    if (this.doc && this.awareness) {
      return { doc: this.doc, awareness: this.awareness };
    }

    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);

    // Note which connection announced which Yjs client id, so onClose can drop
    // exactly those states. Without it a disconnected editor stays in the
    // awareness map and every later client is told about a peer that is not
    // there, complete with its stale cursor and selection.
    this.awareness.on(
      "update",
      (
        { added, updated }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        const id = (origin as { id?: unknown } | null)?.id;
        if (typeof id !== "string") return; // a server-side change, not a client
        const seen = this.clientsByConnection.get(id) ?? new Set<number>();
        for (const client of [...added, ...updated]) seen.add(client);
        this.clientsByConnection.set(id, seen);
      },
    );

    // Create table if needed
    this.sql`
      CREATE TABLE IF NOT EXISTS doc_state (
        key TEXT PRIMARY KEY,
        value BLOB
      )
    `;
    // A diagnostic trail of sync decisions (open / adopt / conflict / save), so a
    // "why is it showing the old version" can be answered after the fact.
    this.sql`
      CREATE TABLE IF NOT EXISTS sync_log (
        ts INTEGER,
        event TEXT,
        detail TEXT
      )
    `;

    // Load persisted state
    const rows = this.sql<{ value: ArrayBuffer }>`
      SELECT value FROM doc_state WHERE key = 'state'
    `;

    if (rows.length > 0 && rows[0].value) {
      const state = new Uint8Array(rows[0].value);
      Y.applyUpdate(this.doc, state);
    }

    // Persist on every update, unless the doc has been contaminated by another
    // document's content (the cross-doc Yjs merge bug). Persisting corrupted
    // state is what concatenated files, so refuse it: the last clean snapshot
    // stays in storage and the DO reverts to it on its next load.
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (this.isContaminated()) return;
      const state = Y.encodeStateAsUpdate(this.doc!);
      this.sql`
        INSERT INTO doc_state (key, value) VALUES ('state', ${sqlBlob(state)})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `;
      // A relay-made change (Drive pull) has no client message to relay, so push
      // it to every connection as a sync update; client changes already relay in
      // onMessage.
      if (origin === SERVER_ORIGIN) this.broadcastUpdate(update);
    });

    return { doc: this.doc, awareness: this.awareness };
  }

  /**
   * Structural integrity check. At seed the doc is stamped with its own id
   * (meta.docId === this DO's name). If a client ever merges a different
   * document's content in, that stamp no longer matches, which is the signal
   * that this doc has been contaminated and must not be persisted or broadcast.
   * Legacy docs predating the stamp have no docId and are treated as clean.
   */
  private isContaminated(): boolean {
    return this.doc ? isContaminated(this.doc, this.name) : false;
  }

  private readStoredText(key: string): string | null {
    const rows = this.sql<{ value: ArrayBuffer }>`
      SELECT value FROM doc_state WHERE key = ${key}
    `;
    return rows.length > 0 ? new TextDecoder().decode(new Uint8Array(rows[0].value)) : null;
  }

  private storeText(key: string, text: string): void {
    this.sql`
      INSERT INTO doc_state (key, value) VALUES (${key}, ${textBlob(text)})
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `;
  }

  private deleteStored(key: string): void {
    this.sql`DELETE FROM doc_state WHERE key = ${key}`;
  }

  /** Append a sync event to the diagnostic trail, pruned to the last 200. */
  private logSync(event: string, detail = ""): void {
    try {
      this.sql`INSERT INTO sync_log (ts, event, detail) VALUES (${Date.now()}, ${event}, ${detail})`;
      this.sql`DELETE FROM sync_log WHERE rowid NOT IN (SELECT rowid FROM sync_log ORDER BY ts DESC LIMIT 200)`;
    } catch {
      // diagnostics are best-effort; never let logging break a sync path
    }
  }

  private readSyncLog(): { ts: number; event: string; detail: string }[] {
    const rows = this.sql<{ ts: number; event: string; detail: string }>`
      SELECT ts, event, detail FROM sync_log ORDER BY ts DESC LIMIT 200
    `;
    return rows.map((r) => ({ ts: Number(r.ts), event: r.event, detail: r.detail }));
  }

  private ensureKeys(): { editKey: string; suggestKey: string } {
    let editKey = this.readStoredText("editKey");
    let suggestKey = this.readStoredText("suggestKey");
    if (!editKey || !suggestKey) {
      editKey = generateSecretKey();
      suggestKey = generateSecretKey();
      this.sql`
        INSERT INTO doc_state (key, value) VALUES ('editKey', ${textBlob(editKey)})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `;
      this.sql`
        INSERT INTO doc_state (key, value) VALUES ('suggestKey', ${textBlob(suggestKey)})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `;
    }
    return { editKey, suggestKey };
  }

  /** True for a request the Worker made itself: it carries the session secret,
   *  which never leaves the Worker and this object. */
  private isInternal(request: Request): boolean {
    const secret = (this.env as unknown as { SESSION_SECRET?: string }).SESSION_SECRET;
    return !!secret && request.headers.get(INTERNAL_HEADER) === secret;
  }

  /**
   * The bound file's Drive sharing, remembered for `SHARING_TTL_MS`. This object
   * is the one instance per room, so it is the one memory every open of the room
   * shares: the Worker's own isolates each keep their own and miss about half
   * the time. Null when it cannot be read; the Worker then asks Drive itself.
   */
  private sharingMemo: { at: number; grants: DriveGrant[] } | null = null;
  private async sharing(): Promise<DriveGrant[] | null> {
    if (this.sharingMemo && Date.now() - this.sharingMemo.at < SHARING_TTL_MS) return this.sharingMemo.grants;
    try {
      const grants = await this.backendFor()?.backend.sharing?.();
      if (!grants) return null;
      this.sharingMemo = { at: Date.now(), grants };
      return grants;
    } catch {
      return null;
    }
  }

  private roleForKey(k: string | null): DocRole | null {
    if (!k) return null;
    const { editKey, suggestKey } = this.ensureKeys();
    if (k === editKey) return "edit";
    if (k === suggestKey) return "suggest";
    return null;
  }

  async onConnect(connection: Connection, ctx: ConnectionContext) {
    const { doc, awareness } = this.ensureInitialised();

    const k = new URL(ctx.request.url).searchParams.get("k");
    const role = this.roleForKey(k);
    if (!role) {
      connection.close(4403, "Invalid or missing key");
      return;
    }
    connection.setState({ role });

    // Catch an external edit (Obsidian/Drive) made while the room was idle. A
    // fresh connect always re-reads Drive (the throttle only damps reconnect
    // storms), and the version check inside skips the pull when nothing changed.
    //
    // The check runs BESIDE the connect, not before it: the room's own copy is
    // sent at once, and if Drive turns out to be newer the adopt arrives a moment
    // later as an ordinary update plus `reloaded`. Waiting for the Drive read
    // first put about a second of Drive latency in front of every open and
    // reload, for a change that is almost never there. Never let a Drive hiccup
    // break the connect.
    this.logSync("open", role);
    // A divergence already waiting for a choice is told to the newcomer at
    // once, whatever the Drive check below finds or fails to find.
    const waiting = this.readStoredText("diverged");
    if (waiting) connection.send(JSON.stringify({ type: "diverged", ...(JSON.parse(waiting) as Divergence) }));
    this.lastUpstreamCheck = 0;
    const upstream = this.checkUpstream();
    // Keeps the object alive until the check settles; absent under test doubles.
    (this.ctx as { waitUntil?: (p: Promise<unknown>) => void } | undefined)?.waitUntil?.(upstream);

    // Send SyncStep1 to the new client
    const syncEncoder = encoding.createEncoder();
    encoding.writeVarUint(syncEncoder, MSG_SYNC);
    syncProtocol.writeSyncStep1(syncEncoder, doc);
    connection.send(encoding.toUint8Array(syncEncoder));

    // Send SyncStep2 (full state) to the new client
    const stateEncoder = encoding.createEncoder();
    encoding.writeVarUint(stateEncoder, MSG_SYNC);
    syncProtocol.writeSyncStep2(stateEncoder, doc);
    connection.send(encoding.toUint8Array(stateEncoder));

    // Send current awareness states to the new client
    const awarenessStates = awareness.getStates();
    if (awarenessStates.size > 0) {
      const clients = Array.from(awarenessStates.keys());
      const update = awarenessProtocol.encodeAwarenessUpdate(awareness, clients);
      const awarenessEncoder = encoding.createEncoder();
      encoding.writeVarUint(awarenessEncoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(awarenessEncoder, update);
      connection.send(encoding.toUint8Array(awarenessEncoder));
    }

    // No connect-time "committed" hash is sent: it was computed over the stored
    // file bytes (lastCommitMd), which carry a `mist:` thread block and YAML
    // formatting the editor's own serialization does not reproduce exactly, so it
    // never matched the client's hash and flashed a spurious "Saving" on every
    // open of a commented doc. The client now baselines against its OWN
    // serialization through the load settle (see DocumentContext), and the agent
    // only confirms a hash after an actual save (doCommit), which does match
    // because the relay writes exactly the client's pending serialization.
  }

  async onMessage(connection: Connection, message: WSMessage) {
    if (typeof message === "string") {
      // JSON control messages. The connection already passed key validation in
      // onConnect, so any connected client may relay the serialized document
      // (it is the shared doc state everyone already sees).
      await this.handleControl(message, connection);
      return;
    }

    const { doc, awareness } = this.ensureInitialised();

    const data =
      message instanceof ArrayBuffer
        ? new Uint8Array(message)
        : new Uint8Array(
            (message as Uint8Array).buffer,
            (message as Uint8Array).byteOffset,
            (message as Uint8Array).byteLength,
          );
    const decoder = decoding.createDecoder(data);
    const msgType = decoding.readVarUint(decoder);

    switch (msgType) {
      case MSG_SYNC: {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MSG_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, doc, null);

        // A client carrying another document's content would merge it in here.
        // Detect it before broadcasting and drop the offending session, so the
        // contamination neither reaches other clients nor (via the persist
        // guard) reaches storage.
        if (this.isContaminated()) {
          connection.close(4400, "cross-document contamination rejected");
          break;
        }

        // If there's a response (e.g. SyncStep2 reply), send it back
        if (encoding.length(encoder) > 1) {
          connection.send(encoding.toUint8Array(encoder));
        }

        // Broadcast the raw message to all other clients
        this.broadcastBinary(message, connection.id);
        break;
      }
      case MSG_AWARENESS: {
        const update = decoding.readVarUint8Array(decoder);
        awarenessProtocol.applyAwarenessUpdate(awareness, update, connection);

        // Broadcast awareness to all other clients
        this.broadcastBinary(message, connection.id);
        break;
      }
    }
  }

  async onClose(
    connection: Connection,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ) {
    const clients = this.clientsByConnection.get(connection.id);
    this.clientsByConnection.delete(connection.id);
    if (!this.awareness || !clients || clients.size === 0) return;

    // Drop this editor's presence, then tell everyone still here. Removal is
    // itself an awareness update (the state goes null and the clock advances),
    // so the remaining clients need to be sent it or they keep drawing a
    // collaborator who has gone.
    const gone = [...clients];
    awarenessProtocol.removeAwarenessStates(this.awareness, gone, null);
    const update = awarenessProtocol.encodeAwarenessUpdate(this.awareness, gone);
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MSG_AWARENESS);
    encoding.writeVarUint8Array(encoder, update);
    this.broadcastBinary(encoding.toUint8Array(encoder), connection.id);
  }

  /**
   * Handle JSON control messages from a connected editor:
   *
   *  - `doc`: the serialized document, written to Drive on an explicit save
   *    (`commitNow`); relayed content without it is ignored.
   *  - `check`: look at Drive now (an open tab's poll), throttled per room.
   *  - `keep` / `pull`: the person's choice when the room and Drive disagree,
   *    keep this room's version or load Drive's. Edit link only.
   */
  private async handleControl(raw: string, connection: Connection) {
    let msg: { type?: string; content?: string; commitNow?: boolean };
    try {
      msg = JSON.parse(raw) as typeof msg;
    } catch {
      return;
    }
    const editor = this.roleOf(connection) === "edit";
    if (msg.type === "check") {
      await this.checkUpstream();
      return;
    }
    if (msg.type === "pull") {
      if (!editor) return;
      const content = typeof msg.content === "string" ? msg.content : undefined;
      await this.serial(() => this.takeDrive(content));
      return;
    }
    if (msg.type === "keep") {
      if (!editor || typeof msg.content !== "string") return;
      const content = msg.content;
      await this.serial(() => this.keepRoom(content));
      return;
    }
    if (msg.type !== "doc" || typeof msg.content !== "string") return;
    // only Drive-bound docs write back
    if (!this.readStoredText("drive")) return;
    // EXPLICIT SAVE ONLY (14 June 2026): never auto-commit. Only a user pressing
    // save (commitNow) writes back. The auto-commit-on-open/typing was what
    // corrupted vault files, so relayed content without commitNow is ignored.
    if (!msg.commitNow) return;

    this.storeText("pendingMd", msg.content);
    await this.commitPending();
  }

  override readonly alarm = async (): Promise<void> => {
    await this.commitPending();
  };

  /** The storage backend this doc is bound to (Drive), with a label for the
   *  commit message. Null if none is bound or Drive is unconfigured. */
  private backendFor(): { backend: DocBackend; label: string } | null {
    const driveRaw = this.readStoredText("drive");
    if (driveRaw) {
      const env = this.env as unknown as DriveEnv;
      if (!driveConfigured(env)) return null;
      const drive = JSON.parse(driveRaw) as DriveMeta;
      return { backend: new DriveBackend(drive, env), label: drive.name ?? drive.fileId };
    }
    return null;
  }

  /** Send a server-made Yjs update to every connection as a sync message. */
  private broadcastUpdate(update: Uint8Array) {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MSG_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    const msg = encoding.toUint8Array(encoder);
    const buf = msg.buffer.slice(msg.byteOffset, msg.byteOffset + msg.byteLength);
    for (const conn of this.getConnections()) conn.send(buf);
  }

  /** Replace the body Y.Text with `text`, editing only the changed middle so
   *  cursors and unaffected ranges survive. Tagged SERVER_ORIGIN so the update
   *  handler broadcasts it. */
  private replaceBodyFromText(text: string) {
    const body = this.doc!.getText("body");
    // LF only: never let a CRLF adopt put \r into the Y.Text (CodeMirror drops it,
    // which desyncs editor positions). driveRead already normalises, this is a
    // backstop for any other caller.
    text = text.replace(/\r\n?/g, "\n");
    const old = body.toString();
    if (old === text) return;
    let p = 0;
    const max = Math.min(old.length, text.length);
    while (p < max && old[p] === text[p]) p++;
    let s = 0;
    while (s < max - p && old[old.length - 1 - s] === text[text.length - 1 - s]) s++;
    Y.transact(
      this.doc!,
      () => {
        const removeLen = old.length - p - s;
        if (removeLen > 0) body.delete(p, removeLen);
        const insert = text.slice(p, text.length - s);
        if (insert) body.insert(p, insert);
      },
      SERVER_ORIGIN,
    );
  }

  /* ---------------------------------------------------------------- */
  /*  The room and its Drive file                                      */
  /* ---------------------------------------------------------------- */
  //
  // One invariant: the room writes to Drive only when Drive's body at write
  // time equals the body the room last adopted or saved (`lastCommitMd`), so
  // a write never replaces text the room has not seen. The baseline moves only
  // to text the room then holds: one it adopted, one it saved, or Drive's when
  // Drive's body is the room's or the baseline's own. When the room and Drive
  // have both changed, nothing is written to Drive until a person with the
  // edit link chooses which version to keep, and the version not kept is saved
  // alongside first; when that copy cannot be written, nothing happens. The
  // decisions themselves are in `app/lib/room-sync.ts`.

  // Every Drive read and write of this room runs through this chain, one at a
  // time: a check that read Drive before a save landed must not act on the old
  // text afterwards, and two saves must not both write against one revision.
  private driveChain: Promise<void> = Promise.resolve();

  private serial(task: () => Promise<void>): Promise<void> {
    const run = this.driveChain.then(task).catch((err: unknown) => {
      this.logSync("drive-error", errorText(err));
    });
    this.driveChain = run;
    return run;
  }

  /** `contentKey`s of the versions this room has saved or adopted, newest last. */
  private seenVersions(): Set<string> {
    try {
      return new Set(JSON.parse(this.readStoredText("seenVersions") ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  }

  private rememberVersion(text: string): void {
    const key = contentKey(text);
    const list = [...this.seenVersions()].filter((k) => k !== key);
    list.push(key);
    this.storeText("seenVersions", JSON.stringify(list.slice(-SEEN_CAP)));
  }

  /** Agree with Drive at `text`/`version`. Only for text the room holds. */
  private setBaseline(text: string, version: string | null): void {
    if (version) this.storeText("driveVersion", version);
    this.storeText("lastCommitMd", text);
    this.rememberVersion(text);
  }

  /**
   * A room seeded before baselines held the whole file has a baseline without
   * its `mist:` block, so every commented file would look changed in Drive.
   * Once, while Drive's body and own frontmatter still match that baseline,
   * take Drive's file as the baseline. Its threads were never compared before,
   * so this keeps what the room's earlier rule kept. Such a room is the one
   * without `seenVersions`, which every baseline since records.
   */
  private upgradeBaseline(text: string, version: string | null): void {
    if (this.readStoredText("seenVersions") != null) return;
    const base = this.readStoredText("lastCommitMd");
    if (base != null && keyWithoutThreads(base) === keyWithoutThreads(text)) {
      this.setBaseline(text, version);
      this.logSync("baseline-upgraded", "baseline now holds the whole file, threads included");
    } else if (base != null) {
      this.rememberVersion(base);
    }
  }

  /** The room's content as a file, built the way an editor's save builds it
   *  (`DocumentContext`): its text with its comment threads folded in. */
  private roomText(): string {
    const doc = this.doc!;
    const text = doc.getText("body").toString();
    const threads: ThreadData[] = [];
    doc.getMap<string>("threads").forEach((raw) => {
      try {
        threads.push(JSON.parse(raw) as ThreadData);
      } catch {
        // a malformed entry is skipped, as the editor skips it
      }
    });
    const legacy = doc.getMap("meta").get("frontmatter");
    return serializeThreads(text, threads, rawFrontmatter(text) || (typeof legacy === "string" ? legacy : ""));
  }

  /** Make the room's threads Drive's. A thread whose content is unchanged
   *  keeps its entry and id; the rest are removed or added. */
  private replaceThreads(incoming: ThreadData[]): void {
    const map = this.doc!.getMap<string>("threads");
    const idsByKey = new Map<string, string[]>();
    map.forEach((raw, id) => {
      try {
        const key = threadKey(JSON.parse(raw) as ThreadData);
        idsByKey.set(key, [...(idsByKey.get(key) ?? []), id]);
      } catch {
        // a malformed entry is not kept
      }
    });
    const kept = new Set<string>();
    const added: ThreadData[] = [];
    for (const t of incoming) {
      const id = idsByKey.get(threadKey(t))?.shift();
      if (id) kept.add(id);
      else added.push(t);
    }
    for (const id of [...map.keys()]) if (!kept.has(id)) map.delete(id);
    for (const t of added) {
      // Ids from deserializeThreads count from zero, so they can repeat an id
      // already in the room; take one from the thread's content instead.
      const stem = `d${quickHash(threadKey(t))}`;
      let id = stem;
      for (let n = 1; map.has(id); n++) id = `${stem}-${n}`;
      map.set(id, JSON.stringify({ ...t, id }));
    }
  }

  /** Bring Drive's text into the room, in the shape it was seeded in: the
   *  file's own frontmatter verbatim (its `mist:` block removed) as the text,
   *  and its threads in the threads map. One update, so every editor gets the
   *  text and its comments together. */
  private adopt(text: string, version: string | null, why: string): void {
    const d = deserializeThreads(text);
    Y.transact(
      this.doc!,
      () => {
        this.replaceBodyFromText(serializeThreads(d.body, [], d.frontmatter));
        this.replaceThreads(d.threads);
      },
      SERVER_ORIGIN,
    );
    this.setBaseline(text, version);
    this.logSync("adopt-drive", `${why}; ${d.body.length} chars`);
    this.broadcast(JSON.stringify({ type: "reloaded", hash: quickHash(d.body) }));
  }

  private recordSaved(text: string, version: string | null): void {
    this.setBaseline(text, version);
    // broadcast() is the agents framework's send-to-all-connections helper.
    this.broadcast(JSON.stringify({ type: "committed", hash: quickHash(text) }));
  }

  /** Hold writes and ask: the room and Drive disagree. The baseline stays
   *  where it was, so every save is refused until the person chooses. */
  private markDiverged(reason: DivergeReason, driveText: string, roomText: string): void {
    const divergence: Divergence = {
      reason,
      driveChars: stripFrontmatter(driveText).length,
      roomChars: stripFrontmatter(roomText).length,
    };
    const stored = JSON.stringify(divergence);
    // An open tab's poll finds the same divergence every few minutes; everyone
    // connected was told already, and a newcomer is told on connect.
    if (this.readStoredText("diverged") === stored) return;
    this.storeText("diverged", stored);
    this.logSync("diverged", `${reason}; drive ${divergence.driveChars} chars, room ${divergence.roomChars}; nothing written`);
    this.broadcast(JSON.stringify({ type: "diverged", ...divergence }));
  }

  /** The room and Drive agree again; tell everyone who was asked. */
  private clearDiverged(): void {
    if (this.readStoredText("diverged") == null) return;
    this.deleteStored("diverged");
    this.logSync("in-sync", "drive and the room agree again");
    this.broadcast(JSON.stringify({ type: "in-sync" }));
  }

  /** A save that did not happen, said to everyone in the room. */
  private saveError(message: string): void {
    this.logSync("save-error", message);
    this.broadcast(JSON.stringify({ type: "save-error", message }));
  }

  /**
   * Look at Drive and reconcile the room with it (#9): take an outside edit
   * when that loses nothing here, and hold writes and ask when it would. Runs
   * on every connect and on an open tab's poll, throttled per room.
   */
  private checkUpstream(): Promise<void> {
    return this.serial(() => this.lookAtDrive());
  }

  private async lookAtDrive(): Promise<void> {
    if (this.isContaminated()) return;
    const now = Date.now();
    if (now - this.lastUpstreamCheck < UPSTREAM_CHECK_MS) return;
    this.lastUpstreamCheck = now;

    const bound = this.backendFor();
    if (!bound) return;
    try {
      // The one shortcut the content rule allows: the revision the room agreed
      // on is still Drive's head, so Drive holds the baseline's bytes.
      // A room still to upgrade its baseline (`upgradeBaseline`) reads Drive
      // anyway, so the upgrade happens while Drive still matches.
      const known = this.readStoredText("driveVersion");
      if (known && bound.backend.version && this.readStoredText("seenVersions") != null) {
        const head = await bound.backend.version();
        if (head === known) {
          this.clearDiverged();
          return;
        }
      }
      const { text, version } = await bound.backend.read();
      this.reconcile(text, version);
    } catch (err) {
      this.logSync("upstream-error", errorText(err));
    }
  }

  private reconcile(text: string, version: string | null): void {
    this.upgradeBaseline(text, version);
    const room = this.roomText();
    const base = this.readStoredText("lastCommitMd");
    const action = upstreamAction({ room, base, drive: text, seen: this.seenVersions() });
    switch (action.kind) {
      case "current": {
        // Drive's body is the baseline's under a new revision id: Drive for
        // Desktop re-uploading what the room saved. Nothing to keep.
        const moved = version !== this.readStoredText("driveVersion");
        this.setBaseline(text, version);
        if (moved) this.logSync("churn-reanchored", "drive body unchanged, new revision id");
        this.clearDiverged();
        return;
      }
      case "matches-room":
        this.setBaseline(text, version);
        this.logSync("reanchored", "drive now holds the room's body");
        this.clearDiverged();
        return;
      case "adopt":
        this.adopt(text, version, "drive changed, nothing unsaved here");
        this.clearDiverged();
        return;
      case "ask":
        this.markDiverged(action.reason, text, room);
        return;
    }
  }

  private commitPending(): Promise<void> {
    return this.serial(() => this.doCommit());
  }

  /** Write the pending save, if Drive still holds the baseline's body. */
  private async doCommit(): Promise<void> {
    // Only ever reached via an explicit save (handleControl requires commitNow).
    // The pending text is consumed here, written or not: a refused save must
    // never be written later by something that finds it lying in storage.
    const pending = this.readStoredText("pendingMd");
    if (pending == null) return;
    this.deleteStored("pendingMd");
    const base = this.readStoredText("lastCommitMd");
    if (base === pending) {
      // Nothing to write (e.g. the client is re-saving content we just pulled
      // from Drive). Confirm it as saved so the client clears its unsaved badge.
      this.broadcast(JSON.stringify({ type: "committed", hash: quickHash(pending) }));
      return;
    }

    const bound = this.backendFor();
    if (!bound) return; // commit-back not configured on this server

    // Read Drive, decide on its body, then write conditionally on the revision
    // just read. A refusal from the write means Drive moved in between: look
    // once more, since it may be a re-upload of our own text.
    for (let attempt = 1; ; attempt++) {
      let drive: { text: string; version: string | null };
      try {
        drive = await bound.backend.read();
      } catch (err) {
        this.saveError(`Could not read the file from Drive, so nothing was saved (${errorText(err)}).`);
        return;
      }
      this.upgradeBaseline(drive.text, drive.version);
      const agreed = this.readStoredText("lastCommitMd");
      const action = saveAction({ pending, base: agreed, drive: drive.text, seen: this.seenVersions() });
      if (action.kind === "ask") {
        this.markDiverged(action.reason, drive.text, pending);
        return;
      }
      try {
        const written = await bound.backend.write(pending, drive.version, `Update ${bound.label} via mist`);
        await this.keepOverwritten(bound.backend, written.overwritten, [agreed, pending, drive.text]);
        this.recordSaved(pending, written.version);
        this.logSync("save", `${stripFrontmatter(pending).length} chars to Drive`);
        this.clearDiverged();
        return;
      } catch (err) {
        if (attempt < 2 && isChangedUpstream(err)) {
          this.logSync("save-raced", "drive moved between the check and the write; looking again");
          continue;
        }
        this.saveError(`Could not save to Drive (${errorText(err)}).`);
        return;
      }
    }
  }

  /**
   * Keep the text of any revision a write replaced unchecked: one that landed
   * between the write's check and its upload. Our own text re-uploaded is not
   * kept, since nothing would be lost; anything else goes alongside, as a
   * divergence's other version would.
   */
  private async keepOverwritten(
    backend: DocBackend,
    overwritten: OverwrittenRevision[] | null | undefined,
    known: (string | null)[],
  ): Promise<void> {
    if (overwritten === undefined) return; // the backend checks and writes in one step
    if (overwritten === null) {
      this.logSync("write-unverified", "could not read the revision list back to check nothing landed during the write");
      return;
    }
    const knownKeys = new Set(known.filter((t): t is string => t != null).map((t) => fileKey(t)));
    const seen = this.seenVersions();
    for (const r of overwritten) {
      if (knownKeys.has(fileKey(r.text)) || seen.has(contentKey(r.text))) continue;
      let name: string | null = null;
      try {
        name = (await backend.saveSibling?.(r.text, "drive copy")) ?? null;
      } catch {
        name = null;
      }
      this.logSync(
        "race-kept",
        name
          ? `revision ${r.revision} landed during the write; kept as ${name}`
          : `revision ${r.revision} landed during the write and could not be kept alongside; it is in Drive's version history`,
      );
      this.broadcast(JSON.stringify({ type: "kept", side: "drive", name }));
    }
  }

  /**
   * Keep this room's version: write it to Drive, saving Drive's version
   * alongside first. If that copy cannot be written, nothing is.
   */
  private async keepRoom(content: string): Promise<void> {
    const bound = this.backendFor();
    if (!bound) return;
    let drive: { text: string; version: string | null };
    try {
      drive = await bound.backend.read();
    } catch (err) {
      this.saveError(`Could not read the file from Drive, so nothing was saved (${errorText(err)}).`);
      return;
    }
    // Drive's version needs keeping unless it is this text already, or one the
    // room has itself saved or adopted (then Drive's history holds it anyway).
    const driveHasNew =
      fileKey(drive.text) !== fileKey(content) && !this.seenVersions().has(contentKey(drive.text));
    let name: string | null = null;
    if (driveHasNew) {
      try {
        name = (await bound.backend.saveSibling?.(drive.text, "drive copy")) ?? null;
      } catch {
        name = null;
      }
      if (!name) {
        this.saveError("Drive's version could not be saved alongside, so this version was not written. Nothing has changed.");
        return;
      }
    }
    try {
      const written = await bound.backend.write(content, drive.version, `Update ${bound.label} via mist`);
      await this.keepOverwritten(bound.backend, written.overwritten, [content, drive.text]);
      this.deleteStored("pendingMd");
      this.recordSaved(content, written.version);
      this.logSync("keep-room", name ? `kept the room's version; drive's saved as ${name}` : "kept the room's version");
      this.clearDiverged();
      if (name) this.broadcast(JSON.stringify({ type: "kept", side: "drive", name }));
    } catch (err) {
      this.saveError(
        isChangedUpstream(err)
          ? "Drive changed again while this version was being saved, so it was not written. Choose again."
          : `Could not save to Drive (${errorText(err)}).`,
      );
      this.lastUpstreamCheck = 0;
      await this.lookAtDrive();
    }
  }

  /**
   * Load Drive's version into the room, saving the room's version alongside
   * first when it holds anything Drive does not. If that copy cannot be
   * written, the room is left as it was. `content` is the editor's full
   * serialization (comments included); without it the room's body is kept.
   */
  private async takeDrive(content: string | undefined): Promise<void> {
    const bound = this.backendFor();
    if (!bound) return;
    let drive: { text: string; version: string | null };
    try {
      drive = await bound.backend.read();
    } catch (err) {
      this.saveError(`Could not read the file from Drive, so nothing was loaded (${errorText(err)}).`);
      return;
    }
    const snapshot = content ?? this.roomText();
    const base = this.readStoredText("lastCommitMd");
    const key = fileKey(snapshot);
    const roomHasNew =
      key !== fileKey(drive.text) &&
      (base == null || key !== fileKey(base)) &&
      !this.seenVersions().has(contentKey(snapshot));
    let name: string | null = null;
    if (roomHasNew) {
      try {
        name = (await bound.backend.saveSibling?.(snapshot, "gmist unsaved")) ?? null;
      } catch {
        name = null;
      }
      if (!name) {
        this.saveError("This version could not be saved alongside, so Drive's version was not loaded. Nothing has changed.");
        return;
      }
    }
    this.deleteStored("pendingMd");
    this.adopt(drive.text, drive.version, name ? `chosen: drive's version; the room's saved as ${name}` : "chosen: drive's version");
    this.clearDiverged();
    if (name) this.broadcast(JSON.stringify({ type: "kept", side: "room", name }));
  }

  async onRequest(request: Request) {
    if (request.method === "POST") {
      // Create / initialise the document
      const { doc } = this.ensureInitialised();

      const contentType = request.headers.get("Content-Type") || "";
      let body: SeedBody | null = null;
      if (contentType.includes("application/json")) {
        try {
          body = (await request.json()) as SeedBody;
        } catch {
          body = null; // malformed JSON: the document is still created, empty
        }
      }

      // Only the Worker may bind a room to a Drive file: it does so after the
      // file's own sharing has admitted the person opening it.
      const internal = this.isInternal(request);
      const existsRows = this.sql<{ value: ArrayBuffer }>`
        SELECT value FROM doc_state WHERE key = 'exists'
      `;
      if (existsRows.length > 0) {
        // The Worker reopening the Drive file this room is bound to: one room
        // per file, so hand back its links and refresh the file's name and
        // folder, which change when it is renamed or moved. The room's text is
        // left alone; it reconciles with Drive when someone connects.
        const bound = this.readStoredText("drive");
        const d = body?.drive;
        if (internal && d && bound && (JSON.parse(bound) as DriveMeta).fileId === d.fileId) {
          this.storeText("drive", JSON.stringify({ fileId: d.fileId, name: d.name, folderId: d.folderId }));
          const keys = this.ensureKeys();
          this.logSync("reopen", d.name ?? d.fileId);
          return new Response(JSON.stringify({ ok: true, ...keys, reused: true }), {
            headers: { "Content-Type": "application/json" },
          });
        }
        // Otherwise creation is one-shot: re-posting an existing id must not leak its keys
        return new Response(JSON.stringify({ ok: false, error: "document already exists" }), {
          status: 409,
          headers: { "Content-Type": "application/json" },
        });
      }

      const { editKey, suggestKey } = this.ensureKeys();
      this.sql`
        INSERT INTO doc_state (key, value) VALUES ('exists', ${sqlBlob(new Uint8Array([1]))})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `;

      // Stamp doc format version and the document's own id in Yjs metadata.
      // The docId stamp is the anchor for the contamination guard: any state
      // whose stamp stops matching this DO's name is a cross-doc merge.
      const meta = doc.getMap("meta");
      if (!meta.has("version")) {
        meta.set("version", DOC_FORMAT_VERSION);
      }
      stampDocId(doc, this.name);

      // Store creation timestamp
      const now = Date.now();
      this.sql`
        INSERT INTO doc_state (key, value) VALUES ('createdAt', ${sqlBlob(new Uint8Array(new Float64Array([now]).buffer))})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `;

      // If the request has a JSON body with content, populate the Yjs doc
      if (body) {
        try {
          const bound = !!body.drive && internal;
          if (body.drive && internal) {
            const d = body.drive;
            this.storeText("drive", JSON.stringify({ fileId: d.fileId, name: d.name, folderId: d.folderId }));
            // The file's version at open: the revision the seed was read at.
            if (body.driveVersion) this.storeText("driveVersion", body.driveVersion);
          }
          if (body.content) {
            // Y.Text core (#13): seed the raw markdown body verbatim into
            // getText("body"). The CodeMirror editor binds to this, and save is
            // ytext.toString() (an identity), so the round-trip is byte-faithful.
            const ytextBody = doc.getText("body");
            if (ytextBody.length === 0) {
              // LF only: CodeMirror drops \r, so CRLF in the Y.Text desyncs editor
              // positions. Normalise here too, for seeds that skip driveRead (an
              // uploaded/dragged file, the demo).
              ytextBody.insert(0, body.content.replace(/\r\n?/g, "\n"));
            }
          }
          // The baseline: the file as read at driveVersion, its `mist:` block
          // included (`file`), so a room that has changed nothing compares
          // equal to Drive, threads and all. A bound room records one even when
          // the file is empty: without one, it cannot show it has nothing
          // unsaved.
          if (typeof body.content === "string" && (body.content || bound)) {
            const baseline = bound && typeof body.file === "string" ? body.file : body.content;
            this.storeText("lastCommitMd", baseline);
            this.rememberVersion(baseline);
          }
          if (body.threads && Array.isArray(body.threads)) {
            const threadsMap = doc.getMap<string>("threads");
            for (const thread of body.threads) {
              const t = thread as { id?: string };
              if (t.id) {
                threadsMap.set(t.id, JSON.stringify(thread));
              }
            }
          }
        } catch (err) {
          // If it's an unsupported CriticMarkup error, return it
          if (err instanceof Error && err.message.includes("Unsupported CriticMarkup")) {
            return new Response(JSON.stringify({ ok: false, error: err.message }), {
              status: 400,
              headers: { "Content-Type": "application/json" },
            });
          }
          // Ignore other malformed JSON — document is still created
        }
      }

      return new Response(JSON.stringify({ ok: true, editKey, suggestKey }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    if (request.method === "GET") {
      this.ensureInitialised();
      const url = new URL(request.url);

      // Diagnostic sync trail (open/adopt/conflict/save), for an authorised caller.
      if (url.searchParams.has("synclog")) {
        const k = url.searchParams.get("k");
        if (!this.roleForKey(k)) return new Response("Not found", { status: 404 });
        const driveRaw = this.readStoredText("drive");
        return new Response(
          JSON.stringify({ drive: driveRaw ? JSON.parse(driveRaw) : null, log: this.readSyncLog() }),
          { headers: { "Content-Type": "application/json" } },
        );
      }

      // A shared room's current text, for the print and slide pages: a room has
      // no file, so the room itself is the source. Key-authorised like the rest.
      if (url.searchParams.has("source")) {
        if (!this.roleForKey(url.searchParams.get("k"))) return new Response("Not found", { status: 404 });
        return new Response(JSON.stringify({ markdown: this.ensureInitialised().doc.getText("body").toString() }), {
          headers: { "Content-Type": "application/json" },
        });
      }

      // Check whether this document exists
      const rows = this.sql<{ value: ArrayBuffer }>`
        SELECT value FROM doc_state WHERE key = 'exists'
      `;
      const exists = rows.length > 0;

      const createdAtRows = this.sql<{ value: ArrayBuffer }>`
        SELECT value FROM doc_state WHERE key = 'createdAt'
      `;
      const createdAt =
        createdAtRows.length > 0
          ? new Float64Array(createdAtRows[0].value)[0]
          : null;

      const k = new URL(request.url).searchParams.get("k");
      const role = exists ? this.roleForKey(k) : null;

      const driveRaw = role ? this.readStoredText("drive") : null;
      const drive = driveRaw ? (JSON.parse(driveRaw) as DriveMeta) : null;

      return new Response(
        JSON.stringify({
          exists,
          createdAt,
          role,
          // Edit-role callers get the suggest key so they can share suggest links
          suggestKey: role === "edit" ? this.readStoredText("suggestKey") : undefined,
          drive,
          // The file's Drive sharing, for the Worker's access decision only. This
          // endpoint is reachable from the browser, and the list names everyone
          // the file is shared with, so it is given only to a caller that proves
          // it is the Worker (`INTERNAL_HEADER`), and only for a valid key.
          sharing: role && drive && this.isInternal(request) ? await this.sharing() : undefined,
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response("Not found", { status: 404 });
  }

  private broadcastBinary(message: WSMessage, excludeId: string) {
    // Make a clean copy to avoid ArrayBufferView offset issues
    const bytes =
      message instanceof ArrayBuffer
        ? new Uint8Array(message)
        : new Uint8Array(
            (message as Uint8Array).buffer,
            (message as Uint8Array).byteOffset,
            (message as Uint8Array).byteLength,
          );
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    for (const conn of this.getConnections()) {
      if (conn.id !== excludeId) {
        conn.send(buf);
      }
    }
  }
}

export default DocumentAgent;
