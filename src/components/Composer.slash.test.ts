// @vitest-environment happy-dom
// The / menu in the real composer: skills can be picked anywhere in a message, built-in commands only at its start.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Group } from "@/state/store";
import { getDraft, getDraftAttachments, restoreComposerDraft } from "@/lib/drafts";
import { newChatThreadId } from "@/state/new-chat";

const dispatch = vi.hoisted(() => vi.fn());
const announceArchiveNotice = vi.hoisted(() => vi.fn());
const ENGINE = "claude-3f0c2b1e-9d1a-4c55-8a51-0a3a6f1e2b7c";
vi.mock("./bot-archive", () => ({ announceArchiveNotice }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, bots: [bot], instances: [{
      instanceId: ENGINE, driverKind: "claudeAgent", displayName: "Claude", capabilities: { agentsMcp: true },
    }] },
    dispatch,
  }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
// The model picker in Advanced mode's footer reads a store this file does not build.
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
const extraSkills = vi.hoisted(() => [] as Array<{ name: string; description: string }>);
vi.mock("@/lib/use-slash-skills", () => ({
  useSlashSkills: (_botId: string | undefined, _threadId: string, active: boolean) =>
    active ? [{ name: "standup", description: "Writes the weekly standup note." }, { name: "fork-release", description: "Prepares a release." }, ...extraSkills] : [],
}));
vi.mock("./CallView", () => ({ CallButton: () => null }));
const sideApi = vi.hoisted(() => vi.fn());
// Only side chat forks go to the mock; the conversation commands (/compact) still reach the stubbed fetch.
vi.mock("@/state/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/api")>();
  return { ...actual, api: (path: string, init?: Parameters<typeof actual.api>[1]) => path.endsWith("/forks") ? sideApi(path, init) : actual.api(path, init) };
});

import { Composer } from "./Composer";
import { resetSideChat } from "@/state/side-chat";

const bot: Bot = {
  id: "slash-bot", threadId: "slash-thread", name: "Atlas", title: "", description: "",
  color: "blue", notifications: false, unread: false, busy: false, messages: [], activeLeafId: "visible-leaf",
  modelSelection: { instanceId: ENGINE, model: "fake" },
  tasks: [{ threadId: "slash-thread", title: "A thread", createdAt: 1 }],
};
const draftId = `bot:${bot.id}:${bot.threadId}`;

