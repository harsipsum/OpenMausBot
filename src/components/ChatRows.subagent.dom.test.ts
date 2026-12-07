// @vitest-environment happy-dom
// In a bot's main chat (where a teammate's hand-off can open its exchange in place) the threads one turn opened stand
// as one subagent row; a teammate's hand-off keeps its exchange chip; rows that only name a thread stay plain chips.
import { createElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";

vi.mock("./ThreadChip", () => ({ ThreadChip: ({ message }: { message: Message }) => createElement("i", { "data-chip": message.threadRef!.threadId }) }));
vi.mock("./HandoffReply", () => ({ HandoffReply: ({ children }: { children: ReactNode }) => children, HandoffChip: () => null }));
vi.mock("./SubagentRow", async (real) => ({
  ...(await real<typeof import("./SubagentRow")>()),
  SubagentRow: ({ messages }: { messages: Message[] }) => createElement("b", { "data-row": messages.map((one) => one.threadRef!.threadId).join(",") }),
}));

import { ActivityChip, ChatRowsContext } from "./ChatRows";
import { OpenExchangeContext } from "./HandoffExchange";
import { PeerMessagesContext } from "./PeerExchange";

const row = (id: string, extra: Partial<Message>): Message => ({
  id, role: "bot", kind: "activity", at: 1, turnId: "turn-1", tool: { name: "Opened thread", ok: true } as Message["tool"],
  threadRef: { botId: "mochi", threadId: `t-${id}`, title: id }, spawn: true, ...extra,
});

describe("child threads in a bot's main chat", () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
  afterEach(() => { flushSync(() => root.unmount()); container.remove(); });

  function renderAll(messages: Message[]) {
    const rows = { bots: [], dispatch: vi.fn(), threadId: "main" } as never;
    const chips = messages.map((message) => createElement(ActivityChip, { key: message.id, message }));
    flushSync(() => root.render(createElement(ChatRowsContext, { value: rows },
      createElement(OpenExchangeContext, { value: vi.fn() }, createElement(PeerMessagesContext, { value: messages }, ...chips)))));
  }

  it("stands two self-opened threads as one row, keeps a teammate hand-off's chip, and leaves non-spawn rows plain", () => {
    const a = row("a", {}), b = row("b", {});
    const teammate = row("c", { from: { botId: "mochi", name: "Mochi", color: "blue" }, threadRef: { botId: "kai", threadId: "t-c", title: "c" } });
    const answered = row("d", { spawn: undefined, from: { botId: "mochi", name: "Mochi", color: "blue" }, threadRef: { botId: "kai", threadId: "t-d", title: "d" } });
    const steer = row("e", { threadRef: { botId: "mochi", threadId: "t-a", title: "a" } });
    renderAll([a, b, teammate, answered, steer]);
    expect([...container.querySelectorAll("[data-row]")].map((one) => one.getAttribute("data-row"))).toEqual(["t-a,t-b"]);
    expect([...container.querySelectorAll("[data-chip]")].map((one) => one.getAttribute("data-chip"))).toEqual(["t-c", "t-d"]);
  });
});
