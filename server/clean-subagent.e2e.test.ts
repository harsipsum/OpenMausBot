// start_thread with context "clean", on a real turn in an isolated fixture:
// the bot opens a thread under itself that starts from the message alone,
// without its soul, memory or recall, keeps the harness's gates, and can't
// write to the bot's memory; the default ("self") thread is the bot itself.
// Both name the thread that opened them, so the child says "Subagent of"
// and the opener can steer it. Nothing here touches a person's OpenMausBot.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";
import { waitForExit } from "./testing/cleanup.ts";
import { hostTimeout } from "./testing/host-timeout.ts";
import { childEnv } from "./testing/omb-env.ts";

type McpServer = { command: string; args: string[]; env: Record<string, string> };
type Launched = { systemPrompt: string; mcpConfig: { mcpServers: Record<string, McpServer> } };
type Answer = { id: number; result?: { content?: Array<{ text: string }>; isError?: boolean }; error?: { message: string } };
type Ask = (method: string, params?: unknown) => Promise<Answer>;

const SOUL = "SOULMARK-7731: you speak like a ship's captain.";

async function withServer(server: McpServer, run: (ask: Ask) => Promise<void>): Promise<void> {
  const child = spawn(server.command, server.args, { env: childEnv(server.env), stdio: ["pipe", "pipe", "inherit"] });
  const waiting = new Map<number, (answer: Answer) => void>();
  let buffer = "", nextId = 1;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const answer = JSON.parse(buffer.slice(0, newline)) as Answer;
      buffer = buffer.slice(newline + 1);
      waiting.get(answer.id)?.(answer);
      waiting.delete(answer.id);
    }
  });
  try {
    await run((method, params) => new Promise<Answer>((resolve) => {
      const id = nextId++;
      waiting.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) })}\n`);
    }));
  } finally { await waitForExit(child, { signal: "SIGTERM" }); }
}

const tasksOf = (body: any, botId: string) => (Array.isArray(body) ? body : body.bots).find((one: { id: string }) => one.id === botId).tasks;
const call = (ask: Ask, name: string, args: unknown) => ask("tools/call", { name, arguments: args });
const textOf = (answer: Answer) => answer.result?.content?.[0]?.text ?? answer.error?.message ?? "";

it("opens a clean subagent that loads only its message, and a self thread that is the bot itself", async () => {
  const fixture = await launchVerificationServer({ ...process.env, ENABLE_TOOL_SEARCH: "false", FAKE_CLAUDE_MODE: "hang" });
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${fixture.info.url}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as any };
  };
  const control = (args: string[]) => runControlOmb([...args, "--url", fixture.info.url]);
  const launched = async (): Promise<Launched> => {
    await expect.poll(() => existsSync(fixture.fixtureDumpPath), { timeout: 30_000 }).toBe(true);
    const value = JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8")) as Launched;
    rmSync(fixture.fixtureDumpPath, { force: true });
    return value;
  };
  try {
    const { bot } = await control(["new-bot", "--name", "Clean fixture"]) as { bot: { id: string; activeTaskId: string } };
    expect((await api("PATCH", `/api/bots/${bot.id}/profile`, { soul: SOUL })).status).toBe(200);
    await control(["send", "--bot", bot.id, "--text", "Split this up."]);
    const parentTurn = await launched();
    expect(parentTurn.systemPrompt).toContain("SOULMARK-7731");
    const parentThread = bot.activeTaskId as string;

    // The clean one: refused values first, then opened. It always reports back, and only on the bot itself.
    const { bot: other } = await control(["new-bot", "--name", "Other fixture"]) as { bot: { id: string } };
    await withServer(parentTurn.mcpConfig.mcpServers.agents!, async (ask) => {
      const odd = await call(ask, "start_thread", { title: "Odd", message: "x", context: "fresh" });
      expect(odd.result?.isError).toBe(true);
      const cross = await call(ask, "start_thread", { title: "Elsewhere", message: "x", context: "clean", bot_id: other.id });
      expect(cross.result?.isError).toBe(true);
      expect(textOf(cross)).toContain("on yourself only");
      const clean = await call(ask, "start_thread", { title: "Count words", message: "CLEANJOB count the words in hello world.", context: "clean" });
      expect(clean.result?.isError, textOf(clean)).toBeFalsy();
      expect(textOf(clean)).toContain("resumes you automatically");
    });
    // Its very first turn is already clean: the flag is on the thread before that turn is queued.
    const cleanTurn = await launched();
    expect(cleanTurn.systemPrompt).not.toContain("SOULMARK-7731");
    expect(cleanTurn.systemPrompt.length).toBeLessThan(parentTurn.systemPrompt.length);

    const tasks = tasksOf((await api("GET", "/api/bots?messages=0")).body, bot.id) as Array<{ threadId: string; title: string; contextMode?: string; openedBy?: { threadId?: string } }>;
    const clean = tasks.find((task) => task.title === "Count words")!;
    expect(clean).toMatchObject({ contextMode: "clean", openedBy: { threadId: parentThread } });
    // The parent chat row that opened it is a spawn of the parent turn, so the chat can group a turn's children.
    const parentRows = (await api("GET", `/api/threads/${parentThread}/messages?limit=100`)).body.messages as Array<{ spawn?: true; turnId?: string; threadRef?: { threadId: string } }>;
    const opened = parentRows.find((row) => row.threadRef?.threadId === clean.threadId)!;
    expect(opened.spawn).toBe(true);
    expect(opened.turnId).toBeTruthy();

    // The engine loads nothing of the bot or this computer: no settings sources, no skills folder, no bot settings, and a
    // private empty folder of its own with no skill links.
    const argv = (cleanTurn as unknown as { argv: string[] }).argv, cwd = (cleanTurn as unknown as { cwd: string }).cwd;
    expect(argv[argv.indexOf("--setting-sources") + 1]).toBe("");
    expect(argv).not.toContain("--add-dir");
    expect(existsSync(join(cwd, ".claude"))).toBe(false);
    expect(readdirSync(cwd)).toEqual([]);
    expect(cwd).not.toBe((parentTurn as unknown as { cwd: string }).cwd);

    // From inside the clean thread, only the leaf tools are listed, and the bot's own are refused in words the model reads.
    await withServer(cleanTurn.mcpConfig.mcpServers.agents!, async (ask) => {
      const listed = ((await ask("tools/list")).result as unknown as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name);
      expect(listed).toContain("attach_file");
      for (const name of ["memory_update", "session_search", "start_thread", "coordinate_bots", "post_to_room", "list_bots", "trigger", "wait_until"]) expect(listed).not.toContain(name);
      // Called anyway, they fail: the catalog has no such tool, and the server refuses its route (clean-subagent.test.ts).
      for (const [name, args] of [["session_search", { query: "ships" }], ["memory_update", { action: "append", text: "The user likes ships." }], ["start_thread", { title: "Nested", message: "x" }], ["coordinate_bots", { bot_ids: [bot.id], message: "Help me." }]] as const) {
        const answer = await call(ask, name, args);
        expect(answer.result?.isError === true || Boolean(answer.error), name).toBe(true);
      }
    });

    // The self thread carries the bot's soul and names its opener too.
    await withServer(parentTurn.mcpConfig.mcpServers.agents!, async (ask) => {
      const self = await call(ask, "start_thread", { title: "Deep work", message: "SELFJOB think long." });
      expect(self.result?.isError, textOf(self)).toBeFalsy();
    });
    const selfTurn = await launched();
    expect(selfTurn.systemPrompt).toContain("SOULMARK-7731");
    const after = tasksOf((await api("GET", "/api/bots?messages=0")).body, bot.id) as typeof tasks;
    const self = after.find((task) => task.title === "Deep work")!;
    expect(self.contextMode).toBeUndefined();
    expect(self.openedBy?.threadId).toBe(parentThread);
    await control(["interrupt", "--bot", bot.id]);
  } finally { await fixture.close(); }
}, hostTimeout(180_000));
