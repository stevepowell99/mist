import { describe, it, expect, vi, beforeEach } from "vitest";

/* The room, the viewer's access decision and the library lookup, each stubbed so
   the route's own gate is what is tested. */
const s = vi.hoisted(() => ({
  doc: { exists: true, role: "edit", drive: { fileId: "file", folderId: "docFolder" }, sharing: [] } as Record<string, unknown>,
  auth: "ok" as string,
  lookups: [] as { folder: string; paths: string[] }[],
}));

vi.mock("~/lib/cloudflare.server", () => ({ getCloudflare: () => ({ env: {} }) }));
vi.mock("~/lib/doc-resolve.server", () => ({ resolveDoc: async () => s.doc }));
vi.mock("~/lib/drive-access.server", () => ({
  authorizeDoc: async () => ({ status: s.auth, role: s.auth === "ok" ? "suggest" : null, email: null, viewer: null }),
}));
vi.mock("~/lib/google.server", () => ({ getDriveAccessToken: async () => "token" }));
vi.mock("~/lib/bib.server", () => ({
  findBibText: async (_env: unknown, _t: string, folder: string, paths: string[]) => {
    s.lookups.push({ folder, paths });
    return "@misc{k, title={T}, year={2020}}";
  },
}));

const { loader } = await import("~/routes/docs.$id.bib");
const get = (q: string) =>
  loader({ params: { id: "abcd1234" }, request: new Request(`https://x/docs/abcd1234/bib?${q}`), context: {} } as never) as Promise<Response>;

beforeEach(() => {
  s.doc = { exists: true, role: "edit", drive: { fileId: "file", folderId: "docFolder" }, sharing: [] };
  s.auth = "ok";
  s.lookups = [];
});

describe("a room's library, /docs/:id/bib", () => {
  it("gives the library to whoever the document admits, signed in or not", async () => {
    const res = await get("k=key&path=refs.bib");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("@misc{k");
  });

  it("looks in the document's own folder, whatever the request names", async () => {
    await get("k=key&folder=elsewhere&path=refs.bib");
    expect(s.lookups).toEqual([{ folder: "docFolder", paths: ["refs.bib"] }]);
  });

  it("refuses a visitor the document refuses, and a wrong key, without looking", async () => {
    s.auth = "needsAuth";
    expect((await get("k=key")).status).toBe(401);
    s.auth = "forbidden";
    expect((await get("k=key")).status).toBe(403);
    s.doc = { exists: true, role: null };
    expect((await get("k=wrong")).status).toBe(404);
    expect(s.lookups).toEqual([]);
  });

  it("gives an empty library for a room without a Drive folder", async () => {
    s.doc = { exists: true, role: "edit", drive: null, sharing: null };
    const res = await get("k=key");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });
});
