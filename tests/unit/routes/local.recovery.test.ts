import { describe, it, expect, vi, beforeEach } from "vitest";
import { pathToId } from "~/lib/localfs-ids";

/* A folder on disk, in memory: each file by its local id, with its folder. */
const fs = vi.hoisted(() => ({
  files: new Map<string, { name: string; text: string; parent: string }>(),
  writes: [] as string[],
  trashed: [] as string[],
}));

vi.mock("~/lib/cloudflare.server", () => ({
  getCloudflare: vi.fn().mockReturnValue({ env: {} }),
}));

vi.mock("~/lib/drive-access.server", () => ({
  openDriveRequest: vi.fn().mockResolvedValue({ token: "t" }),
}));

vi.mock("~/lib/google.server", () => ({
  isLocalMode: () => true,
  getDriveAccessToken: async () => "token",
  driveRead: async (_t: string, id: string) => {
    const f = fs.files.get(id);
    if (!f) throw new Error("local file not found");
    return { text: f.text, version: "v" };
  },
  driveGetMeta: async (_t: string, id: string) => {
    const f = fs.files.get(id);
    if (!f) throw new Error("local file not found");
    return { id, name: f.name, parents: [f.parent], version: "v" };
  },
  driveListFolder: async (_t: string, folder: string) =>
    [...fs.files.entries()].filter(([, f]) => f.parent === folder).map(([id, f]) => ({ id, name: f.name, isFolder: false })),
  driveWrite: async (_t: string, id: string, text: string) => {
    // A new file beside the document: its name is the last part of its path.
    const path = (await import("~/lib/localfs-ids")).idToPath(id)!;
    fs.files.set(id, { name: path.split("/").pop()!, text, parent: FOLDER });
    fs.writes.push(path.split("/").pop()!);
    return { version: "v" };
  },
  // Local mode's trash moves the file into .gmist-trash beside it; here it
  // simply leaves the folder.
  driveTrash: async (_t: string, id: string) => {
    const f = fs.files.get(id);
    if (!f) throw new Error("local file not found");
    fs.files.delete(id);
    fs.trashed.push(f.name);
  },
}));

import { action, loader } from "~/routes/local.recovery";

const FOLDER = pathToId("/notes");
const DOC = pathToId("/notes/report.md");
const context = {} as Parameters<typeof action>[0]["context"];

function file(path: string, text: string) {
  fs.files.set(pathToId(path), { name: path.split("/").pop()!, text, parent: FOLDER });
}

async function recover(text: string, id = DOC) {
  const res = await action({
    request: new Request(`https://local.test/local/recovery?id=${encodeURIComponent(id)}`, { method: "POST", body: text }),
    context,
    params: {},
  } as Parameters<typeof action>[0]);
  return (await res.json()) as { saved?: string | null; unchanged?: boolean; error?: string };
}

describe("POST /local/recovery: a copy of the buffer beside the file", () => {
  beforeEach(() => {
    fs.files.clear();
    fs.writes.length = 0;
    file("/notes/report.md", "# Report\n\non disk\n");
  });

  it("writes a copy when the buffer holds text the file on disk does not", async () => {
    const r = await recover("# Report\n\ntyped here\n");
    expect(r.saved).toMatch(/^report \(unsaved \d{4}-\d\d-\d\d \d{4}\)\.md$/);
    expect(fs.writes).toHaveLength(1);
  });

  it("writes nothing when the buffer matches the file on disk, line endings aside", async () => {
    const r = await recover("# Report\r\n\r\non disk\r\n");
    expect(r).toEqual({ saved: null, unchanged: true });
    expect(fs.writes).toHaveLength(0);
  });

  it("writes nothing when a copy beside the file already holds this text, and names that copy", async () => {
    file("/notes/report (unsaved 2026-11-20 0915).md", "# Report\n\ntyped here\n");
    const r = await recover("# Report\r\n\r\ntyped here\r\n");
    expect(r.saved).toBe("report (unsaved 2026-11-20 0915).md");
    expect(fs.writes).toHaveLength(0);
  });

  it("a second request with the same text, as taking the disk version sends after a conflict, writes once", async () => {
    const first = await recover("# Report\n\ntyped here\n");
    const second = await recover("# Report\n\ntyped here\n");
    expect(second.saved).toBe(first.saved);
    expect(fs.writes).toHaveLength(1);
  });

  it("a copy of another file with a similar name does not count", async () => {
    file("/notes/report2 (unsaved 2026-11-20 0915).md", "# Report\n\ntyped here\n");
    file("/notes/report (unsaved 2026-11-20 0915).txt", "# Report\n\ntyped here\n");
    const r = await recover("# Report\n\ntyped here\n");
    expect(fs.writes).toHaveLength(1);
    expect(r.saved).not.toBe("report2 (unsaved 2026-11-20 0915).md");
  });

  it("two different texts within one minute get a copy each; the second does not overwrite the first", async () => {
    const a = await recover("# Report\n\nfirst typing\n");
    const b = await recover("# Report\n\nsecond typing\n");
    expect(a.saved).not.toBe(b.saved);
    expect(fs.files.get(pathToId(`/notes/${a.saved}`))?.text).toBe("# Report\n\nfirst typing\n");
    expect(fs.writes).toHaveLength(2);
  });

  it("a different text gets a copy of its own, beside an earlier one", async () => {
    file("/notes/report (unsaved 2026-11-20 0915).md", "# Report\n\nearlier typing\n");
    await recover("# Report\n\nlater typing\n");
    expect(fs.writes).toHaveLength(1);
  });
});

