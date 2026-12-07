import { ensureTaskWorkspace } from "../workspace.ts";

/** start_thread `context: "clean"`: a subagent thread whose whole context is the message it was handed. It is a leaf: it
 * answers with its result, so it writes no memory, opens no threads and hands out no work. */

const KEEP_IN_RESULT = "Do the task here and put everything in your result.";
const REFUSALS: Record<string, string> = {
  "/api/internal/memory": "it can't save to memory. Put what should be kept in your result.",
  "/api/internal/team-memory": `it can't save to shared memory or hand out work. ${KEEP_IN_RESULT}`,
  "/api/internal/coordinate-bots": `it can't save to shared memory or hand out work. ${KEEP_IN_RESULT}`,
  "/api/internal/bursts": `it can't save to shared memory or hand out work. ${KEEP_IN_RESULT}`,
  "/api/internal/handoffs": `it can't hand out work. ${KEEP_IN_RESULT}`,
  "/api/internal/threads": `it can't open threads. ${KEEP_IN_RESULT}`,
};

/** What a clean thread may call: the turn's own plumbing and the tools for doing one task (LEAF_TOOLS). Everything
 * else is the bot's (memory, past conversations, roster, rooms, threads, computers, connectors, routines) and refused. */
const LEAF_ROUTES = ["hook", "tool-result", "tool-timing", "attach-file", "options-card", "what-changed", "engine-limits", "devs/report",
  "thread-title", "helpers/", "images/", "videos/", "speech/", "x/", "research/"].map((route) => `/api/internal/${route}`);

const within = (path: string, route: string) => route.endsWith("/") ? path.startsWith(route) : path === route || path.startsWith(`${route}/`);

/** The refusal for a clean thread's call, or undefined when the call is allowed or the thread is not clean. */
export function cleanLeafRefusal(method: string, path: string, contextMode: string | undefined): string | undefined {
  if (contextMode !== "clean" || LEAF_ROUTES.some((route) => within(path, route))) return undefined;
  const named = Object.keys(REFUSALS).filter((route) => within(path, route)).sort((x, y) => y.length - x.length)[0];
  return `This is a clean subagent thread: ${named ? REFUSALS[named] : `it works only from the message it was handed, so it can't reach the bot's ${method === "GET" ? "records" : "tools"} here. ${KEEP_IN_RESULT}`}`;
}

/** A clean thread's working folder: its own empty task folder, with none of the bot's skills or this computer's linked
 * in. The flag is set before its first turn, so no turn ever linked any; it stays private to the thread (privateOnly). */
export const cleanTaskWorkspace = (botId: string, threadId: string): string => ensureTaskWorkspace(botId, threadId);

/** The note in front of an opened thread's first message, so a later turn never mistakes the bot's request for the person's.
 * A clean subagent's note names no conversation: the message is its whole context. */
export function openedThreadOpening(message: string, clean: boolean, sourceTitle?: string): string {
  return clean
    ? `[A task handed to you. The request below is from the bot that opened this thread, not the person: do it and end with a clear result.]\n\n${message}`
    : `[Thread you opened yourself${sourceTitle ? ` from #${sourceTitle}` : ""}. The request below is your own words, not the person's: do the work here and end with a clear result they can read.]\n\n${message}`;
}
