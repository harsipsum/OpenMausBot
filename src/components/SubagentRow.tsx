import { ChevronDown, ChevronRight } from "lucide-react";
import { createContext, use, useEffect, useState } from "react";
import type { HandoffState } from "../../shared/handoff-status";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { useShowThreads } from "@/lib/thread-preferences";
import { SIDEBAR_INLINE, useMediaQuery } from "@/lib/use-media-query";
import { rememberSideTab } from "@/state/side-chat";
import type { Bot, InstanceInfo, Message, Task } from "@/state/store";
import { useStoreRef } from "@/state/store-ref";
import { useStoreSelector } from "@/state/store-select";
import { openThread } from "@/state/thread-navigation";
import { BotAvatar } from "./Avatar";
import { botModel, botModelDescription, botModelMark } from "./BotModelBadge";
import { OpenExchangeContext, type HandoffExchange } from "./HandoffExchange";
import { InstanceProviderMark } from "./ProviderIcons";
import { handoffExchange } from "./ThreadChip";

/** The rows the chat draws now: a turn's children are grouped among these, not the whole saved transcript. */
export const DrawnRowsContext = createContext<readonly Message[] | null>(null);

/** Where a child stands, as its row says it. "offline": its machine is not reachable now, so its state is unknown. */
export type ChildState = HandoffState | "offline";

export interface ChildView {
  messageId: string;
  botId: string;
  threadId: string;
  title: string;
  state: ChildState;
  startedAt: number;
  /** Absent while it runs. */
  endedAt?: number;
  machine?: string;
}

/** A row that opened a thread: a self-opened job, a clean subagent, a hand-off sent. Rows that only name a thread (an
 * answered question, a steer, a notice) are not children. */
export const isChildRow = (message: Pick<Message, "threadRef" | "tool" | "sentDirectly" | "spawn">) =>
  Boolean(message.spawn && message.threadRef && message.tool && !message.sentDirectly);

