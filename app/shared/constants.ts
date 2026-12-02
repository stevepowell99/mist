// User-facing product name. The structural identifiers (worker name, the `mist:`
// frontmatter key, DOM events) stay `mist` on purpose; see CLAUDE.md "Naming".
export const APP_NAME = "gmist";

/**
 * The deployed worker, for the one case that has to name it: local-fs mode
 * sending you to the same file online. Everywhere else a URL is relative,
 * because the app is talking to itself. Local mode cannot be, since the whole
 * point is to reach the OTHER deployment. Hardcoded like TagFox's own
 * GMIST_BASE_URL rather than configured, because there is one deployment.
 */
export const DEPLOYED_ORIGIN = "https://mist.broad-smoke-cc64.workers.dev";

/** A deck's stage in CSS pixels: reveal lays every slide out at this size and
 *  scales it to the window, and a slide drawn outside reveal does the same. */
export const DECK_SIZE = { width: 1280, height: 720 } as const;

export function isValidDocumentId(id: string): boolean {
  if (id.length !== 8) return false;
  return /^[a-z0-9]+$/.test(id);
}

const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
const ID_LENGTH = 8;

export function generateDocumentId(): string {
  let id = "";
  for (let i = 0; i < ID_LENGTH; i++) {
    id += ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)];
  }
  return id;
}

export const USER_COLOURS = [
  { color: "#E57373", light: "#FFCDD2" },
  { color: "#81C784", light: "#C8E6C9" },
  { color: "#64B5F6", light: "#BBDEFB" },
  { color: "#FFB74D", light: "#FFE0B2" },
  { color: "#BA68C8", light: "#E1BEE7" },
  { color: "#4DD0E1", light: "#B2EBF2" },
  { color: "#FF8A65", light: "#FFCCBC" },
  { color: "#AED581", light: "#DCEDC8" },
] as const;

/**
 * Yjs document format version. Bump when the shared type schema changes
 * (e.g. switching CriticMarkup from plain text to ProseMirror marks).
 *
 * v1: plain text with CriticMarkup delimiters, threads in Y.Map("threads")
 * v2: CriticMarkup stored as ProseMirror marks, threads in Y.Map("threads")
 */
export const DOC_FORMAT_VERSION = 2;

/** Protocol message type: Yjs sync */
export const MSG_SYNC = 0;
/** Protocol message type: Yjs awareness */
export const MSG_AWARENESS = 1;

/** Header by which the Worker proves itself to a document's Durable Object:
 *  its value is the session secret, which only those two hold. */
export const INTERNAL_HEADER = "x-mist-internal";

/** How long a file's Drive sharing is remembered. A sharing change in Drive
 *  applies to NEW opens within this time. */
export const SHARING_TTL_MS = 30_000;