describe("the / menu in the composer", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    sideApi.mockResolvedValue({});
    dispatch.mockClear();
    announceArchiveNotice.mockClear();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    restoreComposerDraft(draftId, { text: "", attachments: [] });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    flushSync(() => root.render(createElement(Composer, { bot })));
  });

  afterEach(() => {
    resetSideChat();
    sideApi.mockReset();
    flushSync(() => root.unmount());
    container.remove();
    restoreComposerDraft(draftId, { text: "", attachments: [] });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function fillOn(draft: string, text: string, caret = text.length) {
    flushSync(() => restoreComposerDraft(draft, { text, attachments: [] }));
    const input = container.querySelector("textarea")!;
    input.setSelectionRange(caret, caret);
    flushSync(() => input.dispatchEvent(new KeyboardEvent("keyup", { key: "/", bubbles: true })));
    return input;
  }
  function fill(text: string, caret = text.length, draft = draftId) {
    return fillOn(draft, text, caret);
  }
  const options = () => [...document.body.querySelectorAll<HTMLElement>('[role="option"]')];
  const labels = () => options().map((option) => option.querySelector(".truncate")?.textContent);
  const press = (input: HTMLTextAreaElement, key: string) => flushSync(() => input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));

  it("offers the built-in commands and skills at the start of a message", () => {
    fill("/");
    expect(labels()).toEqual(["/goal", "/learn", "/setup", "/burst", "/fork", "/btw", "/archive", "/delete", "/compact", "/context", "/fork-release", "/standup"]);
  });

  it("opens the current conversation's context reading without sending a message", () => {
    const withUsage = { ...bot, tasks: [{ ...bot.tasks![0]!, usage: { turns: 1, input: 0, output: 0, costUsd: null, context: { tokens: 25_000, window: 100_000 } } }] };
    flushSync(() => root.render(createElement(Composer, { bot: withUsage })));
    const input = fill("/context");
    press(input, "Enter");
    expect(input.value).toBe("");
    expect(container.querySelector("[data-context-panel] [data-context-meter]")?.getAttribute("data-context-meter")).toBe("25");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("compacts the chosen conversation without sending a message", () => {
    const withHistory: Bot = { ...bot, messages: [{ id: "visible-leaf", role: "user", kind: "text", text: "Earlier", at: 1 }] };
    flushSync(() => root.render(createElement(Composer, { bot: withHistory })));
    const fetch = vi.fn(async () => Response.json({ ok: true }, { status: 202 }));
    vi.stubGlobal("fetch", fetch);
    const input = fill("/compact");
    press(input, "Enter");
    expect(input.value).toBe("");
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining(`/api/bots/${bot.id}/compact`), expect.objectContaining({ method: "POST", body: JSON.stringify({ threadId: bot.threadId }) }));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("leaves a reply draft in place when inspecting context", () => {
    const earlier = { id: "visible-leaf", role: "user" as const, kind: "text" as const, text: "Earlier", at: 1 };
    const onConsumeReply = vi.fn();
    flushSync(() => root.render(createElement(Composer, { bot, replyTo: earlier, onConsumeReply })));
    const input = fill("/context");
    press(input, "Enter");
    expect(input.value).toBe("");
    expect(container.textContent).toContain("Earlier");
    expect(onConsumeReply).not.toHaveBeenCalled();
  });

  it("does not request compaction while the bot is busy", () => {
    flushSync(() => root.render(createElement(Composer, { bot: { ...bot, busy: true } })));
    const fetch = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", fetch);
    const input = fill("/compact");
    press(input, "Enter");
    expect(input.value).toBe("/compact");
    expect(fetch.mock.calls).toEqual([]);
    expect(dispatch).toHaveBeenCalledWith({ type: "error", message: "Stop this bot's turn first" });
  });

  it("leaves a provider command with arguments in the message path", () => {
    const input = fill("/compact keep the design decisions");
    press(input, "Enter");
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "send", text: "/compact keep the design decisions" }));
  });

  it("leaves the conversation commands out of a blank New thread", () => {
    flushSync(() => root.render(createElement(Composer, { bot: { ...bot, tasks: [] } })));
    fill("/");
    expect(labels()).toEqual(["/goal", "/learn", "/setup", "/burst", "/fork", "/btw", "/fork-release", "/standup"]);
  });

  it("submits a complete /fork as a fork action instead of a message", () => {
    const input = fill("/fork");
    press(input, "Enter");
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: "forkMessage", kind: "bot", ownerId: bot.id, threadId: bot.threadId, branchLeafId: bot.activeLeafId,
    }));
    expect(input.value).toBe("/fork");
    flushSync(() => dispatch.mock.calls[0]![0].onSuccess());
    expect(input.value).toBe("");
  });

  it("offers no /fork in a blank new chat, which has no thread to fork yet, but does offer a side chat", () => {
    const blank = newChatThreadId(bot.id);
    const blankDraft = `bot:${bot.id}:${blank}`;
    flushSync(() => root.render(createElement(Composer, { bot: { ...bot, threadId: blank } })));
    fill("/", 1, blankDraft);
    expect(labels()).toEqual(["/goal", "/learn", "/setup", "/burst", "/btw", "/fork-release", "/standup"]);
    const input = fill("/fork", 5, blankDraft);
    press(input, "Escape");
    expect(options()).toEqual([]);
    expect(input.value).toBe("/fork");
    press(input, "Enter");
    expect(dispatch.mock.calls.map(([action]) => action.type)).not.toContain("forkMessage");
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "send", botId: bot.id, text: "/fork", threadId: blank }));
    restoreComposerDraft(blankDraft, { text: "", attachments: [] });
  });

  it("chooses the highlighted skill when it also matches a complete /fork", () => {
    const input = fill("/fork");
    press(input, "ArrowDown");
    expect(options().find((option) => option.getAttribute("aria-selected") === "true")?.textContent).toContain("/fork-release");
    press(input, "Enter");
    expect(input.value).toBe("/fork-release ");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("keeps a failed fork command in place and retries it next to the composer", () => {
    const input = fill("/fork");
    press(input, "Enter");
    expect(dispatch.mock.calls[0]![0].onError).toBeTypeOf("function");
    flushSync(() => dispatch.mock.calls[0]![0].onError("Wait for this conversation to finish."));
    const failure = container.querySelector('[role="alert"]')!;
    expect(failure.textContent).toContain("Wait for this conversation to finish.");
    expect(input.value).toBe("/fork");
    flushSync(() => failure.querySelector("button")!.click());
    expect(dispatch.mock.calls.map(([action]) => action.type)).toEqual(["forkMessage", "forkMessage"]);
  });

  const actions = () => dispatch.mock.calls.map(([action]) => action);

  it("opens a side chat on the right with /btw and sends the question there, never into the working turn", async () => {
    flushSync(() => root.render(createElement(Composer, { bot: { ...bot, busy: true } })));
    sideApi.mockResolvedValueOnce({ task: { threadId: "side-1" } });
    const input = fill("/btw what is staging?");
    press(input, "Enter");
    await vi.waitFor(() => expect(input.value).toBe(""));
    expect(sideApi).toHaveBeenCalledWith(`/api/bots/${bot.id}/tasks/${bot.threadId}/forks`, expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(sideApi.mock.calls[0]![1].body)).toEqual({ latest: true, sideChat: true, branchLeafId: "visible-leaf" });
    await vi.waitFor(() => expect(actions()).toContainEqual(expect.objectContaining({ type: "openForkPanel", kind: "bot", ownerId: bot.id, threadId: "side-1", focusComposer: true })));
    expect(actions().filter((action) => action.type === "send")).toEqual([expect.objectContaining({ botId: bot.id, threadId: "side-1", text: "what is staging?" })]);
    expect(actions().map((action) => action.type)).not.toContain("steer");
  });

  it("never steers or queues a /btw question into the working turn, on the alternate send key either", async () => {
    flushSync(() => root.render(createElement(Composer, { bot: { ...bot, busy: true } })));
    sideApi.mockResolvedValueOnce({ task: { threadId: "side-1" } });
    const input = fill("/btw is this safe?");
    flushSync(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, metaKey: true, bubbles: true })));
    await vi.waitFor(() => expect(input.value).toBe(""));
    expect(sideApi).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(actions().map((action) => action.type)).toContain("openForkPanel"));
    expect(actions().filter((action) => action.type === "send").map((action) => action.threadId)).toEqual(["side-1"]);
    expect(actions().map((action) => action.type)).not.toContain("steer");
  });

  it("opens an empty side chat on a bare /side or /btw with Enter, sending nothing, also through /byb in the menu", async () => {
    fill("/sid");
    expect(labels()).toContain("/btw");
    for (const command of ["/side", "/btw", "/byb"]) {
      dispatch.mockClear();
      sideApi.mockResolvedValueOnce({ task: { threadId: `side-${command.slice(1)}` } });
      const input = fill(command);
      press(input, "Enter");
      await vi.waitFor(() => expect(input.value).toBe(""));
      await vi.waitFor(() => expect(actions()).toContainEqual(expect.objectContaining({ type: "openForkPanel", threadId: `side-${command.slice(1)}`, focusComposer: true })));
      expect(actions().map((action) => action.type)).not.toContain("send");
    }
    expect(sideApi).toHaveBeenCalledTimes(3);
  });

  it("opens the side chat from the branch on screen, after a leading space, and over a skill whose name starts with side", async () => {
    extraSkills.splice(0, extraSkills.length, { name: "side-notes", description: "Keeps side notes." });
    try {
      for (const [typed, highlight] of [["/side", 0], ["/side", 1], ["  /side", 0], [" /btw look", 0]] as const) {
        sideApi.mockClear(); dispatch.mockClear();
        sideApi.mockResolvedValueOnce({ task: { threadId: "side-x" } });
        const input = fill(typed);
        for (let step = 0; step < highlight; step++) press(input, "ArrowDown");
        press(input, "Enter");
        await vi.waitFor(() => expect(sideApi, typed).toHaveBeenCalledTimes(1));
        expect(JSON.parse(sideApi.mock.calls[0]![1].body)).toEqual({ latest: true, sideChat: true, branchLeafId: "visible-leaf" });
      }
    } finally { extraSkills.splice(0); }
  });

  it("keeps the command in the composer and says why when the side chat does not open", async () => {
    sideApi.mockRejectedValueOnce(new Error("This bot is paused."));
    const input = fill("/side check the logs");
    press(input, "Enter");
    await vi.waitFor(() => expect(container.querySelector("[data-side-chat-error]")?.textContent).toContain("This bot is paused."));
    expect(input.value).toBe("/side check the logs");
    expect(actions().map((action) => action.type)).not.toContain("send");
  });

  it("keeps the command until the side chat is open, keeps what was typed meanwhile, and shows a failure only in its own chat until the next keystroke", async () => {
    let open!: (value: unknown) => void;
    sideApi.mockReturnValueOnce(new Promise((resolve) => { open = resolve; }));
    const input = fill("/side check the logs");
    press(input, "Enter");
    expect(input.value).toBe("/side check the logs");
    fill("something else");
    open({ task: { threadId: "side-k" } });
    await vi.waitFor(() => expect(actions()).toContainEqual(expect.objectContaining({ type: "openForkPanel", threadId: "side-k" })));
    expect(input.value).toBe("something else");

    sideApi.mockRejectedValueOnce(new Error("This bot is paused."));
    const again = fill("/side check again");
    press(again, "Enter");
    await vi.waitFor(() => expect(container.querySelector("[data-side-chat-error]")).not.toBeNull());
    flushSync(() => root.render(createElement(Composer, { bot: { ...bot, threadId: "other-thread" } })));
    expect(container.querySelector("[data-side-chat-error]")).toBeNull();
  });

  it("completes /fo with Tab and forks on submission", () => {
    const input = fill("/fo");
    flushSync(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
    expect(input.value.trim()).toBe("/fork");
    expect(dispatch).not.toHaveBeenCalled();
    flushSync(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "forkMessage" }));
  });

  it("offers only skills after a space later in the message, and puts the pick in place", () => {
    const input = fill("write it up with /");
    expect(labels()).toEqual(["/fork-release", "/standup"]);
    flushSync(() => options()[1]!.click());
    expect(input.value).toBe("write it up with /standup ");
  });

  it("adds no second space when text already follows the pick", () => {
    const input = fill("use /st later", "use /st".length);
    flushSync(() => options()[0]!.click());
    expect(input.value).toBe("use /standup later");
  });

  it("offers /new once a conversation has started, and opens a blank thread", () => {
    const started: Bot = { ...bot, messages: [{ id: "visible-leaf", role: "user", kind: "text", text: "Earlier", at: 1 }] };
    flushSync(() => root.render(createElement(Composer, { bot: started })));
    fill("/");
    expect(labels()).toEqual(["/goal", "/learn", "/setup", "/burst", "/fork", "/btw", "/new", "/archive", "/delete", "/compact", "/context", "/fork-release", "/standup"]);
    const input = fill("/new");
    press(input, "Enter");
    expect(dispatch).toHaveBeenCalledWith({ type: "newTask", botId: bot.id });
    expect(dispatch.mock.calls.some(([action]) => action.type === "send")).toBe(false);
    expect(input.value).toBe("");
  });

  it("starts that thread with the words after /new", () => {
    const started: Bot = { ...bot, messages: [{ id: "visible-leaf", role: "user", kind: "text", text: "Earlier", at: 1 }] };
    flushSync(() => root.render(createElement(Composer, { bot: started })));
    const input = fill("/new ship the notes");
    press(input, "Enter");
    expect(dispatch).toHaveBeenNthCalledWith(1, { type: "newTask", botId: bot.id });
    expect(dispatch).toHaveBeenNthCalledWith(2, expect.objectContaining({
      type: "send", botId: bot.id, threadId: newChatThreadId(bot.id), text: "ship the notes", mode: "chat",
    }));
    expect(input.value).toBe("");
  });

  it("hides /new on a blank thread, and a bare /new leaves it", () => {
    fill("/");
    expect(labels()).not.toContain("/new");
    const input = fill("/new");
    press(input, "Enter");
    expect(dispatch).not.toHaveBeenCalled();
    expect(input.value).toBe("");
  });

  it("sends the words after /new into the blank thread already open", () => {
    const input = fill("/new ship the notes");
    press(input, "Enter");
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: "send", botId: bot.id, threadId: bot.threadId, text: "ship the notes", mode: "chat",
    }));
    expect(dispatch.mock.calls.some(([action]) => action.type === "newTask")).toBe(false);
  });

  it("sends an attached file with the /new prompt, and puts both back when the send fails", () => {
    const started: Bot = { ...bot, messages: [{ id: "visible-leaf", role: "user", kind: "text", text: "Earlier", at: 1 }] };
    flushSync(() => root.render(createElement(Composer, { bot: started })));
    const input = fill("/new ship the notes");
    const file = { kind: "file" as const, id: "note", path: "/tmp/notes.txt", name: "notes.txt", size: 4 };
    flushSync(() => restoreComposerDraft(draftId, { text: "/new ship the notes", attachments: [file] }));
    press(input, "Enter");
    const sent = dispatch.mock.calls.map(([action]) => action).find((action) => action.type === "send");
    expect(sent).toEqual(expect.objectContaining({
      threadId: newChatThreadId(bot.id),
      text: "ship the notes\n\n<attached-file path=\"/tmp/notes.txt\" name=\"notes.txt\" />",
    }));
    flushSync(() => sent.onError());
    const nextDraft = `bot:${bot.id}:${newChatThreadId(bot.id)}`;
    expect(getDraft(localStorage, nextDraft)).toBe("ship the notes");
    expect(getDraftAttachments(localStorage, nextDraft)).toEqual([file]);
    expect(input.value).toBe("");
    restoreComposerDraft(nextDraft, { text: "", attachments: [] });
  });

  it("does not carry a reply from the old conversation into the new one", () => {
    const earlier = { id: "visible-leaf", role: "user" as const, kind: "text" as const, text: "Earlier", at: 1 };
    flushSync(() => root.render(createElement(Composer, { bot: { ...bot, messages: [earlier] }, replyTo: earlier })));
    const input = fill("/new ship the notes");
    press(input, "Enter");
    const sent = dispatch.mock.calls.map(([action]) => action).find((action) => action.type === "send");
    expect(sent).toEqual(expect.objectContaining({ threadId: newChatThreadId(bot.id), text: "ship the notes", replyToId: undefined }));
    expect(input.value).toBe("");
  });

  it("clears a bare /new in a room and does not post it", () => {
    const room: Group = {
      id: "room", threadId: "room-thread", name: "Launch", memberIds: [bot.id],
      defaultResponder: { kind: "member", botId: bot.id }, bulletin: "", unread: false, createdAt: 1, messages: [],
    };
    flushSync(() => root.render(createElement(Composer, { group: room, members: [bot] })));
    const roomDraft = `group:${room.id}:${room.threadId}`;
    const input = fill("/new", 4, roomDraft);
    press(input, "Enter");
    expect(dispatch).not.toHaveBeenCalled();
    expect(input.value).toBe("");
    const again = fill("/new ship the notes", "/new ship the notes".length, roomDraft);
    press(again, "Enter");
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "sendGroup", groupId: room.id, text: "/new ship the notes" }));
    restoreComposerDraft(roomDraft, { text: "", attachments: [] });
  });

  it("archives the conversation on /archive, with Undo", () => {
    const input = fill("/archive");
    press(input, "Enter");
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: "updateTask", botId: bot.id, threadId: bot.threadId,
      patch: { archivedAt: expect.any(Number) },
    }));
    expect(input.value).toBe("");
    const notice = announceArchiveNotice.mock.calls.at(-1)?.[0];
    expect(notice.text).toBe("Conversation archived");
    notice.undo();
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: "updateTask", botId: bot.id, threadId: bot.threadId, patch: { archivedAt: null },
    }));
  });

  it("returns to the bot's main conversation after archiving another one", () => {
    const child = {
      ...bot, threadId: "child-thread", mainThreadId: bot.threadId,
      tasks: [
        { threadId: "child-thread", title: "Child", createdAt: 2 },
        { threadId: bot.threadId, title: "Main", createdAt: 1 },
      ],
    };
    flushSync(() => root.render(createElement(Composer, { bot: child })));
    const input = fillOn("bot:slash-bot:child-thread", "/archive");
    press(input, "Enter");
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "updateTask", threadId: "child-thread" }));
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: bot.id, threadId: bot.threadId });
    restoreComposerDraft("bot:slash-bot:child-thread", { text: "", attachments: [] });
  });

  it("opens the next active conversation when the bot has no main one", () => {
    const child = {
      ...bot, threadId: "child-thread",
      tasks: [
        { threadId: "child-thread", title: "Child", createdAt: 1, updatedAt: 1 },
        { threadId: "other-thread", title: "Other", createdAt: 2, updatedAt: 3 },
      ],
    };
    flushSync(() => root.render(createElement(Composer, { bot: child })));
    const input = fillOn("bot:slash-bot:child-thread", "/archive");
    press(input, "Enter");
    expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: bot.id, threadId: "other-thread" });
    restoreComposerDraft("bot:slash-bot:child-thread", { text: "", attachments: [] });
  });

  it("asks before deleting a conversation on /delete", () => {
    const input = fill("/delete");
    press(input, "Enter");
    expect(dispatch).not.toHaveBeenCalled();
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain("Delete thread?");
    const confirm = [...dialog.querySelectorAll("button")].find((button) => button.textContent === "Delete thread")!;
    flushSync(() => confirm.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "deleteTask", botId: bot.id, threadId: bot.threadId });
    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("rechecks busy when the delete is confirmed", () => {
    const input = fill("/delete");
    press(input, "Enter");
    flushSync(() => root.render(createElement(Composer, { bot: { ...bot, busy: true } })));
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    const confirm = [...dialog.querySelectorAll("button")].find((button) => button.textContent === "Delete thread")!;
    flushSync(() => confirm.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "error", message: "Stop this conversation before deleting it." });
    expect(dispatch.mock.calls.some(([action]) => action.type === "deleteTask")).toBe(false);
    expect(container.querySelector("textarea")!.value).toBe("/delete");
  });

  it("refuses /archive while a turn runs, and keeps the command in place", () => {
    flushSync(() => root.render(createElement(Composer, { bot: { ...bot, busy: true } })));
    const input = fill("/archive");
    press(input, "Enter");
    expect(dispatch).toHaveBeenCalledWith({ type: "error", message: "Stop this conversation before archiving it." });
    expect(dispatch.mock.calls.some(([action]) => action.type === "updateTask")).toBe(false);
    expect(input.value).toBe("/archive");
  });

  it("opens nothing inside a path or link", () => {
    fill("open notes/st");
    expect(options()).toEqual([]);
    fill("see https://x.test/");
    expect(options()).toEqual([]);
  });
});
