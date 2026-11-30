import { getAgentByName } from "agents";
import { generateDocumentId } from "~/shared/constants";
import { deserializeThreads, serializeThreads } from "~/lib/thread-serialization";
import { DriveBackend } from "~/lib/backend.server";
import { getDriveAccessToken, driveGetMeta, parseDriveFileId } from "~/lib/google.server";
import type { DriveMeta } from "~/shared/types";
import { stripMistBanner } from "~/shared/mist-banner";
import { fileAccessRole } from "~/lib/drive-access.server";
import { internalHeaders } from "~/lib/doc-resolve.server";

/**
 * Open a Google Drive markdown file in its gmist room, bound to the file for
 * write-back. Drive only: a local file has no room, and /open redirects
 * straight to it. Shared by the POST /drive/import route (the in-app
 * quick-open / sidebar) and the GET /open route (a direct deep-link from an
 * external tool, e.g. TagFox). The caller does the session gate
 * (openDriveRequest) and passes the signed-in user's email; the file's own
 * Drive sharing decides the role (writer -> edit link, commenter/reader ->
 * suggest link).
 *
 * One room per file. The room's id is derived from the file id
 * (`roomIdForDriveFile`), so every open of a file, by anyone, reaches the same
 * room and the same share links. The first open creates the room, seeded from
 * the file; a later one gets the existing room's links and refreshes the file's
 * name and folder, and the room reconciles its text with Drive when someone
 * connects. Should that id already hold a room that is not this file's, the
 * open gets a room of its own instead.
 */
export type ImportToRoomResult =
  | { ok: true; url: string; role: "edit" | "suggest" }
  | { ok: false; error: string; status: number };

const ROOM_ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

/** The room a Drive file opens in: eight characters, the shape of every room
 *  id, taken from a SHA-256 of the file id. */
export async function roomIdForDriveFile(fileId: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`gmist drive room:${fileId}`)),
  );
  let id = "";
  for (let i = 0; i < 8; i++) id += ROOM_ID_CHARS[digest[i] % ROOM_ID_CHARS.length];
  return id;
}

export async function importDriveFileToRoom(
  env: Env,
  fileIdOrUrl: string | null | undefined,
  accessEmail: string | null,
): Promise<ImportToRoomResult> {
  const fileId = fileIdOrUrl ? parseDriveFileId(fileIdOrUrl) : null;
  if (!fileId) return { ok: false, error: "not a Drive file URL or id", status: 400 };

  const docRole = await fileAccessRole(env, fileId, accessEmail);
  if (!docRole) return { ok: false, error: "forbidden", status: 403 };

  let drive: DriveMeta;
  let content: string;
  let file: string;
  let driveVersion: string | null = null;
  try {
    const token = await getDriveAccessToken(env);
    const meta = await driveGetMeta(token, fileId);
    const lower = meta.name.toLowerCase();
    if (!lower.endsWith(".md") && !lower.endsWith(".qmd")) {
      return { ok: false, error: "only .md or .qmd files can be opened", status: 400 };
    }
    drive = { fileId: meta.id, name: meta.name, folderId: meta.parents?.[0] };
    const read = await new DriveBackend(drive, env).read();
    file = read.text;
    content = stripMistBanner(file);
    driveVersion = read.version;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Drive read failed", status: 502 };
  }

  const { body, threads, frontmatter } = deserializeThreads(content);
  // The editor body carries the file's own YAML frontmatter (mist: block
  // removed); save folds threads back into mist: on commit. `file` is the
  // file as read, the room's baseline, and driveVersion the revision it was
  // read at. Sent as the Worker (internalHeaders): the room accepts a Drive
  // binding from nobody else.
  const seed = JSON.stringify({ content: serializeThreads(body, [], frontmatter), threads, file, drive, driveVersion });
  const post = async (id: string) => {
    const stub = await getAgentByName(env.DocumentAgent, id);
    return stub.fetch(
      new Request("https://do/", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...internalHeaders(env) },
        body: seed,
      }),
    );
  };

  let id = await roomIdForDriveFile(fileId);
  let res = await post(id);
  // 409: the id holds a room that is not this file's (bound to nothing, or to
  // another file). This open gets a room of its own, as every open once did.
  if (res.status === 409) {
    id = generateDocumentId();
    res = await post(id);
  }
  if (!res.ok) return { ok: false, error: "failed to create document", status: 502 };

  const { editKey, suggestKey } = (await res.json()) as { editKey: string; suggestKey: string };
  // A Drive commenter/reader gets the suggest link, so they can only suggest.
  const key = docRole === "edit" ? editKey : suggestKey;
  return { ok: true, url: `/docs/${id}?k=${key}`, role: docRole === "edit" ? "edit" : "suggest" };
}
