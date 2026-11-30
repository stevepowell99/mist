// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useFileSync, type FileSyncBuffer, type OfferReason } from "~/lib/useFileSync";

/**
 * The rules both local editors keep, tested once.
 *
 * These are the behaviours that were fixed in one editor and not the other three
 * times running, which is why the layer exists at all. A fake disk and a fake
 * buffer are enough: nothing here is about CodeMirror or Yjs, and the point of
 * the seam is that it does not know which one it is talking to.
 */

/** A file, and a hash that changes with its content. */
class FakeDisk {
  text: string;
  version: string;
  writes: { body: string; expected: string | null }[] = [];
  refuseNext = false;
  /** POSTs to fail as a network error, as while the service restarts. */
  downFor = 0;
  /** Recovery copies beside the file, as /local/recovery lists them. */
  copies: { id: string; name: string; settled: boolean }[] = [];
  /** The copy ids each bin request named. */
  binRequests: string[][] = [];
  lists = 0;

  constructor(text: string) {
    this.text = text;
    this.version = hash(text);
  }

  set(text: string) {
    this.text = text;
    this.version = hash(text);
  }
}

function hash(s: string) {
  return `v${s.length}-${[...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 99991, 7)}`;
}

/** A buffer that is simply the file's text, the simpler of the two editors. */
function plainBuffer(): FileSyncBuffer & { text: string | null; type(s: string): void } {
  return {
    text: null,
    normalise: (t) => t,
    held() {
      return this.text;
    },
    put(t) {
      this.text = t;
    },
    serialise() {
      return this.text;
    },
    type(s: string) {
      this.text = s;
    },
  };
}

let disk: FakeDisk;

