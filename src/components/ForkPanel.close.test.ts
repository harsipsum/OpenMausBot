// @vitest-environment happy-dom
// The side panel closes as a whole from its header's × and from Escape, and however it closes, a side chat nobody wrote in
// is deleted with it, including one waiting in a background tab.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ state: {} as Record<string, unknown>, dispatch: vi.fn() }));
const api = vi.hoisted(() => vi.fn(async (_path: string, _init?: { method?: string }) => ({})));
vi.mock("@/state/store", () => ({ useStore: () => store, currentTaskBot: (bot: object) => bot }));
vi.mock("@/state/api", () => ({ api }));
vi.mock("@/lib/default-bot", () => ({ useViewerEmail: () => null }));
vi.mock("./room-feed/use-room-feed", () => ({ useRoomFeedHere: () => true }));
vi.mock("./ChatView", () => ({ ChatView: () => createElement("div", { "data-tour": "composer" }, createElement("textarea")) }));
vi.mock("./GroupView", () => ({ GroupView: () => null }));

import { ForkPanel } from "./ForkPanel";
import { closeSideTab, currentSideChat, rememberSideTab, resetSideChat } from "@/state/side-chat";

let root: Root;
let container: HTMLDivElement;
const bot = { id: "mochi", name: "Mochi", threadId: "main", tasks: [
  { threadId: "main", title: "Main" }, { threadId: "side-a", title: "New thread", sideOf: "main" },
  { threadId: "side-b", title: "New thread", sideOf: "main" }, { threadId: "job", title: "QA" },
] };
const show = (threadId: string, messages: unknown[] = []) => {
  store.state = { forkPanel: { kind: "bot", ownerId: "mochi", threadId, messages, loadId: "l", loading: false }, bots: [bot], groups: [], config: {} };
  flushSync(() => root.render(createElement(ForkPanel)));
};
const deleted = () => api.mock.calls.filter(([, init]) => init?.method === "DELETE").map(([path]) => path);

beforeEach(() => {
  resetSideChat();
  api.mockClear();
  store.dispatch.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { container.remove(); });

it("closes the whole panel from the header's ×, deleting every side chat nobody wrote in, and keeping the rest", () => {
  rememberSideTab({ kind: "bot", ownerId: "mochi", threadId: "side-a", sideChat: true });
  rememberSideTab({ kind: "bot", ownerId: "mochi", threadId: "side-b", sideChat: true, used: true });
  rememberSideTab({ kind: "bot", ownerId: "mochi", threadId: "job" });
  show("job");
  flushSync(() => container.querySelector<HTMLButtonElement>("header button[aria-label]:last-of-type")!.click());
  expect(store.dispatch).toHaveBeenLastCalledWith({ type: "closeForkPanel" });
  expect(currentSideChat().tabs).toEqual([]);
  expect(deleted()).toEqual(["/api/bots/mochi/tasks/side-a"]);
  flushSync(() => root.unmount());
});

it("closes on Escape, and keeps a side chat someone wrote in", () => {
  rememberSideTab({ kind: "bot", ownerId: "mochi", threadId: "side-a", sideChat: true });
  show("side-a", [{ id: "u", role: "user", kind: "text", text: "Hi", at: 1 }]);
  flushSync(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  expect(store.dispatch).toHaveBeenLastCalledWith({ type: "closeForkPanel" });
  expect(deleted()).toEqual([]);
  flushSync(() => root.unmount());
});

it("deletes an unused side chat in a background tab when its own × closes it", () => {
  rememberSideTab({ kind: "bot", ownerId: "mochi", threadId: "side-a", sideChat: true });
  rememberSideTab({ kind: "bot", ownerId: "mochi", threadId: "job" });
  closeSideTab({ kind: "bot", ownerId: "mochi", threadId: "side-a" }, { shown: "job", dispatch: store.dispatch });
  expect(deleted()).toEqual(["/api/bots/mochi/tasks/side-a"]);
});

it("deletes unused side chats when the panel goes away by any other path", () => {
  rememberSideTab({ kind: "bot", ownerId: "mochi", threadId: "side-a", sideChat: true });
  show("side-a");
  flushSync(() => root.unmount());
  expect(deleted()).toEqual(["/api/bots/mochi/tasks/side-a"]);
});
