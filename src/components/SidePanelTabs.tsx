import { Bot as BotIcon, MessagesSquare, X } from "lucide-react";
import { useRef, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { SideTab } from "@/state/side-chat";
import { sameItems, useStoreSelector } from "@/state/store-select";

export interface SideTabView extends SideTab {
  title: string;
  side: boolean;
}

/** A tab's name: the thread's title; a side chat nobody titled yet is "Side chat". */
export function useSideTabViews(tabs: readonly SideTab[]): SideTabView[] {
  return useStoreSelector((state) => tabs.map((tab) => {
    const owner = tab.kind === "bot" ? state.bots.find((one) => one.id === tab.ownerId) : state.groups.find((one) => one.id === tab.ownerId);
    const task = (owner?.tasks as Array<{ threadId: string; title: string; sideOf?: string }> | undefined)?.find((one) => one.threadId === tab.threadId);
    const side = Boolean(task?.sideOf);
    const untitled = !task?.title || task.title === "New thread";
    return { ...tab, side, title: untitled && side ? t("sideChat.title") : task?.title || t("chat.forkPanel") };
  }), (a, b) => a.length === b.length && a.every((one, i) => sameItems([one.threadId, one.title, String(one.side)], [b[i]!.threadId, b[i]!.title, String(b[i]!.side)])));
}

/** One tab per thread open in the panel, as T3 shows them across the top: click to show, × to close. */
export function SidePanelTabs({ tabs, shown, onShow, onClose }: {
  tabs: readonly SideTabView[];
  shown: string;
  onShow: (tab: SideTabView) => void;
  onClose: (tab: SideTabView) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    const buttons = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("[role=tab]") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    const rtl = getComputedStyle(listRef.current!).direction === "rtl";
    const forward = (event.key === "ArrowRight") !== rtl;
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (at + (forward ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };
  return (
    <div ref={listRef} role="tablist" aria-label={t("sideChat.tabs")} onKeyDown={move} data-side-tabs=""
      className="flex shrink-0 items-center gap-1 overflow-x-auto px-2 pt-2 [scrollbar-width:none]">
      {tabs.map((tab) => {
        const active = tab.threadId === shown;
        const Icon = tab.side ? MessagesSquare : BotIcon;
        return (
          <div key={`${tab.kind}:${tab.threadId}`} data-side-tab={tab.threadId}
            className={cn("group/tab flex max-w-[180px] shrink-0 items-center rounded-lg transition-colors duration-150 motion-reduce:transition-none",
              active ? "bg-raised text-ink" : "text-ink-secondary hover:bg-raised/60 hover:text-ink")}>
            <button type="button" role="tab" aria-selected={active} tabIndex={active ? 0 : -1} title={tab.title} onClick={() => onShow(tab)}
              className="flex min-w-0 items-center gap-1.5 py-1 ps-2 text-[12px] leading-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
              <Icon size={12} aria-hidden="true" className="shrink-0" />
              <span dir="auto" className="truncate">{tab.title}</span>
            </button>
            <button type="button" aria-label={t("sideChat.closeTab", { title: tab.title })} title={t("sideChat.closeTab", { title: tab.title })} onClick={() => onClose(tab)}
              className={cn("ms-0.5 me-1 rounded p-0.5 text-ink-tertiary hover:text-ink", active ? "opacity-100" : "opacity-0 group-hover/tab:opacity-100 group-focus-within/tab:opacity-100 touch:opacity-100")}>
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