beforeEach(() => {
  disk = new FakeDisk("one\ntwo\nthree\n");
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://local");
    if (init?.method === "POST" && url.pathname === "/local/doc" && disk.downFor > 0) {
      disk.downFor -= 1;
      throw new TypeError("Failed to fetch");
    }
    if (init?.method === "POST" && url.pathname === "/local/doc") {
      const expected = url.searchParams.get("expected");
      const body = String(init.body);
      disk.writes.push({ body, expected });
      if (disk.refuseNext || (expected && expected !== disk.version)) {
        disk.refuseNext = false;
        return new Response("{}", { status: 409 });
      }
      disk.set(body);
      return Response.json({ version: disk.version });
    }
    if (url.pathname === "/local/recovery" && init?.method === "DELETE") {
      const asked = url.searchParams.getAll("copy");
      disk.binRequests.push(asked);
      const binned = disk.copies.filter((c) => asked.includes(c.id) && c.settled);
      disk.copies = disk.copies.filter((c) => !binned.includes(c));
      return Response.json({ binned: binned.map((c) => c.name), kept: [] });
    }
    if (url.pathname === "/local/recovery" && init?.method === "POST") return Response.json({ saved: "copy.md" });
    if (url.pathname === "/local/recovery") {
      disk.lists += 1;
      return Response.json({ copies: disk.copies });
    }
    if (url.searchParams.has("stat")) return Response.json({ version: disk.version });
    return Response.json({ text: disk.text, version: disk.version });
  });
  // The lock is not what these tests are about, and jsdom has no Web Locks.
  vi.stubGlobal("navigator", { ...globalThis.navigator, locks: undefined, sendBeacon: () => true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mount(buffer: FileSyncBuffer, events = {}) {
  return renderHook(() => useFileSync("lf_test", buffer, events));
}

describe("useFileSync", () => {
  it("seeds the buffer from the file and reports ready", async () => {
    const buf = plainBuffer();
    const { result } = mount(buf);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(buf.text).toBe("one\ntwo\nthree\n");
  });

  it("takes somebody else's new work silently", async () => {
    const buf = plainBuffer();
    const adopted: string[] = [];
    const { result } = mount(buf, { onAdopted: (t: string) => adopted.push(t) });
    await waitFor(() => expect(result.current.ready).toBe(true));

    disk.set("one\ntwo\nthree\nfour from an agent\n");
    await act(async () => {
      await result.current.check();
    });

    expect(buf.text).toBe("one\ntwo\nthree\nfour from an agent\n");
    expect(adopted).toHaveLength(1);
  });

  it("offers rather than takes when the file goes back to a version already seen", async () => {
    const buf = plainBuffer();
    const offers: OfferReason[] = [];
    const { result } = mount(buf, { onOffered: (w: OfferReason) => offers.push(w) });
    await waitFor(() => expect(result.current.ready).toBe(true));
    const original = disk.text;

    disk.set(original + "an agent's paragraph, long enough to be a real edit\n");
    await act(async () => {
      await result.current.check();
    });
    expect(offers).toHaveLength(0);

    // Something puts the file back to where it started: a revert, not new work.
    disk.set(original);
    await act(async () => {
      await result.current.check();
    });

    expect(offers).toEqual(["reverted"]);
    expect(buf.text).toBe(original + "an agent's paragraph, long enough to be a real edit\n");
  });

  it("offers rather than takes when a material amount of text has gone", async () => {
    const buf = plainBuffer();
    const offers: OfferReason[] = [];
    disk = new FakeDisk("x".repeat(50000));
    const { result } = mount(buf, { onOffered: (w: OfferReason) => offers.push(w) });
    await waitFor(() => expect(result.current.ready).toBe(true));

    disk.set("x".repeat(49000));
    await act(async () => {
      await result.current.check();
    });

    expect(offers).toEqual(["shrank"]);
    expect(buf.held()).toHaveLength(50000);
  });

  it("offers rather than takes while the buffer has unsaved edits", async () => {
    const buf = plainBuffer();
    const offers: OfferReason[] = [];
    const { result } = mount(buf, { onOffered: (w: OfferReason) => offers.push(w) });
    await waitFor(() => expect(result.current.ready).toBe(true));

    buf.type("one\ntwo\nthree\nmine, still unsaved\n");
    disk.set("one\ntwo\nthree\nsomebody else's, also new\n");
    await act(async () => {
      await result.current.check();
    });

    expect(offers).toEqual(["dirty"]);
    expect(buf.text).toBe("one\ntwo\nthree\nmine, still unsaved\n");
  });

  it("announces one offer per version, not one per poll", async () => {
    const buf = plainBuffer();
    const offers: OfferReason[] = [];
    const { result } = mount(buf, { onOffered: (w: OfferReason) => offers.push(w) });
    await waitFor(() => expect(result.current.ready).toBe(true));

    buf.type("mine\n");
    disk.set("one\ntwo\nthree\ntheirs\n");
    await act(async () => {
      await result.current.check();
      await result.current.check();
      await result.current.check();
    });

    expect(offers).toHaveLength(1);
  });

  it("carries the version it loaded on every write", async () => {
    const buf = plainBuffer();
    const { result } = mount(buf);
    await waitFor(() => expect(result.current.ready).toBe(true));
    const loaded = disk.version;

    buf.type("one\ntwo\nthree\nand mine\n");
    await act(async () => {
      result.current.save();
    });
    await waitFor(() => expect(disk.writes).toHaveLength(1));

    expect(disk.writes[0].expected).toBe(loaded);
    expect(disk.text).toBe("one\ntwo\nthree\nand mine\n");
  });

  it("tries a write again when the file service is briefly down", async () => {
    const buf = plainBuffer();
    const errors: string[] = [];
    let saved = 0;
    const { result } = mount(buf, { onError: (m: string) => errors.push(m), onSaved: () => (saved += 1) });
    await waitFor(() => expect(result.current.ready).toBe(true));

    disk.downFor = 1;
    buf.type("one\ntwo\nthree\nwritten during a restart\n");
    await act(async () => {
      result.current.save();
    });
    await waitFor(() => expect(errors).toHaveLength(1));
    // Nothing else asks for a save; the retry alone has to land it.
    await waitFor(() => expect(saved).toBe(1), { timeout: 4000 });
    expect(disk.text).toBe("one\ntwo\nthree\nwritten during a restart\n");
  });

  it("stops writing once a write is refused", async () => {
    const buf = plainBuffer();
    let conflicts = 0;
    const { result } = mount(buf, { onConflict: () => (conflicts += 1) });
    await waitFor(() => expect(result.current.ready).toBe(true));

    // The file moves under us, so the baseline we hold is stale.
    disk.set("rewritten by something else\n");
    buf.type("one\ntwo\nthree\nand mine\n");
    await act(async () => {
      result.current.save();
    });
    await waitFor(() => expect(conflicts).toBe(1));

    const after = disk.writes.length;
    await act(async () => {
      result.current.save();
      result.current.save();
    });
    expect(disk.writes).toHaveLength(after);
    expect(disk.text).toBe("rewritten by something else\n");
  });

  it("does not poll a file another window holds", async () => {
    const buf = plainBuffer();
    // A real Web Locks implementation that never grants, which is what a second
    // window sees while the first one is open.
    vi.stubGlobal("navigator", {
      ...globalThis.navigator,
      locks: { request: () => new Promise(() => {}) },
    });
    const { result } = mount(buf);
    await waitFor(() => expect(result.current.alreadyOpen).toBe(true));
    expect(result.current.ready).toBe(false);
    expect(buf.text).toBeNull();
  });

  it("keeps a copy beside the file before anything replaces the buffer", async () => {
    const buf = plainBuffer();
    const { result } = mount(buf);
    await waitFor(() => expect(result.current.ready).toBe(true));
    buf.type("work worth keeping\n");

    let saved: string | null = null;
    await act(async () => {
      saved = await result.current.saveRecovery();
    });
    expect(saved).toBe("copy.md");
  });

  it("takes the file from disk when the user asks for it", async () => {
    const buf = plainBuffer();
    const { result } = mount(buf);
    await waitFor(() => expect(result.current.ready).toBe(true));

    buf.type("mine\n");
    disk.set("theirs\n");
    await act(async () => {
      result.current.halt();
      await result.current.takeDisk();
    });

    expect(buf.text).toBe("theirs\n");

    // And writing resumes, on the new baseline.
    buf.type("theirs, plus mine\n");
    await act(async () => {
      result.current.save();
    });
    await waitFor(() => expect(disk.text).toBe("theirs, plus mine\n"));
  });

  it("normalises the incoming file through the buffer before comparing", async () => {
    // The Yjs editor's buffer is not the file's bytes: the frontmatter is
    // rewritten on the way in. Comparing raw file length against buffer length
    // would read that difference as text going missing.
    const frontmatter = "---\nmist:\n  threads: []\n---\n";
    const body = "y".repeat(3000);
    disk = new FakeDisk(frontmatter + body);
    const offers: OfferReason[] = [];
    const buf: FileSyncBuffer = {
      text: null as string | null,
      normalise: (t) => t.replace(frontmatter, ""),
      held() {
        return this.text;
      },
      put(t: string) {
        this.text = this.normalise(t);
      },
      serialise() {
        return this.text;
      },
    } as FileSyncBuffer & { text: string | null };

    const { result } = mount(buf, { onOffered: (w: OfferReason) => offers.push(w) });
    await waitFor(() => expect(result.current.ready).toBe(true));

    disk.set(frontmatter + body + "z");
    await act(async () => {
      await result.current.check();
    });

    expect(offers).toHaveLength(0);
    expect(buf.held()).toBe(body + "z");
  });

  describe("recovery copies beside the file", () => {
    const A = { id: "lf_a", name: "test (unsaved 2026-11-20 0915).md" };
    const B = { id: "lf_b", name: "test (unsaved 2026-11-20 0930).md" };

    it("lists the settled copies once the file is open, and only those", async () => {
      disk.copies = [{ ...A, settled: true }, { ...B, settled: false }];
      const { result } = mount(plainBuffer());
      await waitFor(() => expect(result.current.settled).toEqual([A]));
    });

    it("bins only the settled copies it was shown, then lists again", async () => {
      disk.copies = [{ ...A, settled: true }, { ...B, settled: false }];
      const { result } = mount(plainBuffer());
      await waitFor(() => expect(result.current.settled).toEqual([A]));

      let outcome: Awaited<ReturnType<typeof result.current.binSettled>> = null;
      await act(async () => {
        outcome = await result.current.binSettled();
      });

      expect(disk.binRequests).toEqual([[A.id]]);
      expect(outcome).toEqual({ binned: [A.name], kept: [] });
      expect(result.current.settled).toEqual([]);
      expect(disk.copies.map((c) => c.id)).toEqual([B.id]);
    });

    it("looks again after a save while a copy is beside the file", async () => {
      disk.copies = [{ ...B, settled: false }];
      const buf = plainBuffer();
      const { result } = mount(buf);
      await waitFor(() => expect(result.current.ready).toBe(true));
      await waitFor(() => expect(disk.lists).toBe(1));

      // The user types the copy's text back in; once saved, the copy keeps nothing.
      disk.copies = [{ ...B, settled: true }];
      buf.type("one\ntwo\nthree\nand the paragraph from the copy\n");
      await act(async () => {
        await result.current.save();
      });

      await waitFor(() => expect(result.current.settled).toEqual([B]));
    });

    it("does not list again after a save when there were no copies", async () => {
      const buf = plainBuffer();
      const { result } = mount(buf);
      await waitFor(() => expect(disk.lists).toBe(1));
      buf.type("one\ntwo\nthree\nfour\n");
      await act(async () => {
        await result.current.save();
      });
      expect(disk.lists).toBe(1);
    });
  });
});
