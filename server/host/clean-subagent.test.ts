// A clean subagent's server fence is an allowlist: the turn's own plumbing and the leaf tools pass, everything of the
// bot's is refused in words the model reads, and a thread that is not clean is never touched.
import { describe, expect, it } from "vitest";
import { LEAF_TOOLS } from "../drivers/agents-tool-groups.ts";
import { cleanLeafRefusal } from "./clean-subagent.ts";

describe("cleanLeafRefusal", () => {
  it("lets a clean thread reach only its plumbing and leaf tools", () => {
    for (const path of ["/api/internal/hook", "/api/internal/tool-result", "/api/internal/attach-file", "/api/internal/options-card",
      "/api/internal/what-changed", "/api/internal/engine-limits", "/api/internal/helpers/decide", "/api/internal/images/generate",
      "/api/internal/videos/generate", "/api/internal/speech/generate", "/api/internal/x/search", "/api/internal/research/search"]) {
      expect(cleanLeafRefusal("POST", path, "clean"), path).toBeUndefined();
    }
  });

  it("refuses the bot's memory, past conversations, roster, rooms, threads, hand-offs, routines and waits", () => {
    for (const [method, path] of [["GET", "/api/internal/session-search"], ["GET", "/api/internal/session-read"], ["GET", "/api/internal/agents"],
      ["POST", "/api/internal/post-to-room"], ["GET", "/api/internal/rooms"], ["POST", "/api/internal/trigger-requests"], ["POST", "/api/internal/waits"],
      ["POST", "/api/internal/vm-exec"], ["GET", "/api/internal/skills"], ["POST", "/api/internal/handoffs/h1/steer"], ["POST", "/api/internal/threads/t1/close"]]) {
      expect(cleanLeafRefusal(method!, path!, "clean"), path).toMatch(/^This is a clean subagent thread: /);
    }
    expect(cleanLeafRefusal("POST", "/api/internal/memory", "clean")).toContain("can't save to memory");
    expect(cleanLeafRefusal("POST", "/api/internal/memory/log", "clean")).toContain("can't save to memory");
    expect(cleanLeafRefusal("POST", "/api/internal/threads", "clean")).toContain("can't open threads");
    expect(cleanLeafRefusal("POST", "/api/internal/coordinate-bots", "clean")).toContain("hand out work");
    expect(cleanLeafRefusal("GET", "/api/internal/agents", "clean")).toContain("Do the task here");
  });

  it("never touches a thread that is not clean", () => {
    expect(cleanLeafRefusal("POST", "/api/internal/memory", undefined)).toBeUndefined();
    expect(cleanLeafRefusal("GET", "/api/internal/session-search", undefined)).toBeUndefined();
  });

  it("lists no tool of the bot's among the leaf tools", () => {
    for (const name of ["memory_update", "memory_log", "session_search", "list_bots", "post_to_room", "start_thread", "coordinate_bots", "handoff",
      "trigger", "wait_until", "check_back", "board_add", "vm_exec", "skills_list", "run_workflow"]) expect(LEAF_TOOLS.has(name), name).toBe(false);
  });
});
