import { Bot as BotIcon, MessagesSquare, Sparkles } from "lucide-react";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { useShowThreads } from "@/lib/thread-preferences";
import type { Bot, Task } from "@/state/store";
import { useStoreRef } from "@/state/store-ref";
import { sameFields, useStoreSelector } from "@/state/store-select";
import { openThread } from "@/state/thread-navigation";

export interface ThreadParent {
  kind: "side" | "subagent" | "clean" | "handoff";
  botId: string;
  threadId: string;
  /** The parent conversation's title, or its bot's name when the thread is the bot's main chat. */
  title: string;
  /** Where this thread runs, when that is another machine. */
  machine?: string;
}

const titleOf = (bot: Pick<Bot, "name" | "threadId" | "tasks"> | undefined, threadId: string | undefined) => {
  if (!bot) return undefined;
  const task = bot.tasks?.find((one) => one.threadId === (threadId ?? bot.threadId));
  return task?.title && task.title !== "New thread" ? task.title : bot.name;
};

/** Whose this thread is: the chat a side chat was opened beside, or the conversation whose bot opened it. */
export function threadParent(bots: readonly Pick<Bot, "id" | "name" | "threadId" | "tasks">[], botId: string,
  task: Pick<Task, "threadId" | "sideOf" | "openedBy" | "contextMode" | "machine"> | undefined): ThreadParent | null {
  if (!task) return null;
  const owner = bots.find((one) => one.id === botId);
  const machine = task.machine?.name;
  if (task.sideOf) {
    // Opened in a chat nothing was said in (beside itself), or beside a chat since deleted: no chat to go back to.
    if (task.sideOf === task.threadId || !owner?.tasks?.some((one) => one.threadId === task.sideOf)) return null;
    return { kind: "side", botId, threadId: task.sideOf, title: titleOf(owner, task.sideOf) ?? "", ...(machine ? { machine } : {}) };
  }
  const opener = task.openedBy;
  if (!opener) return null;
  const parentBot = bots.find((one) => one.id === opener.botId);
  // A thread saved before openers were recorded names no conversation: say nothing rather than guess one, since the
  // bot's current conversation may be this very thread. A teammate's hand-off still names the teammate.
  const threadId = opener.threadId ?? (opener.botId !== botId ? parentBot?.threadId : undefined);
  if (!threadId || threadId === task.threadId) return null;
  const kind = opener.botId !== botId ? "handoff" : task.contextMode === "clean" ? "clean" : "subagent";
  return { kind, botId: opener.botId, threadId, title: titleOf(parentBot, opener.threadId) ?? opener.name, ...(machine ? { machine } : {}) };
}

const LABEL: Record<ThreadParent["kind"], LocaleKey> = {
  side: "lineage.sideChatOf", subagent: "lineage.subagentOf", clean: "lineage.cleanSubagentOf", handoff: "lineage.handoffFrom",
};

/** The top of a child thread: "Subagent of <parent> on <machine>", a link back to the parent (T3's divider). */
export function ThreadParentDivider({ botId, threadId }: { botId: string; threadId: string }) {
  const store = useStoreRef();
  const showThreads = useShowThreads();
  const parent = useStoreSelector((state) => {
    const task = state.bots.find((one) => one.id === botId)?.tasks?.find((one) => one.threadId === threadId);
    const found = threadParent(state.bots, botId, task);
    return found ?? { kind: null };
  }, sameFields);
  if (!parent.kind) return null;
  const found = parent as ThreadParent;
  const detail = found.machine ? t("lineage.onMachine", { title: found.title, machine: found.machine }) : found.title;
  const Icon = found.kind === "side" ? MessagesSquare : found.kind === "clean" ? Sparkles : BotIcon;
  return (
    <div data-thread-parent={found.kind} className="mx-auto flex w-full max-w-[760px] items-center gap-3 px-4 pb-1 pt-2 text-[12px] leading-4">
      <span aria-hidden="true" className="h-px flex-1 bg-hairline" />
      <button type="button" data-thread-parent-link={found.threadId}
        title={t("lineage.openParent", { title: found.title })}
        onClick={() => openThread(store.dispatch, { botId: found.botId, threadId: found.threadId }, store.state(), showThreads)}
        className="flex min-w-0 max-w-[80%] items-center gap-1.5 rounded-md px-1.5 py-0.5 text-ink-tertiary transition-colors duration-150 hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent motion-reduce:transition-none">
        <Icon size={12} aria-hidden="true" className="shrink-0" />
        <span className="shrink-0 font-medium text-ink-secondary">{t(LABEL[found.kind])}</span>
        <span aria-hidden="true">·</span>
        <span dir="auto" className="truncate">{detail}</span>
      </button>
      <span aria-hidden="true" className="h-px flex-1 bg-hairline" />
    </div>
  );
}
