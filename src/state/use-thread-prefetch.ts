import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore, type FocusEvent, type PointerEvent } from "react";
import { isPlaceId } from "../../shared/place-ids";
import { warmHighlighting } from "@/lib/code-highlight-client";
import { meteredConnection } from "@/lib/connection";
import { api } from "./api";
import { createThreadPrefetch, type PrefetchedPage } from "./thread-prefetch";
import { SWITCH_MESSAGE_COUNT, type AppState, type Bot } from "./store";

/** config.json `features.threadPrefetch`: read a conversation ahead on hover or focus, and load the code highlighter
 * while the page is idle after start. Off unless true. */
export const threadPrefetchOn = (config: AppState["config"]): boolean =>
  (config?.features as { threadPrefetch?: unknown } | undefined)?.threadPrefetch === true;

let pageState: AppState | null = null;

/** The bot link's wire address for another computer's bot listed here: `link-<place key>-<its id>`. */
const fromAnotherComputer = (botId: string): boolean => botId.startsWith("link-");

/** Only this server's own bots' conversations: a bot shown from another place or another computer, or moved away, is
 * never read ahead, so a hover never reaches past this server or opens a link. */
export function mayReadAhead(state: AppState | null, ownerId: string, threadId: string, metered = meteredConnection()): boolean {
  if (!state || state.hydrated !== true || state.provisional || !threadPrefetchOn(state.config) || metered || isPlaceId(ownerId) || fromAnotherComputer(ownerId)) return false;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
  const bot = state.bots.find((candidate) => candidate.id === ownerId);
  return Boolean(bot && !bot.movedTo && bot.threadId !== threadId && bot.tasks?.some((task) => task.threadId === threadId));
}

export const threadPrefetch = createThreadPrefetch({
  read: (threadId, signal) => api<PrefetchedPage>(`/api/threads/${encodeURIComponent(threadId)}/messages?limit=${SWITCH_MESSAGE_COUNT}`, { background: true, signal }),
  allowed: (ownerId, threadId) => mayReadAhead(pageState, ownerId, threadId),
  now: () => Date.now(),
  later: (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
});

/** Hover and focus on a conversation's row. Touch has no hover: a tap is already the open. */
export function readAheadIntent(ownerId: string, threadId: string) {
  return {
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType !== "touch") threadPrefetch.intend(ownerId, threadId);
    },
    onPointerLeave: () => threadPrefetch.leave(threadId),
    onFocus: (_event: FocusEvent) => threadPrefetch.intend(ownerId, threadId),
    onBlur: () => threadPrefetch.leave(threadId),
  };
}

/**
 * The chat to draw while a switch to another conversation is answered: the conversation itself from its page read
 * ahead, if there is one, so the switch paints at once; the live answer then lands on the same rows.
 */
export function usePrefetchedSwitch(bot: Bot | undefined): Bot | undefined {
  const target = bot?.switchingTo !== undefined && bot.switchingTo !== bot.threadId ? bot.switchingTo : null;
  const page = useSyncExternalStore(threadPrefetch.subscribe, () => (target ? threadPrefetch.peek(target) : undefined), () => undefined);
  useEffect(() => (target ? threadPrefetch.want(target) : undefined), [target]);
  return useMemo(() => (bot && target && page
    ? { ...bot, threadId: target, messages: page.messages, hasMore: Boolean(page.hasMore), activeLeafId: page.activeLeafId ?? null }
    : bot), [bot, target, page]);
}

export const WARM_AFTER_MS = 1_500;

/** Hands the prefetch the page's state, and once start-up is over and the page idle, loads the code highlighter in its
 * worker so the first code block a reply carries is coloured without waiting for it. */
export function useReadAhead(state: AppState): void {
  useLayoutEffect(() => {
    pageState = state;
  });
  const on = state.hydrated === true && threadPrefetchOn(state.config);
  useEffect(() => {
    if (!on) return;
    let cancelIdle = () => {};
    const timer = setTimeout(() => {
      const run = () => {
        const now = pageState;
        if (document.visibilityState !== "visible" || meteredConnection() || now?.bots.some((bot) => bot.busy)) return;
        void warmHighlighting();
      };
      if (typeof requestIdleCallback === "function") {
        const handle = requestIdleCallback(run, { timeout: 2_000 });
        cancelIdle = () => cancelIdleCallback(handle);
      } else run();
    }, WARM_AFTER_MS);
    return () => {
      clearTimeout(timer);
      cancelIdle();
    };
  }, [on]);
}
