import { groupDisplayName } from "@/lib/group-name";
import { ArrowLeft, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useViewerEmail } from "@/lib/default-bot";
import { rememberRoomThread } from "@/lib/last-room-thread";
import { roomFeedShows } from "@/lib/room-feed";
import { cn } from "@/lib/cn";
import { useInboxPanel } from "@/state/inbox";
import { currentTaskBot, type Bot } from "@/state/store";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { t } from "@/lib/i18n";
import { ChatView } from "./ChatView";
import { closeSideTab, closeSideTabs, markSideTabUsed, rememberSideTab, resetSideChat, sideChatUnused, useSideChat } from "@/state/side-chat";
import { SidePanelTabs, useSideTabViews } from "./SidePanelTabs";
import { GroupView } from "./GroupView";
import { ThreadPanelHeading } from "./room-feed/ThreadPanelHeading";
import { useRoomFeedHere } from "./room-feed/use-room-feed";
import { useThreadTurnStart } from "./room-feed/thread-turn-start";
import { useRoomWorkStatuses } from "./room-feed/use-room-work";
import { FEED_MIN_WIDTH } from "./room-feed/feed-fit";
import { PANEL_MIN_WIDTH, readPanelWidth, useComputerPanelResize } from "./computer-panel-resize";
import { ThreadParentLink } from "./ThreadLineage";

const PANEL_WIDTH_KEY = "omb-thread-panel-width";
const PANEL_DEFAULT_WIDTH = 440;
const BESIDE_INBOX_DEFAULT_MAX = 400;
const EMPTY_BOTS: Bot[] = [];

/** Any thread beside the chat: a fork, and where the server has the room feed, the room thread a feed row or the Inbox
 * opened. `full`: that room thread takes the feed's place, because the two don't fit side by side; its back button
 * returns to the feed. */
