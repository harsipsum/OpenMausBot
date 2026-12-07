// @vitest-environment happy-dom
import { createContext, createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ state: {} as Record<string, unknown>, dispatch: vi.fn() }));
const openThread = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/state/store", () => ({ useStore: () => store, StoreContext: createContext(null) }));
vi.mock("@/state/thread-navigation", () => ({ openThread }));
vi.mock("@/lib/thread-preferences", () => ({ useShowThreads: () => false }));
vi.mock("@/state/api", () => ({ api }));

import { ThreadParentDivider, ThreadParentLink, threadParent } from "./ThreadLineage";
import { SidePanelTabs, useSideTabViews } from "./SidePanelTabs";
import { closeSideTab, currentSideChat, openSideChat, rememberSideTab, resetSideChat, sideChatUnused } from "@/state/side-chat";

const bots = [
  { id: "mochi", name: "Mochi", threadId: "main", tasks: [
    { threadId: "main", title: "Main", createdAt: 1 },
    { threadId: "plan", title: "Release plan", createdAt: 1 },
    { threadId: "side", title: "New thread", createdAt: 1, sideOf: "plan" },
    { threadId: "alone", title: "New thread", createdAt: 1, sideOf: "alone" },
    { threadId: "orphan", title: "New thread", createdAt: 1, sideOf: "deleted" },
    { threadId: "job", title: "QA: login", createdAt: 1, openedBy: { botId: "mochi", name: "Mochi", at: 1, threadId: "plan", kind: "work" } },
    { threadId: "clean", title: "Summarise", createdAt: 1, contextMode: "clean", openedBy: { botId: "mochi", name: "Mochi", at: 1, threadId: "plan" } },
    { threadId: "old", title: "Old job", createdAt: 1, openedBy: { botId: "mochi", name: "Mochi", at: 1 } },
    { threadId: "far", title: "Count orders", createdAt: 1, machine: { id: "ks", name: "ks-game", online: true }, openedBy: { botId: "mochi", name: "Mochi", at: 1, threadId: "plan" } },
  ] },
  { id: "kai", name: "Kai", threadId: "kai-main", tasks: [
    { threadId: "kai-main", title: "Main", createdAt: 1 },
    { threadId: "asked", title: "Book a table", createdAt: 1, openedBy: { botId: "mochi", name: "Mochi", at: 1, threadId: "plan" } },
  ] },
] as never[];
const task = (botId: string, threadId: string) => (bots as Array<{ id: string; tasks: Array<{ threadId: string }> }>).find((bot) => bot.id === botId)!.tasks.find((one) => one.threadId === threadId) as never;

describe("Subagent of", () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    store.state = { bots, groups: [] };
    store.dispatch.mockClear();
    openThread.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
  });

  it("names the parent of each kind of child, and nothing for a thread nobody opened", () => {
    expect(threadParent(bots, "mochi", task("mochi", "side"))).toMatchObject({ kind: "side", threadId: "plan", title: "Release plan" });
    expect(threadParent(bots, "mochi", task("mochi", "job"))).toMatchObject({ kind: "subagent", botId: "mochi", threadId: "plan", title: "Release plan" });
    expect(threadParent(bots, "mochi", task("mochi", "clean"))).toMatchObject({ kind: "clean" });
    expect(threadParent(bots, "kai", task("kai", "asked"))).toMatchObject({ kind: "handoff", botId: "mochi", title: "Release plan" });
    expect(threadParent(bots, "mochi", task("mochi", "plan"))).toBeNull();
    // Opened in a chat nothing was said in, or beside one since deleted: no link to a chat that is not there.
    expect(threadParent(bots, "mochi", task("mochi", "alone"))).toBeNull();
    expect(threadParent(bots, "mochi", task("mochi", "orphan"))).toBeNull();
    // Saved before openers were recorded: no guess, so never a link to the bot's current conversation (maybe itself).
    expect(threadParent(bots, "mochi", task("mochi", "old"))).toBeNull();
  });

  it("says where a far child runs and leaves the machine out for one running here", () => {
    flushSync(() => root.render(createElement(ThreadParentDivider, { botId: "mochi", threadId: "far" })));
    expect(container.textContent).toBe("Subagent of·Release plan on ks-game");
    flushSync(() => root.render(createElement(ThreadParentDivider, { botId: "mochi", threadId: "job" })));
    expect(container.textContent).toBe("Subagent of·Release plan");
    expect(container.textContent).not.toContain("undefined");
    flushSync(() => root.render(createElement(ThreadParentDivider, { botId: "mochi", threadId: "side" })));
    expect(container.textContent).toBe("Side chat of·Release plan");
    flushSync(() => root.render(createElement(ThreadParentDivider, { botId: "mochi", threadId: "plan" })));
    expect(container.textContent).toBe("");
  });

  it("keeps a compact link to the parent in the header, and the fallback where there is none", () => {
    flushSync(() => root.render(createElement(ThreadParentLink, { botId: "mochi", threadId: "job", fallback: "Mochi" })));
    const head = container.querySelector<HTMLButtonElement>("[data-thread-parent-head]")!;
    expect(head.textContent).toBe("Release plan");
    expect(head.getAttribute("aria-label")).toBe("Subagent of Release plan");
    flushSync(() => head.click());
    expect(openThread).toHaveBeenCalledWith(store.dispatch, { botId: "mochi", threadId: "plan" }, expect.anything(), false);
    flushSync(() => root.render(createElement(ThreadParentLink, { botId: "mochi", threadId: "plan", fallback: "Mochi" })));
    expect(container.textContent).toBe("Mochi");
  });

  it("is the link back to the parent", () => {
    flushSync(() => root.render(createElement(ThreadParentDivider, { botId: "kai", threadId: "asked" })));
    expect(container.textContent).toContain("Hand-off from");
    const link = container.querySelector<HTMLButtonElement>("[data-thread-parent-link]")!;
    expect(link.title).toBe("Open Release plan");
    flushSync(() => link.click());
    expect(openThread).toHaveBeenCalledWith(store.dispatch, { botId: "mochi", threadId: "plan" }, expect.anything(), false);
  });
});

