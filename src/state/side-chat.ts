// The thread panel on the right keeps one tab per thread opened there (forks, children of a bot, and side chats once
// `/side` opens them); closing a side chat nobody wrote in deletes it.
import { useSyncExternalStore } from "react";
import { api } from "./api";
import type { Action, BotAnnouncement, Message, Task } from "./store";

export interface SideTab {
  kind: "bot" | "group";
  ownerId: string;
  threadId: string;
  /** Opened here by /side or /btw: closed unused, it is deleted. */
  sideChat?: true;
  /** Someone wrote in it since it opened. */
  used?: true;
}

export interface SideChatState {
  tabs: SideTab[];
}

let current: SideChatState = { tabs: [] };
const listeners = new Set<() => void>();
const set = (next: SideChatState) => {
  current = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const get = () => current;

export const useSideChat = (): SideChatState => useSyncExternalStore(subscribe, get, get);
export const currentSideChat = get;

const sameTab = (a: SideTab, b: SideTab) => a.kind === b.kind && a.ownerId === b.ownerId && a.threadId === b.threadId;

/** Someone wrote in this side chat: closing it keeps it. */
export function markSideTabUsed(threadId: string): void {
  if (!current.tabs.some((tab) => tab.threadId === threadId && tab.sideChat && !tab.used)) return;
  set({ ...current, tabs: current.tabs.map((tab) => tab.threadId === threadId ? { ...tab, used: true } : tab) });
}

const deleteSideChat = (tab: SideTab, dispatch: (action: Action) => void) => {
  if (tab.kind !== "bot") return;
  void api<{ bot?: BotAnnouncement }>(`/api/bots/${tab.ownerId}/tasks/${tab.threadId}`, { method: "DELETE" })
    .then((result) => { if (result?.bot) dispatch({ type: "botPatched", bot: result.bot }); })
    .catch(() => {});
};
const unusedSideChat = (tab: SideTab | undefined) => Boolean(tab?.sideChat && !tab.used);

/** Puts a thread the panel shows into the tabs, after the others. */
export function rememberSideTab(tab: SideTab): void {
  if (current.tabs.some((one) => sameTab(one, tab))) return;
  set({ ...current, tabs: [...current.tabs, tab] });
}

/** True when nobody wrote in this side chat: no message after the history it was opened with. */
export function sideChatUnused(task: Pick<Task, "sideOf" | "origin"> | undefined, messages: readonly Pick<Message, "id" | "role">[]): boolean {
  if (!task?.sideOf) return false;
  const from = task.origin ? messages.findIndex((message) => message.id === task.origin!.messageId) : -1;
  if (task.origin && from < 0) return false;
  return !messages.slice(from + 1).some((message) => message.role === "user");
}

/** Closes one tab: the panel moves to its neighbour, or closes with the last one; an unused side chat is deleted. */
export function closeSideTab(tab: SideTab, { shown, unused, dispatch }: {
  /** The thread the panel shows now. */
  shown?: string;
  /** What the shown thread's messages say; a tab in the background goes by whether anyone wrote in it since it opened. */
  unused?: boolean;
  dispatch: (action: Action) => void;
}): void {
  const index = current.tabs.findIndex((one) => sameTab(one, tab));
  const drop = unused ?? unusedSideChat(current.tabs[index]);
  const tabs = current.tabs.filter((one) => !sameTab(one, tab));
  set({ ...current, tabs });
  if (shown === tab.threadId) {
    const next = tabs[Math.min(Math.max(index, 0), tabs.length - 1)];
    if (next) dispatch({ type: "openForkPanel", kind: next.kind, ownerId: next.ownerId, threadId: next.threadId });
    else dispatch({ type: "closeForkPanel" });
  }
  if (drop) deleteSideChat(tab, dispatch);
}

/** No tabs: the panel closed, by any of its close paths (its ×, Escape, another panel taking the side, a window too
 * narrow for it); every side chat nobody wrote in goes with it. Without `dispatch` (tests), nothing is deleted. */
export function resetSideChat(dispatch?: (action: Action) => void): void {
  if (dispatch) for (const tab of current.tabs) if (unusedSideChat(tab)) deleteSideChat(tab, dispatch);
  set({ tabs: [] });
}

/** Closes the panel with all its tabs. */
export function closeSideTabs(dispatch: (action: Action) => void): void {
  resetSideChat(dispatch);
  dispatch({ type: "closeForkPanel" });
}
