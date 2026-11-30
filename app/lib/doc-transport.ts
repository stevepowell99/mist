/**
 * How the editor talks to wherever the document is stored.
 *
 * Two implementations, because the two storage modes are genuinely different
 * shapes. A Drive document lives in a room: a server-side Yjs copy in a Durable
 * Object that several browsers sync through, so the transport is a WebSocket and
 * the room has opinions about which copy wins. A local file has no room at all.
 * The browser holds the buffer, the file holds the document, and the transport
 * is an HTTP read and an HTTP write.
 *
 * Keeping both behind this one interface is what lets DocumentContext, and every
 * component under it, stay ignorant of which mode it is in.
 */

import type { DivergeReason } from "./room-sync";

/** A control message about the stored document's state. */
export type DocControl =
  /** A save landed; `hash` is that of the text written. */
  | { type: "committed"; hash: string }
  /** The room took Drive's version; the text arrives through the Yjs sync. */
  | { type: "reloaded"; hash?: string }
  /** The room and Drive disagree, and nothing is written until someone with
   *  the edit link chooses which version to keep. */
  | { type: "diverged"; reason: DivergeReason; driveChars: number; roomChars: number }
  /** The room and Drive agree again. */
  | { type: "in-sync" }
  /** A version was saved alongside the file: Drive's (`side: "drive"`) when
   *  this room's was kept, this room's (`"room"`) when Drive's was loaded. */
  | { type: "kept"; side: "drive" | "room"; name: string | null }
  /** A save, or a choice, did not happen. */
  | { type: "save-error"; message: string };

export interface DocTransport {
  /** Push the serialized document. `commitNow` asks for it to be written out. */
  send(content: string, commitNow: boolean): void;
  /** Take the stored version. `content` is this editor's own serialization,
   *  which the room saves alongside first when it holds anything new. */
  pull(content?: string): void;
  /** Keep this editor's version: write it, saving the stored version alongside. */
  keep(content: string): void;
  /** Ask the room to look at the stored file now. */
  check(): void;
  /** Listen for control messages. Returns an unsubscribe. */
  subscribe(listener: (message: DocControl) => void): () => void;
}

/** The room transport: relay to the agent and read its control messages back. */
export function agentTransport(socket: unknown): DocTransport {
  const ws = socket as WebSocket | null;
  /** Send one control message; a socket not ready drops it, and the caller's
   *  next change, poll or click sends again. */
  const control = (msg: Record<string, unknown>) => {
    const s = socket as { send?: (data: string) => void } | null;
    try {
      s?.send?.(JSON.stringify(msg));
    } catch {
      // socket not ready
    }
  };
  return {
    send(content, commitNow) {
      control({ type: "doc", content, commitNow });
    },
    pull(content) {
      control({ type: "pull", content });
    },
    keep(content) {
      control({ type: "keep", content });
    },
    check() {
      control({ type: "check" });
    },
    subscribe(listener) {
      if (!ws) return () => {};
      const onMessage = (e: MessageEvent) => {
        if (typeof e.data !== "string") return;
        try {
          listener(JSON.parse(e.data) as DocControl);
        } catch {
          // not a JSON control message
        }
      };
      ws.addEventListener("message", onMessage);
      return () => ws.removeEventListener("message", onMessage);
    },
  };
}
