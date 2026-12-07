import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb, verificationServerArgs, verificationServerEnvironment } from "../scripts/control-omb.ts";
import { waitForExit } from "./testing/cleanup.ts";

it("deleting the conversation a person is in starts the new, empty one's engine from the bot's last launch, and its first message runs in it", async () => {
  const fixture = await launchVerificationServer();
  const { dataDir, url, logPath } = fixture.info;
  let server: ChildProcess | undefined;
  const launchesFile = join(dataDir, "launches.jsonl"), promptsFile = join(dataDir, "prompts.jsonl");
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, {
      method, headers: { "content-type": "application/json", origin: url },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000),
    });
    const value = await response.json() as any;
    expect(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(value).slice(0, 300)}`).toBe(true);
    return value;
  };
  const control = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
  const jsonLines = (file: string): any[] => existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  const launches = () => (jsonLines(launchesFile) as Array<{ pid: number; argv: string[] }>).filter((launch) => launch.argv.includes("--input-format"));
  try {
    // Without the free-memory reading, so the runner's free memory does not decide the outcome.
    await waitForExit(fixture.child, { signal: "SIGTERM" });
    const log = openSync(logPath, "a", 0o600);
    const env = { ...verificationServerEnvironment({}, dataDir, Number(new URL(url).port)), OMB_ENGINE_PRESTART: "unmetered", FAKE_CLAUDE_LAUNCHES: launchesFile, FAKE_CLAUDE_PROMPTS: promptsFile, FAKE_CLAUDE_MCP_RECONNECT: join(dataDir, "relists.jsonl") };
    server = spawn(process.execPath, verificationServerArgs(env), { cwd: fileURLToPath(new URL("..", import.meta.url)), env, stdio: ["ignore", log, log] });
    closeSync(log);
    await expect.poll(async () => {
      try { return (await fetch(url + "/api/health", { signal: AbortSignal.timeout(1_000) })).ok; } catch { return false; }
    }, { timeout: 30_000 }).toBe(true);

    const { bot } = await control("new-bot", "--name", "Cleared bot");
    const first = bot.activeTaskId as string;
    const send = async (threadId: string, text: string) => {
      await control("send", "--bot", bot.id, "--task", threadId, "--text", text);
      expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30")).status).toBe("settled");
    };
    await send(first, "BEFORE_CLEAR");
    const launched = launches().length;

    const cleared = await api("POST", `/api/bots/${bot.id}/tasks/delete`, { threadIds: [first] });
    const fresh = cleared.bot.threadId as string;
    expect(fresh).not.toBe(first);
    await expect.poll(() => launches().length, { timeout: 15_000 }).toBe(launched + 1);
    expect(launches().at(-1)!.argv.join(" ")).not.toContain(first);
    expect(jsonLines(promptsFile)).toHaveLength(1);

    await send(fresh, "AFTER_CLEAR");
    const sessionLines = readFileSync(join(dataDir, "native", `${fresh}.ndjson`), "utf8").split("\n").filter((line) => line.includes('"claude.session"')).map((line) => JSON.parse(line).msg);
    expect(sessionLines[0], "the first message ran in the process started when the conversation was cleared").toEqual({ took: "prestarted" });
    expect(jsonLines(promptsFile)).toHaveLength(2);
  } finally {
    await waitForExit(server, { signal: "SIGTERM" });
    await fixture.close();
  }
}, 120_000);
