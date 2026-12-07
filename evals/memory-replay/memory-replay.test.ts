import { describe, expect, it } from "vitest";

import { readMemoryFile, readMemoryTopic, writeMemoryTopic } from "../../server/workspace.ts";
import { DEFAULT_SHAPE, generateConversation, shapeFromOptions } from "./conversation.ts";
import { bySource, neverRecalledFacts, replayMemory, valuesIn } from "./replay.ts";

describe("generateConversation", () => {
  it("is the same conversation for the same seed, and a different one for another", () => {
    const shape = (conversation: ReturnType<typeof generateConversation>) => conversation.turns.map((turn) => JSON.stringify(turn)).join("\n");
    expect(shape(generateConversation())).toBe(shape(generateConversation()));
    expect(shape(generateConversation({ ...DEFAULT_SHAPE, seed: 7 }))).not.toBe(shape(generateConversation()));
  });

  it("has hundreds of turns, its facts, corrections of early facts, and a quiz of every early and corrected fact", () => {
    const conversation = generateConversation();
    const ellipticals = conversation.turns.filter((turn) => turn.kind === "correct" && turn.form === "elliptical").length;
    expect(conversation.turns).toHaveLength(DEFAULT_SHAPE.turns + ellipticals + DEFAULT_SHAPE.aboutTurns);
    expect(conversation.facts.size).toBe(DEFAULT_SHAPE.facts);
    expect(conversation.turns.filter((turn) => turn.kind === "correct")).toHaveLength(DEFAULT_SHAPE.corrections);
    const corrected = [...conversation.facts.values()].filter((fact) => fact.values.length > 1);
    expect(corrected.some((fact) => fact.order <= DEFAULT_SHAPE.earlyFacts)).toBe(true);
    const quizzed = new Set(conversation.turns.flatMap((turn) => (turn.kind === "ask" && turn.quiz ? [turn.fact] : [])));
    for (const fact of conversation.facts.values()) {
      if (fact.order <= DEFAULT_SHAPE.earlyFacts || fact.values.length > 1) expect(quizzed.has(fact.id)).toBe(true);
    }
  });
});

describe("shapes and options", () => {
  it("refuses a turn count the quiz cannot fill exactly, and options that are not whole numbers", () => {
    expect(() => generateConversation({ ...DEFAULT_SHAPE, turns: 100 })).toThrow(/quiz/);
    expect(() => generateConversation({ ...DEFAULT_SHAPE, turns: 2000 })).toThrow(/quiz/);
    expect(shapeFromOptions({ seed: "7", turns: "600" })).toMatchObject({ seed: 7, turns: 600 });
    for (const bad of [{ turns: "invalid" }, { turns: "0" }, { seed: "1.5" }, { seed: "NaN" }]) expect(() => shapeFromOptions(bad)).toThrow();
  });
});

