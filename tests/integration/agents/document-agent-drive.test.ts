/**
 * DocumentAgent against a fake Drive: what a Drive-bound room may write, and
 * when one Drive file shares one room.
 *
 * The invariant under test: a room writes to Drive only when Drive's body at
 * write time equals the body the room last adopted or saved. When the room and
 * Drive have both changed, nothing is written until a person with the edit
 * link chooses which version to keep, and the version not kept is saved
 * alongside first; if that copy cannot be written, nothing happens at all.
 *
 * The fake Drive refuses a write whose expected revision is missing or out of
 * date, as `driveWrite` does, and can change itself between the agent's check
 * and its write (`beforeWrite`), which is the race a read-then-write leaves.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mockState, resetMockState, storeFor } from "./mock-agents";
import { INTERNAL_HEADER } from "~/shared/constants";

vi.mock("agents", async () => await import("./mock-agents"));

interface FakeFile {
  text: string;
  version: string;
  rev: number;
  name: string;
  folderId: string;
  siblings: { name: string; tag: string; text: string }[];
  writes: { text: string; expected: string | null }[];
  failSibling: boolean;
  beforeWrite?: () => void;
}

const h = vi.hoisted(() => ({ files: new Map<string, unknown>(), role: "edit" as "edit" | "suggest" | null }));

vi.mock("../../../app/lib/backend.server", () => ({
  DriveBackend: class {
    constructor(
      private readonly meta: { fileId: string },
      _env: unknown,
    ) {}
    private get f(): FakeFile {
      const f = h.files.get(this.meta.fileId) as FakeFile | undefined;
      if (!f) throw new Error("Drive file not found");
      return f;
    }
    async version() {
      return this.f.version;
    }
    async read() {
      return { text: this.f.text, version: this.f.version };
    }
    async write(text: string, expected: string | null) {
      const f = this.f;
      const race = f.beforeWrite;
      f.beforeWrite = undefined;
      race?.();
      if (!expected) throw new Error("refusing a write with no expected revision");
      if (expected !== f.version) throw new Error("file changed upstream; reload and retry");
      f.writes.push({ text, expected });
      f.rev += 1;
      f.text = text;
      f.version = `r${f.rev}`;
      return { version: f.version };
    }
    async saveSibling(text: string, tag: string) {
      const f = this.f;
      if (f.failSibling) throw new Error("Drive create failed (403)");
      const name = `notes (${tag} ${f.siblings.length + 1}).md`;
      f.siblings.push({ name, tag, text });
      return name;
    }
    async sharing() {
      return [];
    }
  },
}));

vi.mock("../../../app/lib/google.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../app/lib/google.server")>()),
  getDriveAccessToken: async () => "token",
  driveGetMeta: async (_token: string, id: string) => {
    const f = h.files.get(id) as FakeFile | undefined;
    if (!f) throw new Error("Drive file not found");
    return { id, name: f.name, parents: [f.folderId], version: f.version };
  },
}));

vi.mock("../../../app/lib/drive-access.server", () => ({
  fileAccessRole: async () => h.role,
}));

const SESSION_SECRET = "session-secret";
const ENV = {
  GOOGLE_CLIENT_ID: "client",
  GOOGLE_CLIENT_SECRET: "secret",
  GOOGLE_REFRESH_TOKEN: "refresh",
  SESSION_SECRET,
  DocumentAgent: {},
};

const FILE_ID = "1FakeDriveFileId_abcdefghijklmn";
const A = "# Agenda\n\n- welcome\n- strands\n";
const OUTSIDE = "# Agenda\n\n- welcome\n- strands\n- edited on disk at 18:57\n";

function makeFile(id: string, text: string): FakeFile {
  const f: FakeFile = {
    text,
    version: "r1",
    rev: 1,
    name: "notes.md",
    folderId: "folder-1",
    siblings: [],
    writes: [],
    failSibling: false,
  };
  h.files.set(id, f);
  return f;
}

function editOutside(f: FakeFile, text: string) {
  f.rev += 1;
  f.text = text;
  f.version = `r${f.rev}`;
}

/** Let the connect-time Drive check and any save chain settle. */
async function settle() {
  for (let i = 0; i < 10; i++) await new Promise<void>((r) => setTimeout(r, 0));
}

function stored(name: string, key: string): string | null {
  const buf = storeFor(name).get(key);
  return buf ? new TextDecoder().decode(new Uint8Array(buf)) : null;
}

function events(type: string) {
  return mockState.broadcasts.filter((b) => b.msg.type === type);
}