async function list(id = DOC) {
  const res = await loader({
    request: new Request(`https://local.test/local/recovery?id=${encodeURIComponent(id)}`),
    context,
    params: {},
  } as Parameters<typeof loader>[0]);
  return (await res.json()) as { copies?: { id: string; name: string; settled: boolean }[]; error?: string };
}

async function bin(copies: string[], id = DOC) {
  const q = copies.map((c) => `&copy=${encodeURIComponent(c)}`).join("");
  const res = await action({
    request: new Request(`https://local.test/local/recovery?id=${encodeURIComponent(id)}${q}`, { method: "DELETE" }),
    context,
    params: {},
  } as Parameters<typeof action>[0]);
  return (await res.json()) as { binned?: string[]; kept?: string[]; error?: string };
}

describe("settled recovery copies: listed, and binned only while the file holds their text", () => {
  const SETTLED = "/notes/report (unsaved 2026-11-20 0915).md";
  const OPEN = "/notes/report (unsaved 2026-11-20 0930).md";

  beforeEach(() => {
    fs.files.clear();
    fs.writes.length = 0;
    fs.trashed.length = 0;
    file("/notes/report.md", "# Report\n\nagreed text\n");
    file(SETTLED, "# Report\r\n\r\nagreed text\r\n");
    file(OPEN, "# Report\n\nsomething only the copy holds\n");
  });

  it("lists the copies beside the file, each saying whether the file now holds its text", async () => {
    file("/notes/report2 (unsaved 2026-11-20 0915).md", "# Report\n\nagreed text\n");
    file("/notes/other.md", "# Report\n\nagreed text\n");
    const r = await list();
    expect(r.copies).toEqual(
      expect.arrayContaining([
        { id: pathToId(SETTLED), name: "report (unsaved 2026-11-20 0915).md", settled: true },
        { id: pathToId(OPEN), name: "report (unsaved 2026-11-20 0930).md", settled: false },
      ]),
    );
    expect(r.copies).toHaveLength(2);
  });

  it("bins a copy whose text the file holds, to the trash and nowhere else", async () => {
    const r = await bin([pathToId(SETTLED)]);
    expect(r).toEqual({ binned: ["report (unsaved 2026-11-20 0915).md"], kept: [] });
    expect(fs.trashed).toEqual(["report (unsaved 2026-11-20 0915).md"]);
    expect(fs.files.has(pathToId(OPEN))).toBe(true);
  });

  it("keeps a copy that holds anything the file does not, even when asked to bin it", async () => {
    const r = await bin([pathToId(OPEN)]);
    expect(r).toEqual({ binned: [], kept: ["report (unsaved 2026-11-20 0930).md"] });
    expect(fs.trashed).toHaveLength(0);
  });

  it("checks again at the moment of binning: a file that moved since the list keeps the copy", async () => {
    expect((await list()).copies?.find((c) => c.id === pathToId(SETTLED))?.settled).toBe(true);
    file("/notes/report.md", "# Report\n\nagreed text, then edited by an agent\n");
    const r = await bin([pathToId(SETTLED)]);
    expect(r.binned).toEqual([]);
    expect(fs.trashed).toHaveLength(0);
  });

  it("bins nothing that is not a recovery copy of this file, whatever its text", async () => {
    file("/notes/other.md", "# Report\n\nagreed text\n");
    file("/notes/report2 (unsaved 2026-11-20 0915).md", "# Report\n\nagreed text\n");
    const r = await bin([DOC, pathToId("/notes/other.md"), pathToId("/notes/report2 (unsaved 2026-11-20 0915).md")]);
    expect(r.binned).toEqual([]);
    expect(fs.trashed).toHaveLength(0);
    expect(fs.files.has(DOC)).toBe(true);
  });

  it("bins nothing when no copy is named", async () => {
    const r = await bin([]);
    expect(r.binned).toEqual([]);
    expect(fs.trashed).toHaveLength(0);
  });
});
