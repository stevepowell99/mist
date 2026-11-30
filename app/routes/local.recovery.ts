import type { Route } from "./+types/local.recovery";
import { getCloudflare } from "~/lib/cloudflare.server";
import { openDriveRequest } from "~/lib/drive-access.server";
import {
  driveGetMeta,
  driveListFolder,
  driveRead,
  driveTrash,
  driveWrite,
  getDriveAccessToken,
  isLocalMode,
} from "~/lib/google.server";
import { idToPath, isLocalFileId, pathToId } from "~/lib/localfs-ids";
import { json } from "~/lib/http.server";

/** The same text once line endings are set aside: the editor holds LF, and the
 *  file on disk, or an earlier copy, may hold CRLF. */
function sameText(a: string, b: string): boolean {
  const lf = (s: string) => s.replace(/\r\n?/g, "\n");
  return lf(a) === lf(b);
}

/** The gate every method shares: local mode, a session, and a local file id. */
async function open(request: Request, context: Route.ActionArgs["context"]) {
  const { env } = getCloudflare(context);
  if (!isLocalMode(env)) return { error: json({ error: "local mode only" }, 404) };
  const gate = await openDriveRequest(request, env);
  if ("error" in gate) return { error: json({ error: "forbidden" }, gate.error.status) };

  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const path = id && isLocalFileId(id) ? idToPath(id) : null;
  if (!id || !path) return { error: json({ error: "not a local file id" }, 400) };
  return { env, url, id, path, token: await getDriveAccessToken(env) };
}

/**
 * The recovery copies beside a file, found by name in its folder: `report
 * (unsaved 2026-11-20 0915).md` beside `report.md`, numbered or not. Another
 * file's copies (`report2 (unsaved …).md`) and other extensions do not count.
 * When the folder cannot be listed there are none, and `siblings` is empty.
 */
async function copiesBeside(token: string, id: string, ext: string) {
  const meta = await driveGetMeta(token, id).catch(() => null);
  const folder = meta?.parents?.[0];
  const siblings = folder ? await driveListFolder(token, folder).catch(() => []) : [];
  const stem = meta?.name.endsWith(ext) ? meta.name.slice(0, -ext.length) : null;
  const copies =
    stem == null
      ? []
      : siblings.filter((e) => !e.isFolder && e.name.startsWith(`${stem} (unsaved `) && e.name.endsWith(`)${ext}`));
  return { stem, siblings, copies };
}

function extOf(path: string) {
  const dot = path.lastIndexOf(".");
  return dot > 0 ? path.slice(dot) : ".md";
}

/**
 * The recovery copies beside the file, each saying whether it is settled: the
 * file on disk now holds exactly its text, line endings aside. Only a settled
 * copy is ever offered for the bin. A copy that holds anything the file does
 * not, a paragraph or a different order, is not settled, however close.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  try {
    const at = await open(request, context);
    if ("error" in at) return at.error;
    const disk = await driveRead(at.token, at.id).catch(() => null);
    const { copies } = await copiesBeside(at.token, at.id, extOf(at.path));
    const listed = [];
    for (const c of copies) {
      const copy = await driveRead(at.token, c.id).catch(() => null);
      listed.push({ id: c.id, name: c.name, settled: !!(disk && copy && sameText(disk.text, copy.text)) });
    }
    return json({ copies: listed });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "could not list the copies" }, 502);
  }
}

/**
 * POST keeps a copy of the editor's buffer beside the file, before anything
 * replaces it. DELETE bins settled copies.
 *
 * The only moment a local editor is allowed to discard what somebody typed is
 * when they ask it to, by taking the version on disk over their own. Even then
 * it should not actually be discarded: the earlier local build replaced the
 * buffer with no copy at all, and a morning went that way on 8 September 2026.
 *
 * A copy is written only when it keeps something. When the file on disk
 * already holds the buffer's text there is nothing to keep (`unchanged`), and
 * when an earlier copy beside the file holds it, that copy is named instead of
 * writing another: taking the disk version after a conflict sends the same
 * buffer the conflict did. A new copy never takes the name of an earlier one.
 */
export async function action({ request, context }: Route.ActionArgs) {
  if (request.method === "DELETE") return binSettled(request, context);

  try {
    const at = await open(request, context);
    if ("error" in at) return at.error;
    const { token, id, path } = at;
    const text = await request.text();
    const ext = extOf(path);
    const base = path.slice(0, path.length - (path.endsWith(ext) ? ext.length : 0));
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "");

    const disk = await driveRead(token, id).catch(() => null);
    if (disk && sameText(disk.text, text)) return json({ saved: null, unchanged: true });

    const { stem, siblings, copies } = await copiesBeside(token, id, ext);
    for (const c of copies) {
      const earlier = await driveRead(token, c.id).catch(() => null);
      if (earlier && sameText(earlier.text, text)) return json({ saved: c.name });
    }

    // Copies are named to the minute; a second one within it gets a number.
    const taken = new Set(siblings.map((e) => e.name));
    let suffix = "";
    for (let n = 2; stem != null && taken.has(`${stem} (unsaved ${stamp}${suffix})${ext}`); n++) suffix = ` ${n}`;
    const target = `${base} (unsaved ${stamp}${suffix})${ext}`;

    // No expected version: this is a new file beside the document, under a
    // name nothing in the folder holds.
    await driveWrite(token, pathToId(target), text);
    const written = await driveGetMeta(token, pathToId(target));
    return json({ saved: written.name });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "could not save a copy" }, 502);
  }
}

/**
 * Bin the copies named in `copy=`, each only if it is still a recovery copy of
 * this file and the file on disk still holds exactly its text. The editor lists
 * settled copies when it opens a file and after it saves, but the file may move
 * between that list and the click, so both texts are read again here, just
 * before each copy goes. A binned copy goes into `.gmist-trash` beside the file
 * (local mode's `driveTrash`), never a hard delete.
 */
async function binSettled(request: Request, context: Route.ActionArgs["context"]) {
  try {
    const at = await open(request, context);
    if ("error" in at) return at.error;
    const asked = new Set(at.url.searchParams.getAll("copy"));
    const { copies } = await copiesBeside(at.token, at.id, extOf(at.path));
    const binned: string[] = [];
    const kept: string[] = [];
    for (const c of copies.filter((c) => asked.has(c.id))) {
      const disk = await driveRead(at.token, at.id).catch(() => null);
      const copy = await driveRead(at.token, c.id).catch(() => null);
      if (disk && copy && sameText(disk.text, copy.text)) {
        await driveTrash(at.token, c.id);
        binned.push(c.name);
      } else {
        kept.push(c.name);
      }
    }
    return json({ binned, kept });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "could not bin the copies" }, 502);
  }
}
