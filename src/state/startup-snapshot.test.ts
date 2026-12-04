import { describe, expect, it } from "vitest";
import {
  personOf, readStartupSnapshot, runStartupSnapshot, startupSnapshotOf, writeStartupSnapshot,
  STARTUP_SNAPSHOT_KEY, STARTUP_SNAPSHOT_VERSION, STARTUP_SNAPSHOT_WRITE_MS, type StartupWho,
} from "./startup-snapshot";
import { initialState, reducer, type AppState, type Bot, type Message } from "./store";

class MemoryStorage {
  items = new Map<string, string>();
  getItem(key: string) { return this.items.get(key) ?? null; }
  setItem(key: string, value: string) { this.items.set(key, value); }
  removeItem(key: string) { this.items.delete(key); }
}

const ME: StartupWho = { origin: "http://127.0.0.1:29375", environmentId: "env-a", person: "owner" };
const message = (id: string, text: string, extra: Partial<Message> = {}): Message => ({ id, role: "bot", kind: "text", text, at: 1, ...extra } as Message);

function bot(id: string, extra: Partial<Bot> = {}): Bot {
  return {
    id, threadId: `${id}-t1`, name: `Bot ${id}`, title: "", description: "helps", soul: "secret instructions", notifications: true,
    color: "blue", unread: true, busy: true, modelSelection: { instanceId: "claude", model: "sonnet", effort: "high" },
    cwd: "C:/Users/someone/private", alwaysAllow: ["rm -rf"], connectorTools: { gmail: "write" } as never, mcpServers: ["vault"],
    tasks: [{ threadId: `${id}-t1`, title: "First", createdAt: 1, unread: true, cwd: "C:/private", alwaysAllow: ["x"] }],
    messages: [], ...extra,
  } as Bot;
}

function hydrated(bots: Bot[], selectedId: string, extra: Partial<AppState> = {}): AppState {
  return { ...initialState, bots, selectedId, sections: ["Work"], hydrated: true, config: { features: { startupSnapshot: true } } as never, ...extra };
}

describe("the startup snapshot", () => {
  it("keeps the roster's looks and the open conversation's last text lines, and nothing a bot is set up with", () => {
    const open = bot("a", { messages: [
      message("m1", "here is the key sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghij"),
      message("m2", "", { kind: "secret" } as Partial<Message>),
      message("m3", "a file", { attachments: [{ name: "x.pdf" }] } as Partial<Message>),
      message("m4", "plain reply"),
    ] });
    const snapshot = startupSnapshotOf(hydrated([open, bot("b", { messages: [message("x", "not open")] })], "a"), ME, 5)!;
    const text = JSON.stringify(snapshot);
    for (const secret of ["secret instructions", "private", "rm -rf", "gmail", "vault", "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ", "helps"]) expect(text).not.toContain(secret);
    expect(snapshot.bots[0]!.messages.map((line) => line.id)).toEqual(["m1", "m4"]);
    expect(snapshot.bots[1]!.messages).toEqual([]);
    expect(snapshot.bots.every((kept) => kept.unread === false && kept.busy === false && kept.hasMore === false)).toBe(true);
    expect(snapshot.bots[0]!.tasks).toEqual([{ threadId: "a-t1", title: "First", createdAt: 1 }]);
    expect(snapshot).toMatchObject({ version: STARTUP_SNAPSHOT_VERSION, who: ME, savedAt: 5, selectedId: "a", sections: ["Work"] });
  });

  it("is never read for another person or another server, and is deleted then", () => {
    const storage = new MemoryStorage();
    writeStartupSnapshot(storage, startupSnapshotOf(hydrated([bot("a")], "a"), ME)!);
    expect(readStartupSnapshot(storage, { ...ME, person: "email:someone@else.test" })).toBeNull();
    expect(storage.getItem(STARTUP_SNAPSHOT_KEY)).toBeNull();
    writeStartupSnapshot(storage, startupSnapshotOf(hydrated([bot("a")], "a"), ME)!);
    expect(readStartupSnapshot(storage, { ...ME, environmentId: "env-b" })).toBeNull();
    writeStartupSnapshot(storage, startupSnapshotOf(hydrated([bot("a")], "a"), ME)!);
    expect(readStartupSnapshot(storage, { ...ME, origin: "https://team.example" })).toBeNull();
    writeStartupSnapshot(storage, startupSnapshotOf(hydrated([bot("a")], "a"), ME)!);
    expect(readStartupSnapshot(storage, ME)?.bots.map((kept) => kept.id)).toEqual(["a"]);
  });

  it("discards a snapshot of another version or one that does not parse", () => {
    const storage = new MemoryStorage();
    const snapshot = startupSnapshotOf(hydrated([bot("a")], "a"), ME)!;
    storage.setItem(STARTUP_SNAPSHOT_KEY, JSON.stringify({ ...snapshot, version: STARTUP_SNAPSHOT_VERSION + 1 }));
    expect(readStartupSnapshot(storage, ME)).toBeNull();
    expect(storage.getItem(STARTUP_SNAPSHOT_KEY)).toBeNull();
    storage.setItem(STARTUP_SNAPSHOT_KEY, "{not json");
    expect(readStartupSnapshot(storage, ME)).toBeNull();
    expect(storage.getItem(STARTUP_SNAPSHOT_KEY)).toBeNull();
    storage.setItem(STARTUP_SNAPSHOT_KEY, JSON.stringify({ ...snapshot, bots: [{ id: "a" }] }));
    expect(readStartupSnapshot(storage, ME)).toBeNull();
  });

  it("names a person only for a signed-in session or this computer's owner", () => {
    expect(personOf({ kind: "loopback" })).toBe("owner");
    expect(personOf({ kind: "loopback", trust: "service" })).toBeNull();
    expect(personOf({ kind: "session", id: "s1", email: "Ana@Team.test" })).toBe("email:ana@team.test");
    expect(personOf({ kind: "session", id: "s1" })).toBe("session:s1");
    expect(personOf({ kind: "unauthenticated" })).toBeNull();
    expect(personOf(null)).toBeNull();
  });
});