describe("scoring", () => {
  it("finds a whole value, never one that is the start of another", () => {
    const fact = { statement: (v: string) => `Avery's birthday is on ${v}.` };
    expect(valuesIn("Avery's birthday is on March 19.", fact, ["March 1", "March 19"])).toEqual(["March 19"]);
  });

  it("scores each passage by where it came from: an archived old value is not an earlier chat's, and a chat can hold the current one", () => {
    const fact = { statement: (v: string) => `Avery lives in ${v}.` };
    const archivedOld = "[1] memory/archive.md (2026-06-01): Avery lives in Porto.\n[end of recalled passages — the message follows]";
    expect(bySource("Avery lives in Ghent.", archivedOld, fact, ["Porto", "Ghent"])).toEqual({ fromNotes: ["Ghent"], fromRecall: ["Porto"], fromChats: [] });
    const chatCurrent = "[1] an earlier chat (2026-10-02): Person: Avery lives in Ghent.\n[end of recalled passages — the message follows]";
    expect(bySource("", chatCurrent, fact, ["Porto", "Ghent"])).toEqual({ fromNotes: [], fromRecall: [], fromChats: ["Ghent"] });
  });

  it("counts a fact as never recalled when only an older value reached the model", () => {
    const answers = [{ fact: "f1", value: "Porto", outcome: "prompt" as const }, { fact: "f1", value: "Ghent", outcome: "lost" as const }];
    expect(neverRecalledFacts(answers, new Map([["f1", "Ghent"]]))).toEqual(["f1"]);
  });

  it("never recalls the chat a question is asked in, as production leaves out the active chat", () => {
    const fact = {
      id: "f1", entity: "Avery", order: 1, savedAt: 0, values: ["Porto"], pool: ["Porto", "Ghent"],
      statement: (v: string) => `Avery lives in ${v}.`, question: "Which city does Avery live in?", paraphrase: (v: string) => `Avery moved to ${v}.`,
    };
    const report = replayMemory("memory-replay-active", DEFAULT_SHAPE, {
      shape: DEFAULT_SHAPE, facts: new Map([["f1", fact]]),
      turns: [{ kind: "say", fact: "f1" }, { kind: "correct", fact: "f1", value: "Ghent", form: "plain" }, { kind: "ask", fact: "f1", quiz: true }],
    });
    expect(report.quiz).toMatchObject({ asked: 1, prompt: 1, conversationStale: 0 });
  });

  it("recalls earlier chats from turn 100 on, never the chat a turn is in", () => {
    const avery = {
      id: "f1", entity: "Avery", order: 1, savedAt: 0, values: ["Porto"], pool: ["Porto", "Ghent"],
      statement: (v: string) => `Avery lives in ${v}.`, question: "Which city does Avery live in?", paraphrase: (v: string) => `Avery moved to ${v}.`,
    };
    const seen: string[] = [];
    replayMemory("memory-replay-chats", DEFAULT_SHAPE, {
      shape: DEFAULT_SHAPE, facts: new Map([["f1", avery]]),
      turns: [
        { kind: "say", fact: "f1" },
        ...Array.from({ length: 109 }, () => ({ kind: "chat" as const, text: "ok" })),
        { kind: "correct", fact: "f1", value: "Ghent", form: "plain" },
        { kind: "ask", fact: "f1", quiz: true },
      ],
    }, (_, recalled) => seen.push(recalled));
    expect(seen[0]).toMatch(/an earlier chat \([^)]*\): Person: Avery lives in Porto\./);
    expect(seen[0]).not.toContain("Update: Avery lives in Ghent");
  });

  it("saves a paraphrased correction as said, leaves a missed old value live in the archive, and scores Tell me about X", () => {
    const facts = new Map([
      ["f1", { id: "f1", entity: "Heron", order: 1, savedAt: 0, values: ["May 9"], pool: ["May 9", "June 2"], before: "March 3", beforeMissed: true,
        statement: (v: string) => `Project Heron ships on ${v}.`, question: "When does Project Heron ship?", paraphrase: (v: string) => `Heads up: Heron slipped, the release date is now ${v}.` }],
      ["f2", { id: "f2", entity: "Heron", order: 2, savedAt: 1, values: ["PostgreSQL 16"], pool: ["PostgreSQL 16"],
        statement: (v: string) => `Project Heron uses ${v}.`, question: "What does Project Heron use?", paraphrase: (v: string) => `Heron runs on ${v}.` }],
    ]);
    const report = replayMemory("memory-replay-hard", DEFAULT_SHAPE, {
      shape: DEFAULT_SHAPE, facts,
      turns: [
        { kind: "say", fact: "f1" }, { kind: "say", fact: "f2" },
        { kind: "correct", fact: "f1", value: "June 2", form: "paraphrase" },
        { kind: "ask", fact: "f1", quiz: true }, { kind: "about", entity: "Heron" },
      ],
    });
    expect(readMemoryFile("memory-replay-hard").text).toContain("Heads up: Heron slipped, the release date is now June 2.");
    expect(readMemoryTopic("memory-replay-hard", "archive.md")).toContain("· Project Heron ships on March 3. · moved");
    // The paraphrase holds none of the question's words but the name, so it cannot hide the archived March 3.
    expect(report.cases.upgradeUnstruck).toMatchObject({ asked: 1, current: 1, stale: 0, conflicting: 1 });
    expect(report.cases.about).toMatchObject({ asked: 2, current: 2, stale: 0, conflicting: 1 });
  });

  it("counts the topic index in the prompt even when MEMORY.md is empty", () => {
    writeMemoryTopic("memory-replay-empty", "travel.md", "---\ntitle: Travel\ndescription: Trips and bookings\n---\n- Lisbon in May\n");
    const empty = replayMemory("memory-replay-empty", DEFAULT_SHAPE, { shape: DEFAULT_SHAPE, facts: new Map(), turns: [] });
    expect(empty.memory.promptTokens).toBeGreaterThan(replayMemory("memory-replay-none", DEFAULT_SHAPE, { shape: DEFAULT_SHAPE, facts: new Map(), turns: [] }).memory.promptTokens);
  });
});

describe("replayMemory", () => {
  const report = replayMemory("memory-replay-bot");

  it("overflows MEMORY.md, so early facts live only in the archive by the quiz, and some corrections reach back there", () => {
    expect(report.memory.movedToArchive).toBeGreaterThan(DEFAULT_SHAPE.earlyFacts);
    expect(report.corrections.ofArchived).toBeGreaterThan(0);
    expect(report.corrections.superseded).toBe(report.corrections.total);
  });

  // Today's results, pinned like evals/turn-routing: a change to recall updates them in the same PR. Every miss is a
  // paraphrased correction saved as said that drops the question's key word ("reacts to" for "allergic to", "celebrates
  // on" for "birthday"): it can neither be found by the question nor hide the older value it replaced.
  it("brings back 38 of 40 early facts", () => {
    expect(report.early).toEqual({ asked: 40, current: 38 });
    expect(report.forgetting.neverRecalled).toEqual(["Zainab is allergic to peanuts.", "Keiko is allergic to shellfish."]);
  });

  it("answers 25 of 27 corrected facts with the latest value and none with only an old one", () => {
    expect(report.corrected).toEqual({ asked: 27, current: 25, stale: 0 });
    expect(report.quiz).toMatchObject({ asked: 120, stale: 0, lost: 2, conflicting: 2 });
    // Earlier chats add the two lost values back, and old values the person once said: production leaves those to the model.
    expect(report.wholeTurn).toEqual({ current: 119, conflicting: 19, missing: 0 });
  });

  it("holds for elliptical corrections, either form of a name and Tell me about X; paraphrases are the misses", () => {
    expect(report.cases).toEqual({
      plain: { asked: 9, current: 9, stale: 0, conflicting: 0 },
      paraphrase: { asked: 9, current: 7, stale: 0, conflicting: 2 },
      elliptical: { asked: 10, current: 10, stale: 0, conflicting: 0 },
      possessive: { asked: 16, current: 16, stale: 0, conflicting: 0 },
      upgrade: { asked: 22, current: 21, stale: 0, conflicting: 2 },
      upgradeUnstruck: { asked: 10, current: 10, stale: 0, conflicting: 2 },
      about: { asked: 35, current: 35, stale: 0, conflicting: 1 },
    });
  });

  it("counts skill uses, so the skills this conversation never ran show as never used", () => {
    expect(report.forgetting.skillsNeverUsed).toEqual(["invoice-check", "release-checklist"]);
  });
});
