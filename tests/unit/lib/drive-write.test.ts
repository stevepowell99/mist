/**
 * driveWrite, the Drive implementation: a conditional write that refuses when
 * it has nothing to compare against, and reads the revision list back to find
 * any upload that landed between its check and its write.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { driveWrite } from "~/lib/google-drive.server";

interface FakeDrive {
  head: string | null;
  revisions: { id: string; text: string }[];
  /** Runs after the precondition's metadata read, before the upload. */
  onCheck?: () => void;
  uploads: string[];
  listFails?: boolean;
}

function install(drive: FakeDrive) {
  let next = drive.revisions.length + 1;
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/upload/drive/v3/files/") && init?.method === "PATCH") {
      const text = String(init.body);
      const id = `r${next++}`;
      drive.revisions.push({ id, text });
      drive.head = id;
      drive.uploads.push(text);
      return Response.json({ headRevisionId: id });
    }
    if (/\/revisions\/[^/?]+\?alt=media/.test(url)) {
      const id = url.match(/\/revisions\/([^/?]+)\?/)![1];
      return new Response(drive.revisions.find((r) => r.id === id)!.text);
    }
    if (url.includes("/revisions?")) {
      if (drive.listFails) return new Response("nope", { status: 500 });
      return Response.json({ revisions: drive.revisions.map((r) => ({ id: r.id })) });
    }
    if (url.includes("/drive/v3/files/") && url.includes("fields=id,name,parents,headRevisionId")) {
      const body = { id: "file", name: "notes.md", parents: ["folder"], headRevisionId: drive.head ?? undefined };
      const race = drive.onCheck;
      drive.onCheck = undefined;
      race?.();
      return Response.json(body);
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("driveWrite", () => {
  it("refuses a write with no expected revision, and sends nothing", async () => {
    const drive: FakeDrive = { head: "r1", revisions: [{ id: "r1", text: "a" }], uploads: [] };
    install(drive);
    await expect(driveWrite("token", "file", "b", null)).rejects.toThrow(/no expected revision/);
    expect(drive.uploads).toHaveLength(0);
  });

  it("refuses when Drive reports no revision id for the file", async () => {
    const drive: FakeDrive = { head: null, revisions: [], uploads: [] };
    install(drive);
    await expect(driveWrite("token", "file", "b", "r1")).rejects.toThrow(/no revision id/);
    expect(drive.uploads).toHaveLength(0);
  });

  it("refuses when the file moved past the expected revision", async () => {
    const drive: FakeDrive = { head: "r2", revisions: [{ id: "r1", text: "a" }, { id: "r2", text: "c" }], uploads: [] };
    install(drive);
    await expect(driveWrite("token", "file", "b", "r1")).rejects.toThrow(/changed upstream/);
    expect(drive.uploads).toHaveLength(0);
  });

  it("writes on the expected revision and reports nothing overwritten", async () => {
    const drive: FakeDrive = { head: "r1", revisions: [{ id: "r1", text: "a" }], uploads: [] };
    install(drive);
    const result = await driveWrite("token", "file", "b", "r1");
    expect(result.version).toBe("r2");
    expect(result.overwritten).toEqual([]);
  });

  it("names an upload that landed between the check and the write, with its text", async () => {
    const drive: FakeDrive = { head: "r1", revisions: [{ id: "r1", text: "a" }], uploads: [] };
    drive.onCheck = () => {
      drive.revisions.push({ id: "rX", text: "landed meanwhile\r\n" });
      drive.head = "rX";
    };
    install(drive);
    const result = await driveWrite("token", "file", "b", "r1");
    expect(result.overwritten).toEqual([{ revision: "rX", text: "landed meanwhile\n" }]);
  });

  it("says it could not tell, rather than none, when the revision list cannot be read", async () => {
    const drive: FakeDrive = { head: "r1", revisions: [{ id: "r1", text: "a" }], uploads: [], listFails: true };
    install(drive);
    const result = await driveWrite("token", "file", "b", "r1");
    expect(result.overwritten).toBeNull();
  });
});
