import { createIncrementalHighlight, highlightFence, warmHighlighter, type StreamedCode } from "./code-highlight";
import type { HighlightAnswer, HighlightAsk } from "./code-highlight-client";

const MAX_STREAMS = 16;
const streams = new Map<string, { lang: string; colour: Promise<(code: string) => StreamedCode> }>();

function streamFor(block: string, lang: string) {
  const held = streams.get(block);
  if (held && held.lang === lang) return held.colour;
  const colour = createIncrementalHighlight(lang);
  streams.delete(block);
  streams.set(block, { lang, colour });
  for (const oldest of streams.keys()) {
    if (streams.size <= MAX_STREAMS) break;
    streams.delete(oldest);
  }
  return colour;
}

async function answer(ask: Exclude<HighlightAsk, { kind: "end" }>): Promise<HighlightAnswer> {
  try {
    if (ask.kind === "fence") return { id: ask.id, html: await highlightFence(ask.code, ask.lang) };
    if (ask.kind === "stream") return { id: ask.id, streamed: (await streamFor(ask.block, ask.lang))(ask.code) };
    await warmHighlighter(ask.lang);
    return { id: ask.id };
  } catch (error) {
    if (ask.kind === "stream") streams.delete(ask.block);
    return { id: ask.id, error: error instanceof Error ? error.message : String(error) };
  }
}

self.onmessage = (event: MessageEvent<HighlightAsk>) => {
  const ask = event.data;
  if (ask.kind === "end") {
    streams.delete(ask.block);
    return;
  }
  void answer(ask).then((reply) => self.postMessage(reply));
};
