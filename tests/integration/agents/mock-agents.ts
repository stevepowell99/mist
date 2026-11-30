/**
 * A stand-in for the `agents` package, shared by the DocumentAgent integration
 * tests. The real package imports `cloudflare:` modules that plain Vitest cannot
 * load, so each test file mocks it with this module:
 *
 *   vi.mock("agents", async () => await import("./mock-agents"));
 *
 * Each agent instance keeps its SQL rows in a store keyed by its name, so two
 * instances with one name share storage (a Durable Object restart) and two rooms
 * keep theirs apart. `getAgentByName` hands out one instance per name from the
 * factory a test registers, which is how the Worker-side import code reaches a
 * room in these tests.
 */
import { vi } from "vitest";

export const mockState = {
  stores: new Map<string, Map<string, ArrayBuffer>>(),
  connections: new Map<string, unknown>(),
  setAlarm: vi.fn(),
  /** Every control message an agent broadcast, in order. */
  broadcasts: [] as { name: string; msg: Record<string, unknown> }[],
  agents: new Map<string, unknown>(),
  factory: null as null | ((name: string) => unknown),
};

/** Clear every store, connection, broadcast and agent between tests. */
export function resetMockState() {
  mockState.stores = new Map();
  mockState.connections = new Map();
  mockState.setAlarm = vi.fn();
  mockState.broadcasts = [];
  mockState.agents = new Map();
  mockState.factory = null;
}

export function storeFor(name: string): Map<string, ArrayBuffer> {
  let store = mockState.stores.get(name);
  if (!store) {
    store = new Map();
    mockState.stores.set(name, store);
  }
  return store;
}

export class Agent {
  name = "test-doc";
  env: Record<string, unknown> = {};
  ctx = {
    storage: {
      get setAlarm() {
        return mockState.setAlarm;
      },
    },
  };

  sql(strings: TemplateStringsArray, ...values: unknown[]) {
    const store = storeFor(this.name);
    const raw = strings.join("$").trim();
    const query = raw.toLowerCase();

    if (query.includes("create table")) return [];

    if (query.includes("delete from doc_state")) {
      // Parameterised single-key delete, or the whole table.
      if (typeof values[0] === "string") store.delete(values[0]);
      else store.clear();
      return [];
    }

    if (query.includes("select") && query.includes("from doc_state")) {
      // Literal key (e.g. WHERE key = 'state') or parameterised (WHERE key = $)
      const literal = raw.match(/key\s*=\s*'(\w+)'/i);
      const keyName = literal ? literal[1] : typeof values[0] === "string" ? values[0] : undefined;
      if (keyName) {
        const buf = store.get(keyName);
        if (buf) return [{ value: buf }];
      }
      return [];
    }

    if (query.includes("insert into doc_state")) {
      // A literal key (VALUES ('state', $)) or a parameterised one (VALUES ($, $)).
      // Keys are matched in the original case: driveVersion is not driveversion.
      const match = raw.match(/values\s*\(\s*'(\w+)'/i);
      const key = match ? match[1] : typeof values[0] === "string" ? values[0] : undefined;
      const val = match ? values[0] : values[1];
      if (key && val instanceof Uint8Array) {
        store.set(key, val.buffer.slice(val.byteOffset, val.byteOffset + val.byteLength) as ArrayBuffer);
      }
      return [];
    }

    return [];
  }

  getConnections() {
    return mockState.connections.values();
  }

  broadcast(msg: string) {
    mockState.broadcasts.push({ name: this.name, msg: JSON.parse(msg) as Record<string, unknown> });
  }
}

export async function getAgentByName(_namespace: unknown, name: string) {
  let agent = mockState.agents.get(name) as { onRequest(r: Request): Promise<Response> } | undefined;
  if (!agent) {
    if (!mockState.factory) throw new Error("no agent factory registered");
    agent = mockState.factory(name) as { onRequest(r: Request): Promise<Response> };
    mockState.agents.set(name, agent);
  }
  return { fetch: (request: Request) => agent!.onRequest(request) };
}
