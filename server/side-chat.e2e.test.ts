import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";

// `/side` and `/btw` open a side chat: a real thread of the bot's beside the conversation, with its engine and tools.
it("opens a side chat in an empty chat, beside a finished one and beside a working one, and the side chat runs tools", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "omb-side-chat-"));
  const calls = join(scratch, "calls.json");
  const release = join(scratch, "release");
  writeFileSync(calls, JSON.stringify({
    HOLDME: [{ name: "Bash", input: { command: "sleep" }, hold: true }],
    SIDETOOL: [{ name: "Bash", input: { command: "echo side" }, output: "side" }],
  }));
  const fixture = await launchVerificationServer({ ...process.env, FAKE_CLAUDE_TOOL_CALLS_FILE: calls, FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_MARKERS_LATEST: "1" });
  const { url } = fixture.info;
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as any };
  };
  const messages = async (threadId: string) => (await api("GET", `/api/threads/${threadId}/messages?limit=200`)).body.messages as Array<{ id: string; role: string; kind: string; text?: string }>;
  const settled = async (botId: string) => expect.poll(async () => (await api("GET", "/api/bots?messages=0")).body.bots.find((candidate: any) => candidate.id === botId)?.busy, { timeout: 20_000 }).toBe(false);

  try {
    const bot = (await runControlOmb(["new-bot", "--name", "Side Tester", "--url", url]) as any).bot;
    const source = bot.activeTaskId as string;
    const forks = `/api/bots/${bot.id}/tasks/${source}/forks`;

    // Nothing said yet: still a side chat, never "no text".
    const blank = (await api("POST", `/api/bots/${bot.id}/tasks`, { select: false })).body.task.threadId as string;
    const empty = await api("POST", `/api/bots/${bot.id}/tasks/${blank}/forks`, { latest: true, sideChat: true });
    expect(empty).toMatchObject({ status: 201, body: { task: { sideOf: blank, title: "New thread" } } });
    expect(empty.body.task.origin).toBeUndefined();
    expect(await messages(empty.body.task.threadId)).toEqual([]);
    // In a new chat nothing was sent in: a blank thread that is a side chat, beside no other thread.
    const fresh = await api("POST", `/api/bots/${bot.id}/tasks`, { select: false, sideChat: true });
    expect(fresh).toMatchObject({ status: 201, body: { task: { sideOf: fresh.body.task.threadId } } });
    expect((await api("POST", `/api/bots/${bot.id}/tasks`, { select: false, sideChat: false })).status).toBe(400);
    for (const invalid of [{ sideChat: true }, { latest: true, sideChat: false }, { latest: true, sideChat: true, messageId: "x" }]) {
      expect((await api("POST", forks, invalid)).status).toBe(400);
    }

    expect((await api("POST", `/api/bots/${bot.id}/messages`, { text: "Plan the release", threadId: source })).status).toBe(202);
    await settled(bot.id);
    const latest = (await messages(source)).findLast((message) => message.role === "bot" && message.kind === "text")!;
    const beside = await api("POST", forks, { latest: true, sideChat: true });
    expect(beside).toMatchObject({ status: 201, body: { task: { sideOf: source, origin: { threadId: source, messageId: latest.id } } } });
    const side = beside.body.task.threadId as string;

    // The side chat is a full thread: its turn calls a tool and replies, and the parent is untouched.
    const parentBefore = (await messages(source)).map((message) => message.id);
    expect((await api("POST", `/api/bots/${bot.id}/messages`, { text: "SIDETOOL what is in the folder?", threadId: side })).status).toBe(202);
    await expect.poll(async () => (await messages(side)).some((message) => message.kind === "activity"), { timeout: 20_000 }).toBe(true);
    await settled(bot.id);
    const sideRows = await messages(side);
    expect(sideRows.filter((message) => message.kind === "activity").map((message: any) => message.tool?.name ?? message.text)).toEqual(["Bash"]);
    const sideAsk = sideRows.findIndex((message) => message.text?.startsWith("SIDETOOL"));
    expect(sideRows.slice(sideAsk + 1).some((message) => message.role === "bot" && message.kind === "text")).toBe(true);
    expect((await messages(source)).map((message) => message.id)).toEqual(parentBefore);

    // While the parent works: /fork is refused, a side chat opens from before the message it is answering.
    expect((await api("POST", `/api/bots/${bot.id}/messages`, { text: "HOLDME run the long job", threadId: source })).status).toBe(202);
    // Held in its tool call until the release file exists.
    await expect.poll(async () => {
      const rows = await messages(source);
      return rows.slice(rows.findIndex((message) => message.text?.startsWith("HOLDME")) + 1).some((message) => message.kind === "activity");
    }, { timeout: 20_000 }).toBe(true);
    const refused = await api("POST", forks, { latest: true });
    expect(refused, JSON.stringify((await messages(source)).slice(-4).map((m: any) => [m.role, m.kind, m.text?.slice(0, 30), m.tool?.name, m.tool?.ok]))).toMatchObject({ status: 409 });
    const asked = (await messages(source)).findLast((message) => message.role === "user" && message.kind === "text")!;
    expect(asked.text).toContain("HOLDME");
    const whileWorking = await api("POST", forks, { latest: true, sideChat: true });
    const before = (await messages(source)).slice(0, (await messages(source)).findIndex((message) => message.id === asked.id)).findLast((message) => message.kind === "text")!;
    expect(whileWorking).toMatchObject({ status: 201, body: { task: { sideOf: source, origin: { threadId: source, messageId: before.id } } } });
    expect((await messages(whileWorking.body.task.threadId)).map((message) => message.id)).not.toContain(asked.id);
    writeFileSync(release, "");
    await settled(bot.id);

    // A room has no single engine owner: no side chat there.
    expect((await api("POST", `/api/bots/${bot.id}/tasks/missing/forks`, { latest: true, sideChat: true })).status).toBe(404);
  } finally {
    writeFileSync(release, "");
    await fixture.close();
  }
}, 120_000);
