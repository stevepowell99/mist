import type { Route } from "./+types/local.recovery";
import { getCloudflare } from "~/lib/cloudflare.server";
import { openDriveRequest } from "~/lib/drive-access.server";
import {
  driveGetMeta,
  driveListFolder,
  driveRead,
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

/**
 * Keep a copy of the editor's buffer beside the file, before anything replaces
 * it.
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
  const { env } = getCloudflare(context);
  if (!isLocalMode(env)) return json({ error: "local mode only" }, 404);
  const gate = await openDriveRequest(request, env);
  if ("error" in gate) return json({ error: "forbidden" }, gate.error.status);

  const id = new URL(request.url).searchParams.get("id");
  if (!id || !isLocalFileId(id)) return json({ error: "not a local file id" }, 400);

  const path = idToPath(id);
  if (!path) return json({ error: "not a local file id" }, 400);

  const text = await request.text();
  const dot = path.lastIndexOf(".");
  const base = dot > 0 ? path.slice(0, dot) : path;
  const ext = dot > 0 ? path.slice(dot) : ".md";
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "");

  try {
    const token = await getDriveAccessToken(env);

    const disk = await driveRead(token, id).catch(() => null);
    if (disk && sameText(disk.text, text)) return json({ saved: null, unchanged: true });

    // The copies already beside the file, found by name in its folder. When
    // the folder cannot be listed, a copy is still written.
    const meta = await driveGetMeta(token, id).catch(() => null);
    const folder = meta?.parents?.[0];
    const siblings = folder ? await driveListFolder(token, folder).catch(() => []) : [];
    const stem = meta?.name.endsWith(ext) ? meta.name.slice(0, -ext.length) : null;
    if (stem != null) {
      const copies = siblings.filter(
        (e) => !e.isFolder && e.name.startsWith(`${stem} (unsaved `) && e.name.endsWith(`)${ext}`),
      );
      for (const c of copies) {
        const earlier = await driveRead(token, c.id).catch(() => null);
        if (earlier && sameText(earlier.text, text)) return json({ saved: c.name });
      }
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