/** The children one turn opened, in order: the row stands where the first one was. Messages without a turn stand alone. */
export function spawnBatch(transcript: readonly Message[], message: Message): Message[] {
  if (!message.turnId) return [message];
  const seen = new Set<string>();
  return transcript.filter((one) => {
    if (one.turnId !== message.turnId || !isChildRow(one)) return false;
    const key = `${one.threadRef!.botId}:${one.threadRef!.threadId}`;
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

/** Children seen working: one that stops after it is done, not still starting. */
const seenWorking = new Set<string>();
/** Past this, a child with no word of a turn is an old one whose turn ended before this chat loaded, not one still starting. */
const STARTS_WITHIN_MS = 60_000;

export function childState(message: Pick<Message, "handoff" | "tool"> & Partial<Pick<Message, "at" | "threadRef">>, task: Pick<Task, "busy" | "handoff" | "machine" | "turnStartedAt" | "usage"> | undefined, now = Date.now()): ChildState {
  if (task?.machine && task.machine.online === false) return "offline";
  const line = message.handoff ?? task?.handoff;
  if (line) return line.state;
  if (message.tool?.ok === false) return "failed";
  const key = message.threadRef ? `${message.threadRef.botId}:${message.threadRef.threadId}` : "";
  if (task?.busy) { if (key) seenWorking.add(key); return "working"; }
  // Opened but its first turn not begun: starting, never a "Done" before it ran.
  const ran = Boolean(task?.turnStartedAt || task?.usage?.turns || seenWorking.has(key) || now - (message.at ?? 0) > STARTS_WITHIN_MS);
  return ran ? "done" : "claimed";
}

const ENDED: ReadonlySet<ChildState> = new Set(["done", "failed"]);

/** When each child was first seen ended: a later change to its thread (a title, a read) never moves its time. */
const endedSeen = new Map<string, number>();

export function childView(message: Message, task: Pick<Task, "busy" | "handoff" | "machine" | "updatedAt" | "turnStartedAt" | "usage"> | undefined): ChildView {
  const ref = message.threadRef!;
  const state = childState(message, task);
  const line = message.handoff ?? task?.handoff;
  const key = `${message.id}:${ref.threadId}`;
  if (!ENDED.has(state)) endedSeen.delete(key);
  else if (!endedSeen.has(key)) endedSeen.set(key, line?.at ?? task?.updatedAt ?? message.at);
  const endedAt = ENDED.has(state) ? line?.at ?? endedSeen.get(key) : undefined;
  const machine = ref.machine?.name ?? task?.machine?.name;
  return { messageId: message.id, botId: ref.botId, threadId: ref.threadId, title: ref.title, state, startedAt: message.at,
    ...(endedAt !== undefined ? { endedAt: Math.max(endedAt, message.at) } : {}), ...(machine ? { machine } : {}) };
}

/** "7m 44s", "12s", "1h 3m". */
export function elapsedText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
}

/** The collapsed row's line: what needs a person first, then what runs, then what ended. */
export function batchSummary(children: readonly Pick<ChildView, "state">[]): string {
  const count = (states: ChildState[]) => children.filter((child) => states.includes(child.state)).length;
  const parts: string[] = [];
  const waiting = count(["waiting"]), failed = count(["failed"]), offline = count(["offline"]), working = count(["working", "claimed"]);
  if (waiting) parts.push(t("subagent.summary.needsYou", { count: waiting }));
  if (failed) parts.push(t("subagent.summary.failed", { count: failed }));
  if (offline) parts.push(t("subagent.summary.offline", { count: offline }));
  if (working) parts.push(t("subagent.summary.working", { count: working }));
  if (!parts.length) parts.push(t("subagent.summary.done"));
  return parts.join(" · ");
}

const STATE_TEXT: Record<ChildState, LocaleKey> = {
  claimed: "subagent.state.starting", working: "subagent.state.running", waiting: "subagent.state.needsYou",
  done: "subagent.state.done", failed: "subagent.state.failed", offline: "subagent.state.offline",
};
const STATE_TONE: Record<ChildState, string> = {
  claimed: "text-ink-tertiary", working: "text-accent", waiting: "text-warning", done: "text-ink-tertiary", failed: "text-danger", offline: "text-ink-tertiary",
};

const running = (child: Pick<ChildView, "state">) => !ENDED.has(child.state) && child.state !== "offline";

/** Re-renders every second while something runs; the clock is the browser's, the start is stored. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

const childTime = (child: Pick<ChildView, "startedAt" | "endedAt">, now: number) => (child.endedAt ?? now) - child.startedAt;

interface ChildLook {
  bot?: Bot;
  model: ReturnType<typeof botModel>;
}

function ChildIcon({ look, size }: { look: ChildLook; size: number }) {
  if (look.model) {
    return (
      <span className="relative inline-flex shrink-0 items-center justify-center rounded-full bg-panel ring-2 ring-app" style={{ width: size, height: size }}>
        <InstanceProviderMark instance={botModelMark(look.model)} size={size - 8} />
      </span>
    );
  }
  return look.bot ? <span className="inline-flex shrink-0 rounded-full ring-2 ring-app"><BotAvatar bot={look.bot} size={size} state="happy" animated={false} /></span> : null;
}

function useChildren(messages: readonly Message[]): { children: ChildView[]; looks: ChildLook[] } {
  return useStoreSelector((state) => {
    const children: ChildView[] = [], looks: ChildLook[] = [];
    for (const message of messages) {
      const ref = message.threadRef!;
      const bot = state.bots.find((one) => one.id === ref.botId);
      const task = bot?.tasks?.find((one) => one.threadId === ref.threadId);
      children.push(childView(message, task));
      const selection = task?.modelSelection ?? bot?.modelSelection;
      looks.push({ bot, model: selection ? botModel({ modelSelection: selection }, state.instances as InstanceInfo[]) : null });
    }
    return { children, looks };
  }, (a, b) => JSON.stringify(a.children) === JSON.stringify(b.children) && a.looks.length === b.looks.length
    && a.looks.every((look, i) => look.bot === b.looks[i]!.bot && look.model?.label === b.looks[i]!.model?.label && look.model?.instance === b.looks[i]!.model?.instance));
}

/** One child: the body opens its thread in full (a teammate's hand-off: its exchange in place), the arrow opens it beside
 * this chat (T3's side panel). Where nothing fits beside the chat, there is no arrow. */
function ChildRow({ child, look, now, exchange }: { child: ChildView; look: ChildLook; now: number; exchange: HandoffExchange | null }) {
  const store = useStoreRef();
  const showThreads = useShowThreads();
  const openExchange = use(OpenExchangeContext), beside = useMediaQuery(SIDEBAR_INLINE, false);
  const status = t(STATE_TEXT[child.state]);
  const time = elapsedText(childTime(child, now));
  const tip = [child.title, look.model ? botModelDescription(look.model) : look.bot?.name, child.machine ? t("subagent.onMachine", { machine: child.machine }) : "", status, time].filter(Boolean).join(" · ");
  const openFull = () => openThread(store.dispatch, { botId: child.botId, threadId: child.threadId }, store.state(), showThreads);
  const openSide = () => {
    rememberSideTab({ kind: "bot", ownerId: child.botId, threadId: child.threadId });
    store.dispatch({ type: "openForkPanel", kind: "bot", ownerId: child.botId, threadId: child.threadId });
  };
  return (
    <div data-subagent-child={child.threadId} data-state={child.state} title={tip}
      className="group/child flex min-w-0 items-center gap-1 rounded-lg transition-colors duration-150 hover:bg-raised motion-reduce:transition-none">
      <button type="button" data-subagent-open={exchange ? "exchange" : "full"} onClick={exchange && openExchange ? () => openExchange(exchange) : openFull}
        aria-label={exchange ? t("chat.handoffExchange.open", { name: exchange.helper.name }) : t("subagent.openFull", { title: child.title })}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1.5 ps-2 text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
        <span className="relative shrink-0">
          <ChildIcon look={look} size={24} />
          {running(child) && <span aria-hidden="true" className="absolute -end-0.5 -top-0.5 size-2 rounded-full bg-accent ring-2 ring-app motion-safe:animate-pulse" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span dir="auto" className="truncate text-[13px] font-medium leading-[18px] text-ink">{child.title}</span>
            {child.machine && <span data-subagent-machine="" className="shrink-0 text-[12px] leading-4 text-ink-tertiary">{t("subagent.onMachine", { machine: child.machine })}</span>}
          </span>
          <span className={cn("block text-[12px] leading-4", STATE_TONE[child.state])}>{status}</span>
        </span>
        <span data-subagent-time="" className="shrink-0 text-[12px] tabular-nums text-ink-tertiary">{time}</span>
      </button>
      {beside && <button type="button" data-subagent-open="side" onClick={openSide} aria-label={t("subagent.openSide", { title: child.title })} title={t("subagent.openSide", { title: child.title })}
        className="ui-icon-button shrink-0 text-ink-tertiary group-hover/child:text-ink">
        <ChevronRight size={15} aria-hidden="true" className="rtl:rotate-180" />
      </button>}
    </div>
  );
}

/** The threads one turn opened, as T3 shows its subagents: one compact row with their icons, what needs a person, what
 * runs and a timer; expanded, a row per child. A single child shows as its own row. */
export function SubagentRow({ messages }: { messages: readonly Message[] }) {
  const { children, looks } = useChildren(messages);
  const exchanges = use(OpenExchangeContext) ? messages.map((message, i) => handoffExchange(message, looks[i]?.bot)) : [];
  const [open, setOpen] = useState(false);
  const ticking = children.some(running);
  const now = useNow(ticking);
  if (!children.length) return null;
  if (children.length === 1) {
    return <div data-subagent-row="" className="w-full max-w-[560px]"><ChildRow child={children[0]!} look={looks[0]!} now={now} exchange={exchanges[0] ?? null} /></div>;
  }
  const label = t("subagent.count", { count: children.length });
  const summary = batchSummary(children);
  const started = Math.min(...children.map((child) => child.startedAt));
  const ended = ticking ? undefined : Math.max(...children.map((child) => child.endedAt ?? child.startedAt));
  const active = ticking || children.some((child) => child.state === "waiting");
  return (
    <div data-subagent-row="" data-open={open ? "" : undefined} className="w-full max-w-[560px]">
      <button type="button" aria-expanded={open} aria-label={`${label}, ${summary}`} onClick={() => setOpen((was) => !was)}
        className={cn("flex w-full min-w-0 items-center gap-2.5 rounded-lg py-1.5 ps-2 pe-2 text-start transition-colors duration-150 hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent motion-reduce:transition-none",
          active || open ? "text-ink" : "text-ink-secondary")}>
        <span aria-hidden="true" className="flex shrink-0 items-center -space-x-1.5">
          {looks.slice(0, 3).map((look, i) => <ChildIcon key={children[i]!.threadId} look={look} size={24} />)}
          {children.length > 3 && <span className="relative inline-flex size-6 items-center justify-center rounded-full bg-raised text-[10px] font-medium text-ink-secondary ring-2 ring-app">+{children.length - 3}</span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold leading-[18px]">{label}</span>
          <span data-subagent-summary="" className={cn("block truncate text-[12px] leading-4", children.some((child) => child.state === "failed") ? "text-danger" : children.some((child) => child.state === "waiting") ? "text-warning" : ticking ? "text-accent" : "text-ink-tertiary")}>{summary}</span>
        </span>
        <span data-subagent-time="" className="shrink-0 text-[12px] tabular-nums text-ink-tertiary">{elapsedText((ended ?? now) - started)}</span>
        <ChevronDown size={15} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {open && (
        <div data-subagent-children="" className="mt-1 rounded-xl border border-hairline/60 bg-panel/40 p-1 motion-safe:animate-[fade-in_150ms_ease-out]">
          {children.map((child, i) => <ChildRow key={child.threadId} child={child} look={looks[i]!} now={now} exchange={exchanges[i] ?? null} />)}
        </div>
      )}
    </div>
  );
}
