import type { StreamedCode } from "./code-highlight";

/** What the page asks the highlighting worker. `block` names one streaming fence for as long as it is written. */
export type HighlightAsk =
  | { id: number; kind: "fence"; code: string; lang: string }
  | { id: number; kind: "stream"; block: string; code: string; lang: string }
  | { id: number; kind: "warm"; lang?: string }
  | { kind: "end"; block: string };

export type HighlightAnswer = { id: number; html?: string; streamed?: StreamedCode; error?: string };

type Asked = Exclude<HighlightAsk, { kind: "end" }>;
type Question = { [K in Asked["kind"]]: Omit<Extract<Asked, { kind: K }>, "id"> }[Asked["kind"]];
interface Waiting { ask: Asked; settle: (answer: HighlightAnswer) => void }

let worker: Worker | null | undefined;
let nextId = 1;
const waiting = new Map<number, Waiting>();

const onMainThread = () => import("./code-highlight");

/** A worker that cannot start or dies hands every open ask to the main thread, and later asks go there too. */
function giveUp() {
  worker?.terminate();
  worker = null;
  const open = [...waiting.values()];
  waiting.clear();
  for (const { ask, settle } of open) void answerHere(ask).then(settle);
}

async function answerHere(ask: Asked): Promise<HighlightAnswer> {
  try {
    if (ask.kind === "fence") return { id: ask.id, html: await (await onMainThread()).highlightFence(ask.code, ask.lang) };
    // Colouring a block while it is written is only worth it off the main thread; on it the block stays plain.
    return { id: ask.id };
  } catch (error) {
    return { id: ask.id, error: error instanceof Error ? error.message : String(error) };
  }
}

function started(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker !== "function") return (worker = null);
  try {
    worker = new Worker(new URL("./code-highlight.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return (worker = null);
  }
  worker.onmessage = (event: MessageEvent<HighlightAnswer>) => {
    const open = waiting.get(event.data.id);
    if (!open) return;
    waiting.delete(event.data.id);
    open.settle(event.data);
  };
  worker.onerror = (event) => {
    event.preventDefault();
    giveUp();
  };
  worker.onmessageerror = giveUp;
  return worker;
}

function ask(question: Question): Promise<HighlightAnswer> {
  const full = { ...question, id: nextId++ } as Asked;
  const running = started();
  if (!running) return answerHere(full);
  return new Promise((settle) => {
    waiting.set(full.id, { ask: full, settle });
    running.postMessage(full);
  });
}

function settled(answer: HighlightAnswer): HighlightAnswer {
  if (answer.error !== undefined) throw new Error(answer.error);
  return answer;
}

/** A closed fence's highlighted HTML, made off the main thread where a worker runs. */
export async function highlightOffThread(code: string, lang: string): Promise<string> {
  const { html } = settled(await ask({ kind: "fence", code, lang }));
  if (html === undefined) throw new Error("no highlight");
  return html;
}

/** A streaming fence's lines so far, or null where only the main thread could colour it. */
export async function colourStreaming(block: string, code: string, lang: string): Promise<StreamedCode | null> {
  return settled(await ask({ kind: "stream", block, code, lang })).streamed ?? null;
}

export function endStreaming(block: string): void {
  if (worker) worker.postMessage({ kind: "end", block } satisfies HighlightAsk);
}

/** Starts the worker and loads the highlighter in it, so the first block coloured does not wait for either. */
export function warmHighlighting(lang?: string): Promise<void> {
  return ask({ kind: "warm", lang }).then(() => undefined, () => undefined);
}

export function resetHighlightWorkerForTest(): void {
  worker?.terminate();
  worker = undefined;
  waiting.clear();
}
