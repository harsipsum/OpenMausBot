/** start_thread `context: "clean"`: a subagent thread whose whole context is the message it was handed. It is a leaf: it
 * answers with its result, so it writes no memory, opens no threads and hands out no work. */

const REFUSALS: Record<string, string> = {
  "/api/internal/memory": "it can't save to memory. Put what should be kept in your result.",
  "/api/internal/memory/log": "it can't save to memory. Put what should be kept in your result.",
  "/api/internal/team-memory": "it can't save to shared memory or hand out work. Do the task here and put everything in your result.",
  "/api/internal/coordinate-bots": "it can't save to shared memory or hand out work. Do the task here and put everything in your result.",
  "/api/internal/bursts": "it can't save to shared memory or hand out work. Do the task here and put everything in your result.",
  "/api/internal/threads": "it can't open threads. Do the task here and put everything in your result.",
};

/** The refusal for a clean thread's call, or undefined when the call is allowed or the thread is not clean. */
export function cleanLeafRefusal(method: string, path: string, contextMode: string | undefined): string | undefined {
  if (contextMode !== "clean" || method !== "POST") return undefined;
  const reason = REFUSALS[path];
  return reason ? `This is a clean subagent thread: ${reason}` : undefined;
}

/** The note in front of an opened thread's first message, so a later turn never mistakes the bot's request for the person's.
 * A clean subagent's note names no conversation: the message is its whole context. */
export function openedThreadOpening(message: string, clean: boolean, sourceTitle?: string): string {
  return clean
    ? `[A task handed to you. The request below is from the bot that opened this thread, not the person: do it and end with a clear result.]\n\n${message}`
    : `[Thread you opened yourself${sourceTitle ? ` from #${sourceTitle}` : ""}. The request below is your own words, not the person's: do the work here and end with a clear result they can read.]\n\n${message}`;
}
