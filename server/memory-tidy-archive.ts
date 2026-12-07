import { createHash } from "node:crypto";

import { isRetired, type MemoryEntryLine } from "./memory-entries.ts";
import { applyTidy, contradictionBudget, contradictionCandidates, contradictionPrompt, parseContradictionAnswer, planChanges, PROMPT_ENTRIES, type Contradiction, type TidyPlan } from "./memory-tidy.ts";
import { recordMemoryChange } from "./memory-journal.ts";
import { archiveFiles, writeMemoryTopic, type ArchiveFile } from "./workspace.ts";

/** Archived entries per contradiction check, beside MEMORY.md's newest; the rest wait for the next tidy-ups. */
export const ARCHIVE_CHECK_ENTRIES = 120;

export interface ArchiveTidyState {
  /** Per archive file: where the next check starts, counted in live archived entries. */
  cursors: Record<string, number>;
  /** Per archive file: the file and MEMORY.md as of the last sweep that reached its end with nothing deferred. */
  checked: Record<string, string>;
  /** Per archive file: MEMORY.md when the current sweep began; a sweep counts as complete only against that MEMORY.md. */
  sweeps: Record<string, string>;
  /** Per archive file: the archive as the last window left it; any other change restarts the sweep from its start. */
  expected: Record<string, string>;
}

export interface ArchiveTidyInput {
  today: string;
  files: readonly ArchiveFile[];
  state: ArchiveTidyState;
  memory: () => string;
  checksLeft: number;
  deadline: number;
  ask: (prompt: string, remainingMs: number) => Promise<string | null>;
  stopped: () => boolean;
  /** Runs `write` while no other memory write can start; what the archive holds after the save is read inside it, as a
   * Cloud Personal save can merge other writes in after the lock is released. */
  locked: <T>(write: () => T) => Promise<T>;
  save: (file: ArchiveFile, text: string, before: string) => void;
}

export interface ArchiveTidyReport {
  checks: number;
  deferredChecks: number;
  superseded: number;
  deferred: number;
  answered: boolean;
  stopped: boolean;
}

/** Strikes only archived entries: the first `archived` of `listed` come from the archive, the rest from MEMORY.md, whose own
 * check decides its entries. One MEMORY.md entry may win against several archived ones. */
export function archivePlan(pairs: readonly Contradiction[], listed: readonly MemoryEntryLine[], archived: number): TidyPlan {
  const budget = Math.max(1, contradictionBudget(archived));
  const touched = new Set<number>();
  const superseded: TidyPlan["superseded"] = [];
  let deferred = 0;
  for (const pair of pairs) {
    const [win, lose] = pair.keep === "a" ? [pair.a, pair.b] : [pair.b, pair.a];
    if (lose >= archived || touched.has(lose) || touched.has(win)) continue;
    if (superseded.length >= budget) {
      deferred += 1;
      continue;
    }
    superseded.push({ loser: listed[lose]!, winner: listed[win]!, ...(pair.remainder ? { remainder: pair.remainder } : {}) });
    touched.add(lose);
    if (win < archived) touched.add(win);
  }
  return { expired: [], duplicates: [], superseded, deferred };
}

export interface SavedArchiveTidy {
  archiveExpected?: Record<string, string>;
  archiveCursors?: Record<string, number>;
  archiveChecks?: Record<string, string>;
  archiveSweeps?: Record<string, string>;
}

/** Empty maps and zero cursors are left out, so an untouched archive leaves the saved state as it was. */
export function savedArchiveState(state: ArchiveTidyState): SavedArchiveTidy {
  const kept = <T>(entries: Array<[string, T]>) => (entries.length ? Object.fromEntries(entries) : undefined);
  return {
    archiveCursors: kept(Object.entries(state.cursors).filter(([, cursor]) => cursor > 0)),
    archiveChecks: kept(Object.entries(state.checked)),
    archiveSweeps: kept(Object.entries(state.sweeps).filter(([name]) => (state.cursors[name] ?? 0) > 0)),
    archiveExpected: kept(Object.entries(state.expected).filter(([name]) => (state.cursors[name] ?? 0) > 0)),
  };
}

export const NO_ARCHIVE_CHECK: ArchiveTidyReport = { checks: 0, deferredChecks: 0, superseded: 0, deferred: 0, answered: false, stopped: false };

/** One archive check per tidy-up, with its own time limit, so it never takes a topic file's slot. */
export const ARCHIVE_CHECKS_PER_TIDY = 1;

