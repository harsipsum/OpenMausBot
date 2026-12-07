// @vitest-environment happy-dom
import { createContext, createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";

const store = vi.hoisted(() => ({ state: {} as Record<string, unknown>, dispatch: vi.fn() }));
const openThread = vi.hoisted(() => vi.fn());
vi.mock("@/state/store", () => ({ useStore: () => store, StoreContext: createContext(null) }));
vi.mock("@/state/thread-navigation", () => ({ openThread }));
vi.mock("@/lib/thread-preferences", () => ({ useShowThreads: () => true }));

import { batchSummary, childState, childView, elapsedText, spawnBatch, SubagentRow } from "./SubagentRow";
import { OpenExchangeContext } from "./HandoffExchange";
import { currentSideChat, resetSideChat } from "@/state/side-chat";

const ENGINE = "claude-main";
const NOW = 1_800_000_000_000;
const child = (id: string, turnId: string | undefined, extra: Partial<Message> = {}): Message => ({
  id, role: "bot", kind: "activity", at: NOW - 7 * 60_000 - 44_000, turnId,
  tool: { name: "start_thread", ok: true } as Message["tool"],
  threadRef: { botId: "mochi", threadId: `t-${id}`, title: `Job ${id}` }, spawn: true, ...extra,
});

describe("subagent rows", () => {
  let root: Root;
  let container: HTMLDivElement;
  const render = (messages: Message[]) => flushSync(() => root.render(createElement(SubagentRow, { messages })));

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
    store.dispatch.mockClear();
    openThread.mockClear();
    resetSideChat();
    store.state = {
      instances: [{ instanceId: ENGINE, driverKind: "claude", name: "Claude", models: { default: "opus", options: [{ id: "opus", label: "Opus 5.5" }] } }],
      bots: [{ id: "mochi", name: "Mochi", color: "blue", threadId: "main", modelSelection: { instanceId: ENGINE, model: "opus" }, messages: [],
        tasks: [
          { threadId: "main", title: "Main", createdAt: 1 },
          { threadId: "t-a", title: "Job a", createdAt: 1, busy: true },
          { threadId: "t-b", title: "Job b", createdAt: 1, busy: true, machine: { id: "ks", name: "ks-game", online: true } },
          { threadId: "t-c", title: "Job c", createdAt: 1, busy: false, updatedAt: NOW - 60_000 },
        ] }],
      groups: [],
    };
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("groups the threads one turn opened, whatever stands between them", () => {
    const a = child("a", "turn-1"), between: Message = { id: "x", role: "bot", kind: "text", at: NOW, text: "Opening two", turnId: "turn-1" };
    const b = child("b", "turn-1"), other = child("c", "turn-2");
    expect(spawnBatch([a, between, b, other], a).map((one) => one.id)).toEqual(["a", "b"]);
    expect(spawnBatch([a, between, b, other], other).map((one) => one.id)).toEqual(["c"]);
    expect(spawnBatch([a, b], child("z", undefined)).map((one) => one.id)).toEqual(["z"]);
  });

  it("shows two working children as one row with their icons, a summary and a timer, and ticks", () => {
    render([child("a", "turn-1"), child("b", "turn-1")]);
    const toggle = container.querySelector<HTMLButtonElement>("[aria-expanded]")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("2 subagents");
    expect(container.querySelector("[data-subagent-summary]")!.textContent).toBe("2 working");
    expect(container.querySelector("[data-subagent-time]")!.textContent).toBe("7m 44s");
    expect(container.querySelectorAll("[data-subagent-child]")).toHaveLength(0);
    flushSync(() => vi.advanceTimersByTime(3_000));
    expect(container.querySelector("[data-subagent-time]")!.textContent).toBe("7m 47s");
  });

  it("expands to one row per child with machine, status and time", () => {
    render([child("a", "turn-1"), child("b", "turn-1")]);
    flushSync(() => container.querySelector<HTMLButtonElement>("[aria-expanded]")!.click());
    const rows = [...container.querySelectorAll<HTMLElement>("[data-subagent-child]")];
    expect(rows.map((row) => row.dataset.subagentChild)).toEqual(["t-a", "t-b"]);
    expect(rows[0]!.querySelector("[data-subagent-machine]")).toBeNull();
    expect(rows[1]!.querySelector("[data-subagent-machine]")!.textContent).toBe("on ks-game");
    expect(rows[1]!.textContent).toContain("Running");
    expect(rows[1]!.getAttribute("title")).toContain("Opus 5.5");
  });

  it("opens a child beside the chat from its arrow and in full from its body", () => {
    render([child("a", "turn-1")]);
    flushSync(() => container.querySelector<HTMLButtonElement>('[data-subagent-open="side"]')!.click());
    expect(store.dispatch).toHaveBeenCalledWith({ type: "openForkPanel", kind: "bot", ownerId: "mochi", threadId: "t-a" });
    expect(currentSideChat().tabs).toEqual([{ kind: "bot", ownerId: "mochi", threadId: "t-a" }]);
    expect(openThread).not.toHaveBeenCalled();
    flushSync(() => container.querySelector<HTMLButtonElement>('[data-subagent-open="full"]')!.click());
    expect(openThread).toHaveBeenCalledWith(store.dispatch, { botId: "mochi", threadId: "t-a" }, expect.anything(), true);
  });

  it("is two real buttons per child, so Tab reaches both and Enter opens each", () => {
    render([child("a", "turn-1")]);
    const [full, side] = [...container.querySelectorAll<HTMLButtonElement>("[data-subagent-open]")];
    expect([full!.tagName, side!.tagName]).toEqual(["BUTTON", "BUTTON"]);
    expect(full!.getAttribute("aria-label")).toBe("Open Job a");
    expect(side!.getAttribute("aria-label")).toBe("Open Job a beside this chat");
  });

  it("puts what needs a person first and stops the clock when every child ended", () => {
    expect(batchSummary([{ state: "working" }, { state: "waiting" }, { state: "failed" }])).toBe("1 waiting on you · 1 failed · 1 working");
    expect(batchSummary([{ state: "done" }, { state: "done" }])).toBe("All done");
    expect(childState({ handoff: { id: "h", state: "waiting", at: 1 } }, { busy: true })).toBe("waiting");
    expect(childState({}, { busy: true, machine: { id: "ks", name: "ks-game", online: false } })).toBe("offline");
    render([child("c", "turn-2"), child("d", "turn-2", { threadRef: { botId: "mochi", threadId: "t-c", title: "Again" }, tool: { name: "start_thread", ok: false } as Message["tool"] })]);
    const before = container.querySelector("[data-subagent-time]")!.textContent;
    flushSync(() => vi.advanceTimersByTime(5_000));
    expect(container.querySelector("[data-subagent-time]")!.textContent).toBe(before);
  });

  it("moves only colour, opacity and rotation, each with a reduced-motion opt-out", () => {
    render([child("a", "turn-1"), child("b", "turn-1")]);
    flushSync(() => container.querySelector<HTMLButtonElement>("[aria-expanded]")!.click());
    const moving = [...container.querySelectorAll<HTMLElement>("[class*='transition'], [class*='animate']")];
    expect(moving.length).toBeGreaterThan(0);
    for (const element of moving) expect(element.className).toMatch(/motion-reduce:transition-none|motion-safe:animate/);
  });

  it("says Starting until a child's first turn, keeps its time once it ends, and shows a failure in red", () => {
    const fresh = child("n", "turn-9", { at: NOW });
    expect(childState(fresh, { busy: false })).toBe("claimed");
    expect(childState(fresh, { busy: true })).toBe("working");
    expect(childState(fresh, { busy: false })).toBe("done");
    const ended = child("z", "turn-9");
    const first = childView(ended, { busy: false, updatedAt: NOW - 1_000 }).endedAt;
    expect(childView(ended, { busy: false, updatedAt: NOW }).endedAt).toBe(first);
    render([child("c", "turn-3"), child("d", "turn-3", { threadRef: { botId: "mochi", threadId: "t-c", title: "Again" }, tool: { name: "start_thread", ok: false } as Message["tool"] })]);
    expect(container.querySelector("[data-subagent-summary]")!.className).toContain("text-danger");
  });

  it("has no arrow where nothing fits beside the chat, so a phone never gets a side tab", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((media) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }) as never);
    render([child("a", "turn-1")]);
    expect(container.querySelector("[data-subagent-open='side']")).toBeNull();
    expect(container.querySelector("[data-subagent-open='full']")).not.toBeNull();
    expect(currentSideChat().tabs).toEqual([]);
    vi.restoreAllMocks();
  });

  it("opens a teammate's hand-off as its exchange in place, from inside the row", () => {
    const open = vi.fn();
    const handed = child("h", "turn-4", { from: { botId: "kai", name: "Kai", color: "green" }, threadRef: { botId: "mochi", threadId: "t-c", title: "Book a table" } });
    flushSync(() => root.render(createElement(OpenExchangeContext, { value: open }, createElement(SubagentRow, { messages: [child("a", "turn-4"), handed] }))));
    flushSync(() => container.querySelector<HTMLButtonElement>("[aria-expanded]")!.click());
    flushSync(() => container.querySelector<HTMLButtonElement>("[data-subagent-child='t-c'] [data-subagent-open='exchange']")!.click());
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ threadId: "t-c", asker: expect.objectContaining({ botId: "kai" }), helper: expect.objectContaining({ botId: "mochi" }) }));
    expect(openThread).not.toHaveBeenCalled();
  });

  it("reads elapsed time the way T3 does", () => {
    expect(elapsedText(12_000)).toBe("12s");
    expect(elapsedText(464_000)).toBe("7m 44s");
    expect(elapsedText(3_780_000)).toBe("1h 3m");
  });
});
