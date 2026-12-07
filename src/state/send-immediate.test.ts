// @vitest-environment happy-dom
// A message goes to the server in the same event that sent it when no save of its bot's or thread's settings is under
// way, before React draws it.
import { createElement, type Dispatch } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Action, Bot } from "./store";

class FixtureEventSource {
  static opened: FixtureEventSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string; lastEventId?: string }) => void) | null = null;
  constructor(readonly url: string) { FixtureEventSource.opened.push(this); }
  close() {}
  send(frame: object, id?: string) { this.onmessage?.({ data: JSON.stringify(frame), lastEventId: id }); }
}

const bot = {
  id: "bot", threadId: "bot-thread", name: "Pepper", color: "green", messages: [], tasks: [{ threadId: "bot-thread", title: "" }],
  modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
} as unknown as Bot;
const posted: Array<{ path: string; body: Record<string, unknown> }> = [];
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));

const { StoreProvider, useStore } = await import("./store");

let dispatch!: Dispatch<Action>;
function Probe() {
  ({ dispatch } = useStore());
  return null;
}
let root: Root;
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };

beforeAll(async () => {
  vi.stubGlobal("EventSource", FixtureEventSource);
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    if (path.startsWith("/api/bots?")) return json({ bots: [bot], groups: [] });
    if (init?.method === "POST" && path.endsWith("/messages")) {
      posted.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return json({ ok: true, threadId: "bot-thread" });
    }
    return json({});
  });
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  flushSync(() => root.render(createElement(StoreProvider, null, createElement(Probe))));
  await settle();
  FixtureEventSource.opened[0].send({ kind: "hello", resumed: false, cursor: "run:0" });
  await settle();
});

afterAll(() => {
  root.unmount();
  vi.unstubAllGlobals();
});

describe("sending with no settings save under way", () => {
  it("asks the server within the event that sent it", async () => {
    posted.length = 0;
    dispatch({ type: "send", botId: "bot", threadId: "bot-thread", text: "hi", sendId: "send-1", mode: "chat" } as Action);
    expect(posted.map(({ path, body }) => [path, body.text]), "no wait for a microtask or a render").toEqual([["/api/bots/bot/messages", "hi"]]);
    await settle();
    expect(posted).toHaveLength(1);
  });
});