describe("painting and replacing it", () => {
  it("is drawn read-only, then replaced whole by the live snapshot, so a conversation gone since is never sent to", () => {
    const kept = startupSnapshotOf(hydrated([bot("gone"), bot("a")], "gone"), ME)!;
    const painted = reducer(initialState, { type: "startupSnapshot", snapshot: kept });
    expect(painted).toMatchObject({ provisional: true, selectedId: "gone" });
    expect(painted.hydrated).toBeUndefined();
    expect(painted.bots.map((shown) => shown.id)).toEqual(["gone", "a"]);
    const live = reducer(painted, { type: "hydrate", bots: [bot("a", { tasks: [] })], groups: [], computerControl: {} });
    expect(live.provisional).toBeUndefined();
    expect(live.hydrated).toBe(true);
    expect(live.bots.map((shown) => shown.id)).toEqual(["a"]);
    expect(live.selectedId).not.toBe("gone");
    expect(live.bots[0]!.soul).toBe("secret instructions");
  });

  it("never paints over a live snapshot that landed first", () => {
    const kept = startupSnapshotOf(hydrated([bot("old")], "old"), ME)!;
    const live = reducer(initialState, { type: "hydrate", bots: [bot("a")], groups: [], computerControl: {} });
    expect(reducer(live, { type: "startupSnapshot", snapshot: kept })).toBe(live);
  });
});

function host(state: { current: AppState }, storage: MemoryStorage, options: { keeps?: boolean; who?: StartupWho | null } = {}) {
  const listeners = new Set<() => void>();
  const timers: Array<() => void> = [];
  const leave: Array<() => void> = [];
  const painted: unknown[] = [];
  const stop = runStartupSnapshot({
    storage,
    who: async () => (options.who === undefined ? ME : options.who),
    keeps: () => options.keeps ?? true,
    getState: () => state.current,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    paint: (snapshot) => painted.push(snapshot),
    later: (run, ms) => { expect(ms).toBe(STARTUP_SNAPSHOT_WRITE_MS); timers.push(run); return () => {}; },
    onLeave: (run) => { leave.push(run); return () => {}; },
  });
  return { stop, painted, change: (next: AppState) => { state.current = next; for (const listener of listeners) listener(); }, flush: () => timers.splice(0).forEach((run) => run()), leave: () => leave.forEach((run) => run()) };
}

describe("keeping it current", () => {
  it("paints the kept snapshot at start and writes the live state after a quiet spell and as the page is left", async () => {
    const storage = new MemoryStorage();
    writeStartupSnapshot(storage, startupSnapshotOf(hydrated([bot("a")], "a"), ME)!);
    const state = { current: initialState };
    const run = host(state, storage);
    await Promise.resolve(); await Promise.resolve();
    expect(run.painted).toHaveLength(1);
    run.change(hydrated([bot("b")], "b"));
    run.flush();
    expect(readStartupSnapshot(storage, ME)?.bots.map((kept) => kept.id)).toEqual(["b"]);
    state.current = hydrated([bot("c")], "c");
    run.leave();
    expect(readStartupSnapshot(storage, ME)?.bots.map((kept) => kept.id)).toEqual(["c"]);
    run.stop();
  });

  it("keeps nothing while the switch is off or Off the grid is on, and deletes what was kept", async () => {
    const storage = new MemoryStorage();
    writeStartupSnapshot(storage, startupSnapshotOf(hydrated([bot("a")], "a"), ME)!);
    const state = { current: hydrated([bot("b")], "b") };
    const run = host(state, storage, { keeps: false });
    await Promise.resolve(); await Promise.resolve();
    expect(run.painted).toHaveLength(0);
    run.change(hydrated([bot("c")], "c"));
    run.flush();
    expect(storage.getItem(STARTUP_SNAPSHOT_KEY)).toBeNull();
    run.stop();
  });

  it("does nothing for a page that names no person", async () => {
    const storage = new MemoryStorage();
    writeStartupSnapshot(storage, startupSnapshotOf(hydrated([bot("a")], "a"), ME)!);
    const run = host({ current: initialState }, storage, { who: null });
    await Promise.resolve(); await Promise.resolve();
    expect(run.painted).toHaveLength(0);
    run.leave();
    expect(readStartupSnapshot(storage, ME)?.bots.map((kept) => kept.id)).toEqual(["a"]);
    run.stop();
  });
});