describe("side panel tabs", () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    store.state = { bots, groups: [] };
    store.dispatch.mockClear();
    api.mockClear();
    resetSideChat();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
  });

  function Tabs({ shown, onShow, onClose }: { shown: string; onShow: () => void; onClose: () => void }) {
    return createElement(SidePanelTabs, { tabs: useSideTabViews(currentSideChat().tabs), shown, onShow, onClose });
  }

  it("names each tab after its thread, a fresh side chat as Side chat, and moves with the arrow keys", () => {
    for (const threadId of ["side", "job", "far"]) rememberSideTab({ kind: "bot", ownerId: "mochi", threadId });
    rememberSideTab({ kind: "bot", ownerId: "mochi", threadId: "job" });
    const onShow = vi.fn();
    flushSync(() => root.render(createElement(Tabs, { shown: "job", onShow, onClose: vi.fn() })));
    const tabs = [...container.querySelectorAll<HTMLButtonElement>("[role=tab]")];
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Side chat", "QA: login", "Count orders"]);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
    tabs[1]!.focus();
    flushSync(() => tabs[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(document.activeElement).toBe(tabs[2]);
    flushSync(() => tabs[0]!.click());
    expect(onShow).toHaveBeenCalledWith(expect.objectContaining({ threadId: "side", side: true }));
  });

  it("closing the shown tab shows its neighbour, the last one closes the panel, and an unused side chat is deleted", () => {
    for (const threadId of ["side", "job"]) rememberSideTab({ kind: "bot", ownerId: "mochi", threadId });
    closeSideTab({ kind: "bot", ownerId: "mochi", threadId: "side" }, { shown: "side", unused: true, dispatch: store.dispatch });
    expect(store.dispatch).toHaveBeenLastCalledWith({ type: "openForkPanel", kind: "bot", ownerId: "mochi", threadId: "job" });
    expect(api).toHaveBeenCalledWith("/api/bots/mochi/tasks/side", { method: "DELETE" });
    closeSideTab({ kind: "bot", ownerId: "mochi", threadId: "job" }, { shown: "job", unused: false, dispatch: store.dispatch });
    expect(store.dispatch).toHaveBeenLastCalledWith({ type: "closeForkPanel" });
    expect(api).toHaveBeenCalledTimes(1);
    expect(currentSideChat().tabs).toEqual([]);
  });

  it("opens a blank thread as the side chat in a new chat nothing was sent in, and forks a real one", async () => {
    api.mockResolvedValueOnce({ task: { threadId: "blank" } } as never);
    expect(await openSideChat({ botId: "mochi", text: "", dispatch: store.dispatch })).toBe(true);
    expect(api).toHaveBeenLastCalledWith("/api/bots/mochi/tasks", { method: "POST", body: JSON.stringify({ select: false, sideChat: true }) });
    expect(store.dispatch).toHaveBeenLastCalledWith({ type: "openForkPanel", kind: "bot", ownerId: "mochi", threadId: "blank", focusComposer: true });
    api.mockResolvedValueOnce({ task: { threadId: "forked" } } as never);
    expect(await openSideChat({ botId: "mochi", threadId: "plan", text: "what changed?", dispatch: store.dispatch })).toBe(true);
    expect(api).toHaveBeenLastCalledWith("/api/bots/mochi/tasks/plan/forks", { method: "POST", body: JSON.stringify({ latest: true, sideChat: true }) });
    expect(store.dispatch).toHaveBeenLastCalledWith({ type: "send", botId: "mochi", text: "what changed?", threadId: "forked" });
    expect(currentSideChat().tabs.map((tab) => tab.threadId)).toEqual(["blank", "forked"]);
  });

  it("calls a side chat unused only while nobody wrote in it", () => {
    const history = [{ id: "a", role: "user" as const }, { id: "b", role: "bot" as const }];
    const side = { sideOf: "plan", origin: { threadId: "plan", messageId: "b" } };
    expect(sideChatUnused(side, history)).toBe(true);
    expect(sideChatUnused(side, [...history, { id: "c", role: "user" }])).toBe(false);
    expect(sideChatUnused({ sideOf: "plan" }, [])).toBe(true);
    expect(sideChatUnused({ sideOf: "plan" }, [{ id: "c", role: "user" }])).toBe(false);
    expect(sideChatUnused({ origin: side.origin }, history)).toBe(false);
  });
});