export function ForkPanel({ full = false }: { full?: boolean }) {
  const dispatch = useStoreDispatch();
  const { panel, bot, group, feedRoomId, workBots, roomShown } = useStoreSelector((state) => {
    const forkPanel = state.forkPanel;
    if (!forkPanel) {
      return { panel: null, bot: undefined, group: undefined, feedRoomId: undefined, workBots: EMPTY_BOTS, roomShown: false };
    }
    const panelBot = forkPanel.kind === "bot" ? state.bots.find((candidate) => candidate.id === forkPanel.ownerId) : undefined;
    const panelGroup = forkPanel.kind === "group" ? state.groups.find((candidate) => candidate.id === forkPanel.ownerId) : undefined;
    return {
      panel: forkPanel,
      bot: panelBot,
      group: panelGroup,
      feedRoomId: panelGroup && roomFeedShows(state.config, panelGroup) ? panelGroup.id : undefined,
      workBots: panelGroup && !panelGroup.dm ? state.bots : EMPTY_BOTS,
      roomShown: Boolean(panelGroup && state.activeView === "chat" && state.selectedId === panelGroup.id),
    };
  }, sameFields);
  const asideRef = useRef<HTMLElement>(null);
  const focusedLoad = useRef<string | undefined>(undefined);
  const beside = useRoomFeedHere();
  const inboxOpen = useInboxPanel().open;
  // Beside the Inbox the thread starts narrower, so the chat keeps the 440 it has beside any other side panel, and a
  // width dragged there is kept apart from the one without the Inbox.
  const resize = useComputerPanelResize({
    key: inboxOpen ? `${PANEL_WIDTH_KEY}-beside-inbox` : PANEL_WIDTH_KEY,
    defaultWidth: inboxOpen ? Math.min(readPanelWidth(PANEL_WIDTH_KEY, PANEL_DEFAULT_WIDTH), BESIDE_INBOX_DEFAULT_MAX) : PANEL_DEFAULT_WIDTH,
    chatMin: panel?.kind === "group" ? FEED_MIN_WIDTH : undefined,
  });
  const width = resize.panelWidth;
  useLayoutEffect(() => {
    const aside = asideRef.current;
    if (!panel?.focusComposer || !aside) return;
    if (focusedLoad.current === panel.loadId && document.activeElement !== aside) return;
    focusedLoad.current = panel.loadId;
    (aside.querySelector<HTMLTextAreaElement>('[data-tour="composer"] textarea:not([disabled])') ?? aside).focus();
  }, [panel?.focusComposer, panel?.loadId, panel?.loading]);
  const viewer = useViewerEmail();
  const threadId = panel?.threadId;
  useEffect(() => {
    if (feedRoomId && threadId) rememberRoomThread(viewer, feedRoomId, threadId);
  }, [viewer, feedRoomId, threadId]);
  const { tabs } = useSideChat();
  // The tabs belong to this panel: however it closes, the next one opens with only its own thread, and a side chat nobody
  // wrote in goes with it.
  const latestDispatch = useRef(dispatch);
  latestDispatch.current = dispatch;
  useEffect(() => () => resetSideChat(latestDispatch.current), []);
  const shownTask = panel?.kind === "bot" ? bot?.tasks?.find((candidate) => candidate.threadId === panel.threadId) : undefined;
  const shownUsed = Boolean(panel && !panel.loading && shownTask?.sideOf && !sideChatUnused(shownTask, panel.messages));
  useEffect(() => { if (shownUsed && threadId) markSideTabUsed(threadId); }, [shownUsed, threadId]);
  // Escape closes a bot's panel beside the chat, as T3's does, unless a menu, a list or a dialog takes the key first.
  useEffect(() => {
    if (panel?.kind !== "bot" || !beside) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      closeSideTabs(latestDispatch.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel?.kind, beside]);
  const tabViews = useSideTabViews(tabs);
  const panelKind = panel?.kind, panelOwner = panel?.ownerId;
  // Every thread the panel shows is one of its tabs, however it was opened (a side chat, a fork, a child row).
  useEffect(() => {
    if (panelKind && panelOwner && threadId) rememberSideTab({ kind: panelKind, ownerId: panelOwner, threadId });
  }, [panelKind, panelOwner, threadId]);
  const turnStartedAt = useThreadTurnStart(group, group?.tasks?.find((candidate) => candidate.threadId === panel?.threadId));
  const work = useRoomWorkStatuses(group?.dm ? null : group?.id, workBots).get(panel?.threadId ?? "") ?? null;
  if (!panel) return null;
  const botTask = bot?.tasks?.find((candidate) => candidate.threadId === panel.threadId);
  const groupTask = group?.tasks?.find((candidate) => candidate.threadId === panel.threadId);
  const task = botTask ?? groupTask;
  const openedBot = bot && botTask ? { ...currentTaskBot(bot, panel.threadId), messages: panel.messages, activeLeafId: panel.activeLeafId, hasMore: false } : null;
  const openedGroup = group && groupTask ? { ...group, threadId: panel.threadId, messages: panel.messages, hasMore: false,
    working: groupTask.working ?? false, busyBotId: groupTask.busyBotId ?? null,
    turnStartedAt, pinnedCwd: groupTask.pinnedCwd, pinnedMessageId: groupTask.pinnedMessageId } : null;
  const fork = !beside || Boolean(task?.origin);
  const label = fork ? t("chat.forkPanel") : t("room.thread.panel");
  // The header's × closes the whole panel; a tab's own × closes only that tab.
  const closeAll = () => {
    if (feedRoomId) rememberRoomThread(viewer, feedRoomId, null);
    closeSideTabs(dispatch);
  };
  const close = () => {
    if (feedRoomId) rememberRoomThread(viewer, feedRoomId, null);
    // Closing shows the next tab, or closes the panel with the last one; a side chat nobody wrote in goes with it.
    closeSideTab({ kind: panel.kind, ownerId: panel.ownerId, threadId: panel.threadId },
      { shown: panel.threadId, unused: !panel.loading && sideChatUnused(botTask, panel.messages), dispatch });
  };
  const sideTitle = botTask?.sideOf && (!botTask.title || botTask.title === "New thread") ? t("sideChat.title") : undefined;
  const roomThread = beside && !fork && Boolean(group);
  const inPlace = full && roomThread;

  return (
    <aside ref={asideRef} tabIndex={panel.focusComposer ? -1 : undefined} aria-label={label} data-thread-panel={panel.threadId}
      data-feed-area={roomThread ? "" : undefined} data-thread-in-place={inPlace ? "" : undefined}
      style={beside && !inPlace ? { width, ["--side-panel-w" as string]: `${width}px` } : undefined}
      className={cn("relative flex h-full flex-col bg-app", inPlace ? "min-w-0 flex-1" : beside
        ? "shrink-0 border-s-[0.5px] border-edge md:animate-panel-beside-in motion-reduce:animate-none"
        : "w-[min(48vw,640px)] min-w-[360px] border-s border-hairline")}>
      {beside && !inPlace && <div
        ref={resize.separatorRef}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("room.thread.resize")}
        aria-valuemin={PANEL_MIN_WIDTH}
        aria-valuemax={resize.maxWidth}
        aria-valuenow={resize.separatorWidth ?? undefined}
        tabIndex={0}
        onKeyDown={resize.onSeparatorKeyDown}
        onPointerDown={resize.onResizeStart}
        onPointerMove={resize.onResizeMove}
        onPointerUp={resize.onResizeEnd}
        onPointerCancel={resize.onResizeEnd}
        className="absolute inset-y-0 start-0 z-30 w-1.5 cursor-col-resize hover:bg-accent/40 focus-visible:bg-accent/60"
      />}
      {tabViews.length > 1 && !inPlace && <SidePanelTabs tabs={tabViews} shown={panel.threadId}
        onShow={(tab) => dispatch({ type: "openForkPanel", kind: tab.kind, ownerId: tab.ownerId, threadId: tab.threadId })}
        onClose={(tab) => closeSideTab(tab, { shown: panel.threadId, unused: tab.threadId === panel.threadId ? !panel.loading && sideChatUnused(botTask, panel.messages) : false, dispatch })} />}
      {beside ? (
        <header className="flex shrink-0 items-center gap-2 py-2.5 ps-4 pe-3">
          {inPlace && group && <button type="button" aria-label={t("room.thread.backToFeed", { name: groupDisplayName(group) })} title={t("room.thread.backToFeed", { name: groupDisplayName(group) })}
            data-thread-back="" className="ui-icon-button shrink-0" onClick={close}><ArrowLeft size={16} aria-hidden="true" /></button>}
          {!fork && group && groupTask ? <ThreadPanelHeading group={group} task={groupTask} messages={panel.messages} working={Boolean(openedGroup?.working || openedGroup?.busyBotId)} work={work} onClose={closeAll}
            roomShown={!inPlace && roomShown} /> : <div className="min-w-0 flex-1">
            <h2 dir="auto" title={sideTitle ?? task?.title} className="truncate text-[15px] font-semibold leading-5 text-ink">{fork || botTask ? sideTitle ?? task?.title ?? label : label}</h2>
            <p dir="auto" className="truncate text-[12px] leading-4 text-ink-secondary">{group ? groupDisplayName(group) : bot && botTask ? <ThreadParentLink botId={bot.id} threadId={botTask.threadId} fallback={bot.name} /> : bot?.name}</p>
          </div>}
          {!inPlace && <button type="button" aria-label={fork ? t("chat.closeForkPanel") : t("room.thread.close")} title={fork ? t("chat.closeForkPanel") : t("room.thread.close")}
            className="ui-icon-button shrink-0" onClick={closeAll}><X size={16} aria-hidden="true" /></button>}
        </header>
      ) : (
        <div className="flex items-center justify-between border-b border-hairline px-4 py-2 text-sm font-medium text-ink">
          <span className="truncate">{sideTitle ?? task?.title ?? t("chat.forkPanel")}</span>
          <button type="button" aria-label={t("chat.closeForkPanel")} className="rounded p-1 text-ink-secondary hover:bg-raised hover:text-ink"
            onClick={closeAll}><X size={16} /></button>
        </div>
      )}
      <div className="min-h-0 flex-1">
        {panel.loading ? <p className="p-4 text-sm text-ink-secondary">{t("chat.loadingFork")}</p>
          : panel.loadFailed ? <div className="flex items-center gap-3 p-4 text-sm text-ink-secondary">
            <span>{t("chat.forkUnavailable")}</span>
            <button type="button" className="rounded px-2 py-1 text-ink hover:bg-raised"
              onClick={() => dispatch({ type: "openForkPanel", kind: panel.kind, ownerId: panel.ownerId, threadId: panel.threadId, focusComposer: panel.focusComposer })}>
              {t("chat.retry")}
            </button>
          </div>
          : openedBot ? <ChatView key={panel.threadId} bot={openedBot} inForkPanel />
            : openedGroup ? <GroupView key={panel.threadId} group={openedGroup} inForkPanel bare={beside} />
              : <p className="p-4 text-sm text-ink-secondary">{t("chat.forkUnavailable")}</p>}
      </div>
    </aside>
  );
}