/** A tidy-up's archive check for one bot, from the state it saved last time; the state to save next. Every strike is
 * journaled as a tidy-up change, so it can be undone. */
export async function tidyArchiveOnce(botId: string, saved: SavedArchiveTidy | undefined, input: Pick<ArchiveTidyInput, "today" | "memory" | "ask" | "stopped" | "locked"> & { timeoutMs: number }): Promise<{ report: ArchiveTidyReport; saved: SavedArchiveTidy }> {
  const state: ArchiveTidyState = { cursors: { ...saved?.archiveCursors }, checked: { ...saved?.archiveChecks }, sweeps: { ...saved?.archiveSweeps }, expected: { ...saved?.archiveExpected } };
  const save = (file: ArchiveFile, text: string, before: string) => {
    writeMemoryTopic(botId, file.name, text);
    recordMemoryChange(botId, { path: `memory/${file.name}`, actor: "upkeep", via: "tidy", before, after: file.read() });
  };
  const report = await tidyArchive({ ...input, files: archiveFiles(botId), save, state, checksLeft: ARCHIVE_CHECKS_PER_TIDY, deadline: Date.now() + input.timeoutMs });
  return { report, saved: savedArchiveState(state) };
}

const fingerprint = (name: string, archive: string, memory: string) => createHash("sha256").update(`${name}\0${archive}\0${memory}`).digest("base64url");

/** The contradiction check for archived entries, a window at a time, each against MEMORY.md's newest entries. A window with
 * a contradiction over the budget is checked again next time. */
export async function tidyArchive(input: ArchiveTidyInput): Promise<ArchiveTidyReport> {
  const { today, state } = input;
  const report: ArchiveTidyReport = { checks: 0, deferredChecks: 0, superseded: 0, deferred: 0, answered: false, stopped: false };
  for (const file of input.files) {
    const before = file.read();
    if (before === null) continue;
    const memory = input.memory();
    const archived = contradictionCandidates(before, today).filter((entry) => !isRetired(entry));
    const notebook = contradictionCandidates(memory, today);
    const saved = state.cursors[file.name] ?? 0;
    const cursor = saved > 0 && state.expected[file.name] !== fingerprint(file.name, before, "") ? 0 : saved;
    if (cursor !== saved) state.cursors[file.name] = 0;
    if (!archived.length || archived.length + notebook.length < 2 || (cursor === 0 && state.checked[file.name] === fingerprint(file.name, before, memory))) continue;
    const remaining = input.deadline - Date.now();
    if (report.checks >= input.checksLeft || remaining <= 0) {
      report.deferredChecks++;
      continue;
    }
    report.checks++;
    const start = cursor < archived.length ? cursor : 0;
    if (start === 0) state.sweeps[file.name] = fingerprint("", "", memory);
    const window = archived.slice(start, start + ARCHIVE_CHECK_ENTRIES);
    const listed = [...window, ...notebook.slice(-(PROMPT_ENTRIES - window.length))];
    const answer = await input.ask(contradictionPrompt(listed), remaining);
    if (input.stopped()) return { ...report, stopped: true };
    if (answer === null || file.read() !== before || input.memory() !== memory) {
      report.deferredChecks++;
      continue;
    }
    report.answered = true;
    const pairs = parseContradictionAnswer(answer, listed.length);
    if (pairs === null) {
      report.deferredChecks++;
      continue;
    }
    const plan = archivePlan(pairs, listed, window.length);
    let after = before;
    if (planChanges(plan)) {
      const text = applyTidy(before, plan, today).text;
      const saved = await input.locked(() => {
        if (file.read() !== before || input.memory() !== memory) return null;
        input.save(file, text, before);
        return file.read();
      });
      if (saved === null) {
        report.deferredChecks++;
        continue;
      }
      after = saved;
      report.superseded += plan.superseded.length;
    }
    report.deferred += plan.deferred;
    if (plan.deferred) continue;
    const gone = plan.superseded.filter((entry) => !entry.remainder).length;
    const next = start + window.length - gone;
    state.cursors[file.name] = next >= archived.length - gone ? 0 : next;
    state.expected[file.name] = fingerprint(file.name, after, "");
    if (state.cursors[file.name] === 0 && state.sweeps[file.name] === fingerprint("", "", memory)) state.checked[file.name] = fingerprint(file.name, after, memory);
  }
  return report;
}