describe("DocumentAgent on a Drive file", () => {
  type AgentClass = typeof import("../../../agents/document").default;
  let DocumentAgent: AgentClass;
  let agent: InstanceType<AgentClass>;
  let keys: { editKey: string; suggestKey: string };
  let nextConn = 1;

  function newAgent(name = "test-doc") {
    const a = new DocumentAgent({} as never, {} as never);
    (a as unknown as { name: string }).name = name;
    (a as unknown as { env: unknown }).env = ENV;
    return a;
  }

  async function seed(a: InstanceType<AgentClass>, f: FakeFile) {
    const res = await a.onRequest(
      new Request("https://do/", {
        method: "POST",
        headers: { "Content-Type": "application/json", [INTERNAL_HEADER]: SESSION_SECRET },
        body: JSON.stringify({
          content: f.text,
          threads: [],
          drive: { fileId: FILE_ID, name: f.name, folderId: f.folderId },
          driveVersion: f.version,
        }),
      }),
    );
    return (await res.json()) as { editKey: string; suggestKey: string };
  }

  /** A browser joining the room with a key: onConnect runs the Drive check. */
  async function connect(key = keys.editKey) {
    const conn = {
      id: `conn-${nextConn++}`,
      state: null as unknown,
      setState(s: unknown) {
        this.state = s;
      },
      send: () => {},
      close: vi.fn(),
    };
    mockState.connections.set(conn.id, conn);
    await agent.onConnect(conn as never, { request: { url: `https://do/?k=${key}` } } as never);
    await settle();
    return conn;
  }

  async function control(conn: { id: string }, msg: Record<string, unknown>) {
    await agent.onMessage(conn as never, JSON.stringify(msg));
    await settle();
  }

  /** The room's body, as every connected editor sees it. */
  function body(): string {
    return (agent as unknown as { doc: { getText(n: string): { toString(): string } } }).doc.getText("body").toString();
  }

  /** Type into the room, as an editor would. */
  function type(at: string, text: string) {
    const ytext = (agent as unknown as { doc: { getText(n: string): { toString(): string; insert(i: number, s: string): void } } }).doc.getText("body");
    const i = ytext.toString().indexOf(at);
    if (i < 0) throw new Error(`no "${at}" in the room`);
    ytext.insert(i + at.length, text);
  }

  beforeEach(async () => {
    resetMockState();
    h.files.clear();
    h.role = "edit";
    nextConn = 1;
    DocumentAgent = (await import("../../../agents/document")).default;
    mockState.factory = (name) => newAgent(name);
    agent = newAgent();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("a room never writes over a newer Drive version", () => {
    it("a clean room reconnecting after an outside edit takes Drive's version and writes nothing", async () => {
      const f = makeFile(FILE_ID, A);
      keys = await seed(agent, f);
      editOutside(f, OUTSIDE);
      await connect();
      expect(body()).toBe(OUTSIDE);
      expect(f.writes).toHaveLength(0);
      expect(f.siblings).toHaveLength(0);
      expect(events("reloaded")).toHaveLength(1);
    });

    it("a stale room with unsaved edits reconnecting after an outside edit writes nothing and asks which to keep", async () => {
      const f = makeFile(FILE_ID, A);
      keys = await seed(agent, f);
      await connect();
      type("- strands", " (room edit)");
      editOutside(f, OUTSIDE);
      const conn = await connect();

      expect(f.text).toBe(OUTSIDE);
      expect(f.writes).toHaveLength(0);
      expect(f.siblings).toHaveLength(0);
      expect(stored("test-doc", "driveVersion")).toBe("r1"); // the baseline did not move
      expect(events("diverged").at(-1)?.msg.reason).toBe("both");
      expect(body()).toContain("(room edit)");

      // A save while the two disagree is refused too.
      await control(conn, { type: "doc", content: body(), commitNow: true });
      expect(f.text).toBe(OUTSIDE);
      expect(f.writes).toHaveLength(0);
      expect(stored("test-doc", "diverged")).toBeTruthy(); // still waiting for a choice
    });

    it("a room open since before an outside edit adds a comment and saves: the save is refused", async () => {
      const f = makeFile(FILE_ID, A);
      keys = await seed(agent, f);
      const conn = await connect();
      editOutside(f, OUTSIDE); // made on disk; the room has not looked since
      type("- strands", " {>>is this the right word?<<}");
      await control(conn, { type: "doc", content: body(), commitNow: true });

      expect(f.text).toBe(OUTSIDE);
      expect(f.writes).toHaveLength(0);
      expect(events("diverged")).toHaveLength(1);
      expect(events("committed")).toHaveLength(0);
    });

    it("Drive changing between the check and the write: the write is refused and Drive keeps the change", async () => {
      const f = makeFile(FILE_ID, A);
      keys = await seed(agent, f);
      const conn = await connect();
      type("- strands", " (room edit)");
      f.beforeWrite = () => editOutside(f, OUTSIDE);
      await control(conn, { type: "doc", content: body(), commitNow: true });

      expect(f.text).toBe(OUTSIDE);
      expect(f.writes).toHaveLength(0);
      expect(events("diverged")).toHaveLength(1);
      expect(events("committed")).toHaveLength(0);
    });

    it("a re-upload of the room's own content under a new revision id does not block a save", async () => {
      const f = makeFile(FILE_ID, A);
      keys = await seed(agent, f);
      const conn = await connect();
      editOutside(f, A); // Drive for Desktop re-uploads the same bytes
      type("- strands", " (room edit)");
      await control(conn, { type: "doc", content: body(), commitNow: true });

      expect(f.text).toBe(body());
      expect(f.writes).toHaveLength(1);
      expect(events("committed")).toHaveLength(1);
      expect(events("diverged")).toHaveLength(0);
    });

    it("an ordinary save lands and moves the baseline to what was written", async () => {
      const f = makeFile(FILE_ID, A);
      keys = await seed(agent, f);
      const conn = await connect();
      type("- strands", " (room edit)");
      await control(conn, { type: "doc", content: body(), commitNow: true });
      expect(f.text).toBe(body());
      expect(stored("test-doc", "lastCommitMd")).toBe(body());
      expect(stored("test-doc", "driveVersion")).toBe(f.version);
    });

    it("a clean room does not silently take a Drive version that is much shorter", async () => {
      const long = "# Notes\n\n" + "A paragraph of the agenda that matters.\n".repeat(60);
      const f = makeFile(FILE_ID, long);
      keys = await seed(agent, f);
      editOutside(f, "# Notes\n\nA paragraph of the agenda that matters.\n");
      await connect();
      expect(body()).toBe(long);
      expect(f.writes).toHaveLength(0);
      expect(events("diverged").at(-1)?.msg.reason).toBe("shrank");
    });

    it("a clean room does not silently take Drive going back to a version it has already saved", async () => {
      const f = makeFile(FILE_ID, A);
      keys = await seed(agent, f);
      const conn = await connect();
      type("- strands", " (room edit)");
      const saved = body();
      await control(conn, { type: "doc", content: saved, commitNow: true });
      expect(f.text).toBe(saved);

      editOutside(f, A); // a stale copy pushed back up
      await connect();
      expect(body()).toBe(saved);
      expect(f.writes).toHaveLength(1);
      expect(events("diverged").at(-1)?.msg.reason).toBe("reverted");

      // Drive comes back to the room's version by itself: everyone is told.
      editOutside(f, saved);
      await connect();
      expect(events("in-sync")).toHaveLength(1);
    });

    it("a polled check takes an outside edit into a clean room while it is open", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const f = makeFile(FILE_ID, A);
      keys = await seed(agent, f);
      const conn = await connect();
      editOutside(f, OUTSIDE);
      vi.setSystemTime(Date.now() + 60_000);
      await control(conn, { type: "check" });
      expect(body()).toBe(OUTSIDE);
      expect(f.writes).toHaveLength(0);
    });
  });

  describe("choosing which version to keep", () => {
    /** The room and Drive have both changed; returns the room's text. */
    async function diverge(f: FakeFile) {
      keys = await seed(agent, f);
      await connect();
      type("- strands", " (room edit)");
      editOutside(f, OUTSIDE);
      const conn = await connect();
      expect(events("diverged")).toHaveLength(1);
      return { conn, room: body() };
    }

    it("keeping this room's version writes it, with Drive's version saved alongside first", async () => {
      const f = makeFile(FILE_ID, A);
      const { conn, room } = await diverge(f);
      await control(conn, { type: "keep", content: room });

      expect(f.siblings).toEqual([expect.objectContaining({ tag: "drive copy", text: OUTSIDE })]);
      expect(f.text).toBe(room);
      expect(events("committed")).toHaveLength(1);
      expect(events("kept").at(-1)?.msg).toMatchObject({ side: "drive", name: f.siblings[0].name });
    });

    it("keeping this room's version writes nothing when Drive's version cannot be saved alongside", async () => {
      const f = makeFile(FILE_ID, A);
      const { conn, room } = await diverge(f);
      f.failSibling = true;
      await control(conn, { type: "keep", content: room });

      expect(f.text).toBe(OUTSIDE);
      expect(f.writes).toHaveLength(0);
      expect(events("save-error")).toHaveLength(1);
      expect(events("committed")).toHaveLength(0);
    });

    it("loading Drive's version saves this room's version alongside first", async () => {
      const f = makeFile(FILE_ID, A);
      const { conn, room } = await diverge(f);
      await control(conn, { type: "pull", content: room });

      expect(f.siblings).toEqual([expect.objectContaining({ tag: "gmist unsaved", text: room })]);
      expect(body()).toBe(OUTSIDE);
      expect(f.writes).toHaveLength(0);
      expect(events("kept").at(-1)?.msg).toMatchObject({ side: "room" });
    });

    it("loading Drive's version replaces nothing when this room's version cannot be saved alongside", async () => {
      const f = makeFile(FILE_ID, A);
      const { conn, room } = await diverge(f);
      f.failSibling = true;
      await control(conn, { type: "pull", content: room });

      expect(body()).toBe(room);
      expect(f.text).toBe(OUTSIDE);
      expect(events("save-error")).toHaveLength(1);
      expect(events("reloaded")).toHaveLength(0);
    });

    it("a suggest-link visitor cannot choose either version", async () => {
      const f = makeFile(FILE_ID, A);
      const { room } = await diverge(f);
      const visitor = await connect(keys.suggestKey);
      await control(visitor, { type: "keep", content: room });
      await control(visitor, { type: "pull", content: room });

      expect(f.text).toBe(OUTSIDE);
      expect(f.writes).toHaveLength(0);
      expect(f.siblings).toHaveLength(0);
      expect(body()).toBe(room);
    });
  });

  describe("one room per Drive file", () => {
    async function open(fileId = FILE_ID) {
      const { importDriveFileToRoom } = await import("../../../app/lib/drive-import.server");
      return importDriveFileToRoom(ENV as never, fileId, "steve@example.com");
    }
    const roomOf = (url: string) => url.match(/^\/docs\/([a-z0-9]{8})\?k=(\w+)$/)!;

    it("opening one file twice gives the same room and the same link", async () => {
      makeFile(FILE_ID, A);
      const first = await open();
      const second = await open();
      expect(first.ok && second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      expect(second.url).toBe(first.url);
      expect(mockState.agents.size).toBe(1);
    });

    it("a commenter opening the file reaches the same room by its suggest link", async () => {
      makeFile(FILE_ID, A);
      const owner = await open();
      h.role = "suggest";
      const commenter = await open();
      if (!owner.ok || !commenter.ok) throw new Error("open failed");
      const [, ownerRoom, ownerKey] = roomOf(owner.url);
      const [, commenterRoom, commenterKey] = roomOf(commenter.url);
      expect(commenterRoom).toBe(ownerRoom);
      expect(commenterKey).not.toBe(ownerKey);
      expect(commenter.role).toBe("suggest");
    });

    it("a reopen after the file was renamed and moved updates the room's binding", async () => {
      const f = makeFile(FILE_ID, A);
      const first = await open();
      if (!first.ok) throw new Error("open failed");
      f.name = "renamed.md";
      f.folderId = "folder-2";
      await open();
      const [, room, key] = roomOf(first.url);
      const res = await (mockState.agents.get(room) as InstanceType<AgentClass>).onRequest(
        new Request(`https://do/?k=${key}`),
      );
      const meta = (await res.json()) as { drive: { name: string; folderId: string } };
      expect(meta.drive).toMatchObject({ name: "renamed.md", folderId: "folder-2" });
    });

    it("a reopen does not replace the room's text with Drive's: the room reconciles on connect", async () => {
      const f = makeFile(FILE_ID, A);
      const first = await open();
      if (!first.ok) throw new Error("open failed");
      editOutside(f, OUTSIDE);
      await open();
      const [, room] = roomOf(first.url);
      expect(stored(room, "lastCommitMd")).toBe(A);
    });

    it("the file's room id taken by a room bound to nothing sends the open to a room of its own", async () => {
      makeFile(FILE_ID, A);
      const { roomIdForDriveFile } = await import("../../../app/lib/drive-import.server");
      const taken = await roomIdForDriveFile(FILE_ID);
      const squatter = newAgent(taken);
      mockState.agents.set(taken, squatter);
      await squatter.onRequest(new Request("https://do/", { method: "POST" }));

      const result = await open();
      if (!result.ok) throw new Error("open failed");
      const [, room] = roomOf(result.url);
      expect(room).not.toBe(taken);
      expect(JSON.parse(stored(room, "drive")!)).toMatchObject({ fileId: FILE_ID });
    });

    it("a POST from outside the Worker cannot bind a room to a Drive file", async () => {
      makeFile(FILE_ID, A);
      const res = await agent.onRequest(
        new Request("https://do/", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: "x", drive: { fileId: FILE_ID, name: "notes.md", folderId: "folder-1" } }),
        }),
      );
      expect(res.status).toBe(200);
      expect(stored("test-doc", "drive")).toBeNull();
    });
  });
});
