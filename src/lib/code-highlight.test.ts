import { afterEach, describe, expect, it, vi } from "vitest";
import { createIncrementalHighlight, highlightFence } from "./code-highlight";
import { colourStreaming, highlightOffThread, resetHighlightWorkerForTest, warmHighlighting } from "./code-highlight-client";

const lineBodies = (html: string) => [...html.matchAll(/<span class="line">([\s\S]*?)<\/span>(?=\n<span class="line">|<\/code>)/g)].map((match) => match[1]);

const SOURCE = [
  "/* a comment that",
  "   spans lines */",
  "const greeting = `hello ${name}",
  "and more`;",
  "    indented(\"text\", 42);",
  "",
  "export function done() { return true; }",
].join("\n");

describe("line-preserving highlighting while a fence streams", () => {
  it("colours every line as the whole block's colouring does, carrying state across lines", async () => {
    const colour = await createIncrementalHighlight("ts");
    let streamed = colour("");
    for (let at = 1; at <= SOURCE.length; at += 7) streamed = colour(SOURCE.slice(0, at));
    streamed = colour(SOURCE);
    expect(streamed.lines).toEqual(lineBodies(await highlightFence(SOURCE, "ts")));
    expect(streamed.pre.className).toContain("shiki");
  });

  it("starts over when the text no longer extends what it coloured", async () => {
    const colour = await createIncrementalHighlight("ts");
    colour("/* open comment\nstill comment\n");
    const replaced = colour("const x = 1;\nconst y = 2;");
    expect(replaced.lines).toEqual(lineBodies(await highlightFence("const x = 1;\nconst y = 2;", "ts")));
  });

  it("refuses a language with no bundled grammar, so the block stays plain", async () => {
    await expect(createIncrementalHighlight("klingon")).rejects.toThrow(/No bundled grammar/);
  });
});

class DeadWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  postMessage() {
    queueMicrotask(() => this.onerror?.({ preventDefault() {} }));
  }
  terminate() {
    this.terminated = true;
  }
}

describe("the highlighting worker's fallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetHighlightWorkerForTest();
  });

  it("colours on the main thread where no worker exists, and leaves a streaming block plain", async () => {
    vi.stubGlobal("Worker", undefined);
    expect(await highlightOffThread("const a = 1;", "ts")).toBe(await highlightFence("const a = 1;", "ts"));
    expect(await colourStreaming("b1", "const a", "ts")).toBeNull();
  });

  it("hands open asks to the main thread when the worker cannot load, as a content security policy refusing it would", async () => {
    const made: DeadWorker[] = [];
    vi.stubGlobal("Worker", class extends DeadWorker { constructor() { super(); made.push(this); } });
    expect(await highlightOffThread("let b = 2;", "ts")).toBe(await highlightFence("let b = 2;", "ts"));
    expect(made).toHaveLength(1);
    expect(made[0]!.terminated).toBe(true);
    expect(await highlightOffThread("let c = 3;", "ts")).toBe(await highlightFence("let c = 3;", "ts"));
    expect(made).toHaveLength(1);
  });

  it("falls back when constructing the worker throws", async () => {
    vi.stubGlobal("Worker", class { constructor() { throw new Error("blocked"); } });
    expect(await highlightOffThread("x", "text")).toBe(await highlightFence("x", "text"));
    await expect(warmHighlighting("ts")).resolves.toBeUndefined();
  });
});
