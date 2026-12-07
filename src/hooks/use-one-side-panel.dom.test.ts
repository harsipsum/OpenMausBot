// @vitest-environment happy-dom
// One panel beside the chat at a time: for every pair of a side chat thread, the notifications list, a file, a
// published app and a page in the page pane, opening the second closes the first.
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { closeAppPreview, useAppPreview } from "@/lib/app-preview";
import { closeFilePreview, openFilePreview, useFilePreview } from "@/lib/file-preview";
import { closeSidePanels, showAppBesideChat } from "@/lib/page-open";
import { claimSide, onSideClaimed, type SidePanel } from "@/lib/side-panels";
import type { Action } from "@/state/store";
import { useOneSidePanel } from "./use-one-side-panel";

type Store = { threadId: string | null; notificationsOpen: boolean; notificationsPinned: boolean };
let store: Store;
let pageOpen = false;
let root: Root;
let shown: Record<SidePanel, boolean>;

function dispatch(action: Action): void {
  if (action.type === "closeForkPanel") store = { ...store, threadId: null };
  if (action.type === "toggleNotifications") store = { ...store, notificationsOpen: action.open ?? !store.notificationsOpen };
  // A store dispatch re-renders on its own; the next act() flushes it.
  if (root) root.render(h(Shell, { state: store }));
}

function Shell({ state }: { state: Store }) {
  useOneSidePanel(state, dispatch);
  const file = useFilePreview(), app = useAppPreview();
  shown = { thread: state.threadId !== null, notifications: state.notificationsOpen, file: file !== null, app: app !== null, page: pageOpen };
  return null;
}

const render = () => act(async () => root.render(h(Shell, { state: store })));

const OPEN: Record<SidePanel, () => Promise<void>> = {
  thread: async () => { store = { ...store, threadId: "side-1" }; await render(); },
  notifications: async () => { store = { ...store, notificationsOpen: true }; await render(); },
  file: async () => { await act(async () => { closeSidePanels(dispatch as never, "file"); openFilePreview({ kind: "text", path: "/a.txt", name: "a.txt", message: { threadId: "t", messageId: "m" }, opener: null }); }); await render(); },
  app: async () => { await act(async () => showAppBesideChat(dispatch as never, { url: "https://example.test", title: "Site" })); await render(); },
  page: async () => { await act(async () => { pageOpen = true; claimSide("page"); }); await render(); },
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  store = { threadId: null, notificationsOpen: false, notificationsPinned: false };
  pageOpen = false;
  root = createRoot(document.createElement("div"));
  await render();
});
afterEach(async () => { await act(async () => root.unmount()); closeFilePreview(); closeAppPreview(); vi.unstubAllGlobals(); });

onSideClaimed("page", () => { pageOpen = false; });

const PANELS = Object.keys(OPEN) as SidePanel[];
for (const first of PANELS) for (const second of PANELS.filter((one) => one !== first)) {
  it(`closes the ${first} when the ${second} opens`, async () => {
    await OPEN[first]();
    expect(shown[first]).toBe(true);
    await OPEN[second]();
    await render();
    expect(Object.entries(shown).filter(([, open]) => open).map(([panel]) => panel)).toEqual([second]);
  });
}

it("leaves a pinned notifications list open beside a thread", async () => {
  store = { ...store, notificationsOpen: true, notificationsPinned: true };
  await render();
  await OPEN.thread();
  expect(shown.notifications && shown.thread).toBe(true);
});
