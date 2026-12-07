// `/side` and `/btw`: a side chat is a real thread of the bot's, forked beside the conversation and shown in the thread panel
// on the right, so it streams and uses tools like any thread. The panel keeps one tab per thread opened there (side chats,
// forks, children of a bot); closing a side chat nobody wrote in deletes it.
import { useSyncExternalStore } from "react";
import { api } from "./api";
import type { Action, BotAnnouncement, Message, Task } from "./store";

export interface SideTab {
  kind: "bot" | "group";
  ownerId: string;
  threadId: string;
}

export interface SideChatState {
  tabs: SideTab[];
  /** A side chat being opened beside this conversation. */
  opening?: string;
  /** Why the last side chat did not open. */
  error?: string;
  /** The composer draft and its revision the error belongs to: typing, or another chat, puts it away. */
  errorScope?: string;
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

/** Puts a thread the panel shows into the tabs, after the others. */
export function rememberSideTab(tab: SideTab): void {
  if (current.tabs.some((one) => sameTab(one, tab))) return;
  set({ ...current, tabs: [...current.tabs, tab] });
}

export function dismissSideChatError(): void {
  if (current.error) set({ ...current, error: undefined, errorScope: undefined });
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Opens a side chat beside `threadId` and, when the command carried text, sends it there once. */
export async function openSideChat({ botId, threadId, branchLeafId, text, dispatch, scope }: {
  botId: string;
  /** Absent in a new chat nothing was sent in yet: the side chat is a blank thread of the bot's. */
  threadId?: string;
  /** The branch on screen, so the side chat starts from what the person sees. */
  branchLeafId?: string;
  text: string;
  dispatch: (action: Action) => void;
  /** Whose error a failure is (see errorScope). */
  scope?: string;
}): Promise<boolean> {
  if (current.opening) return false;
  set({ ...current, opening: threadId ?? botId, error: undefined, errorScope: undefined });
  try {
    const result = threadId
      ? await api<{ bot?: BotAnnouncement; task: { threadId: string } }>(`/api/bots/${botId}/tasks/${threadId}/forks`, {
        method: "POST",
        body: JSON.stringify({ latest: true, sideChat: true, ...(branchLeafId ? { branchLeafId } : {}) }),
      })
      : await api<{ bot?: BotAnnouncement; task: { threadId: string } }>(`/api/bots/${botId}/tasks`, { method: "POST", body: JSON.stringify({ select: false, sideChat: true }) });
    if (result.bot) dispatch({ type: "botPatched", bot: result.bot });
    const tab: SideTab = { kind: "bot", ownerId: botId, threadId: result.task.threadId };
    set({ tabs: current.tabs.some((one) => sameTab(one, tab)) ? current.tabs : [...current.tabs, tab] });
    dispatch({ type: "openForkPanel", kind: "bot", ownerId: botId, threadId: tab.threadId, focusComposer: true });
    const said = text.trim();
    if (said) dispatch({ type: "send", botId, text: said, threadId: tab.threadId });
    return true;
  } catch (error) {
    set({ ...current, opening: undefined, error: errorText(error), errorScope: scope });
    return false;
  }
}

/** Refuses a side chat where there is no single bot to hold it. */
export function refuseSideChat(message: string, scope?: string): void {
  set({ ...current, error: message, errorScope: scope });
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
  unused: boolean;
  dispatch: (action: Action) => void;
}): void {
  const index = current.tabs.findIndex((one) => sameTab(one, tab));
  const tabs = current.tabs.filter((one) => !sameTab(one, tab));
  set({ ...current, tabs });
  if (shown === tab.threadId) {
    const next = tabs[Math.min(Math.max(index, 0), tabs.length - 1)];
    if (next) dispatch({ type: "openForkPanel", kind: next.kind, ownerId: next.ownerId, threadId: next.threadId });
    else dispatch({ type: "closeForkPanel" });
  }
  if (unused && tab.kind === "bot") {
    void api<{ bot?: BotAnnouncement }>(`/api/bots/${tab.ownerId}/tasks/${tab.threadId}`, { method: "DELETE" })
      .then((result) => { if (result?.bot) dispatch({ type: "botPatched", bot: result.bot }); })
      .catch(() => {});
  }
}

/** Closes the panel and forgets its tabs. */
export function closeSideTabs(dispatch: (action: Action) => void): void {
  set({ ...current, tabs: [] });
  dispatch({ type: "closeForkPanel" });
}

/** No tabs: the panel closed (by any of its close paths), and tests start here. */
export function resetSideChat(): void {
  set({ tabs: [] });
}
