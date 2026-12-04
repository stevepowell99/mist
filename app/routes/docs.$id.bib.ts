import type { Route } from "./+types/docs.$id.bib";
import { isValidDocumentId } from "~/shared/constants";
import { resolveDoc } from "~/lib/doc-resolve.server";
import { getCloudflare } from "~/lib/cloudflare.server";
import { authorizeDoc, type DriveSessionEnv } from "~/lib/drive-access.server";
import { getDriveAccessToken } from "~/lib/google.server";
import { findBibText } from "~/lib/bib.server";

/**
 * A room's BibTeX library, for showing its citations as references. Gated like
 * the document itself (`authorizeDoc`): whoever may open the document may read
 * its library, so a visitor the file's anyone-with-link sharing admits sees
 * references too. The library is found from the document's own folder; the
 * request supplies only its `bibliography:` paths, which `findBibText` confines
 * to .bib files.
 */
export async function loader({ params, request, context }: Route.LoaderArgs) {
  const id = params.id;
  if (!isValidDocumentId(id)) return new Response("not found", { status: 404 });
  const url = new URL(request.url);
  const { env } = getCloudflare(context);
  const { exists, role, drive, sharing } = await resolveDoc(env, id, url.searchParams.get("k"));
  if (!exists || !role) return new Response("not found", { status: 404 });

  const auth = await authorizeDoc(env as unknown as DriveSessionEnv, request, drive, role, sharing);
  if (auth.status === "needsAuth") return new Response("sign in required", { status: 401 });
  if (auth.status !== "ok") return new Response("no access to this file", { status: 403 });

  // A room without a Drive folder has no library, as a folder without a .bib has none.
  if (!drive?.folderId) return bib("");
  try {
    const token = await getDriveAccessToken(env);
    return bib(await findBibText(env, token, drive.folderId, url.searchParams.getAll("path")));
  } catch (err) {
    console.error(`[bib] ${id}: bibliography lookup failed: ${err instanceof Error ? err.message : err}`);
    return new Response("bibliography lookup failed", { status: 502 });
  }
}

const bib = (text: string) =>
  new Response(text, { headers: { "Content-Type": "text/plain", "Cache-Control": "private, max-age=60" } });
