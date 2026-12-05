import { redactSecretsInText } from "../../shared/redact";
import { isPlaceId } from "../../shared/place-ids";
import { visibleMessages } from "./snapshot-navigation";
import type { AppState, Bot, Message, Task } from "./store";

/** Bumped whenever the stored shape changes: a snapshot of any other version is discarded unread. */
export const STARTUP_SNAPSHOT_VERSION = 1;
export const STARTUP_SNAPSHOT_KEY = "omb-startup-snapshot";
export const STARTUP_SNAPSHOT_MAX_BOTS = 200;
export const STARTUP_SNAPSHOT_MAX_TASKS = 12;
export const STARTUP_SNAPSHOT_MAX_MESSAGES = 30;
export const STARTUP_SNAPSHOT_MAX_TEXT = 4_000;
export const STARTUP_SNAPSHOT_MAX_BYTES = 256 * 1024;

/** Whose snapshot it is: the page's server (its origin and environment) and the person signed in to it. */
export interface StartupWho { origin: string; environmentId: string; person: string }

export interface StartupSnapshot {
  version: typeof STARTUP_SNAPSHOT_VERSION;
  who: StartupWho;
  savedAt: number;
  selectedId: string | null;
  sections: string[];
  bots: Bot[];
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

/** The person a session names; null for a session that names nobody, which keeps no snapshot. */
export function personOf(session: { kind: string; id?: string; email?: string; trust?: string } | null): string | null {
  if (session?.kind === "loopback") return session.trust === "service" ? null : "owner";
  if (session?.kind !== "session") return null;
  return session.email ? `email:${session.email.toLowerCase()}` : session.id ? `session:${session.id}` : null;
}

const sameWho = (a: StartupWho, b: StartupWho) => a.origin === b.origin && a.environmentId === b.environmentId && a.person === b.person;

/** Only a plain text line, scrubbed of anything that looks like a key or token; cards, files and asks stay out. */
function shownMessage(message: Message): Message | null {
  if (message.kind !== "text" || typeof message.text !== "string" || message.attachments?.length || message.media) return null;
  return { id: message.id, role: message.role, kind: "text", at: message.at, text: redactSecretsInText(message.text.slice(0, STARTUP_SNAPSHOT_MAX_TEXT)) } as Message;
}

function shownTask(task: Task): Task {
  return { threadId: task.threadId, title: task.title, createdAt: task.createdAt, updatedAt: task.updatedAt, lastThreadOrderAt: task.lastThreadOrderAt, pinned: task.pinned, projectId: task.projectId };
}

/** What the sidebar row and the chat draw: names, looks and the open conversation's last lines. Nothing a bot is set
 * up with (instructions, tools, paths, connections, allow-lists) and no state that would set off a read or a fetch. */
function shownBot(bot: Bot, open: boolean): Bot {
  const tasks = (bot.tasks ?? []).filter((task) => task.archivedAt === undefined && !task.routineRunId)
    .sort((a, b) => (b.lastThreadOrderAt ?? b.updatedAt ?? b.createdAt) - (a.lastThreadOrderAt ?? a.updatedAt ?? a.createdAt))
    .slice(0, STARTUP_SNAPSHOT_MAX_TASKS);
  const messages = open ? visibleMessages(bot).map(shownMessage).filter((message): message is Message => message !== null).slice(-STARTUP_SNAPSHOT_MAX_MESSAGES) : [];
  return {
    id: bot.id, threadId: bot.threadId, mainThreadId: bot.mainThreadId, name: bot.name, title: bot.title, description: "",
    color: bot.color, mascotExpression: bot.mascotExpression, mascotBody: bot.mascotBody, mascotFaceColor: bot.mascotFaceColor,
    mascotBodyColor: bot.mascotBodyColor, mascotMaterial: bot.mascotMaterial, avatarUrl: bot.avatarUrl?.startsWith("data:") ? null : bot.avatarUrl,
    avatarCrop: bot.avatarCrop, avatarZoom: bot.avatarZoom, avatarFocusX: bot.avatarFocusX, avatarFocusY: bot.avatarFocusY,
    pinned: bot.pinned, hidden: bot.hidden, section: bot.section, yourAccess: bot.yourAccess,
    notifications: bot.notifications, modelSelection: { instanceId: bot.modelSelection.instanceId, model: bot.modelSelection.model },
    unread: false, busy: false, hasMore: false, tasks: tasks.map(shownTask), messages,
  } as Bot;
}

/** The snapshot of a hydrated state, or null when there is nothing worth keeping. */
/** The store drawn from a startup snapshot: read-only (`provisional`) until live data replaces it, and never over live data. */
export function provisionalState(state: AppState, snapshot: StartupSnapshot): AppState {
  if (state.hydrated === true || state.bots.length > 0) return state;
  return { ...state, bots: snapshot.bots, sections: snapshot.sections, selectedId: snapshot.selectedId ?? state.selectedId, provisional: true };
}

export function startupSnapshotOf(state: Pick<AppState, "bots" | "selectedId" | "sections" | "hydrated">, who: StartupWho, now = Date.now()): StartupSnapshot | null {
  if (state.hydrated !== true) return null;
  const bots = state.bots.filter((bot) => !isPlaceId(bot.id)).slice(0, STARTUP_SNAPSHOT_MAX_BOTS);
  if (bots.length === 0) return null;
  const selectedId = bots.some((bot) => bot.id === state.selectedId) ? state.selectedId : null;
  return { version: STARTUP_SNAPSHOT_VERSION, who, savedAt: now, selectedId, sections: [...(state.sections ?? [])], bots: bots.map((bot) => shownBot(bot, bot.id === selectedId)) };
}

export function writeStartupSnapshot(storage: Storage, snapshot: StartupSnapshot): void {
  let text = JSON.stringify(snapshot);
  if (text.length > STARTUP_SNAPSHOT_MAX_BYTES) text = JSON.stringify({ ...snapshot, bots: snapshot.bots.map((bot) => ({ ...bot, messages: [] })) });
  try {
    if (text.length > STARTUP_SNAPSHOT_MAX_BYTES) storage.removeItem(STARTUP_SNAPSHOT_KEY);
    else storage.setItem(STARTUP_SNAPSHOT_KEY, text);
  } catch {
  }
}

export function forgetStartupSnapshot(storage: Storage): void {
  try {
    storage.removeItem(STARTUP_SNAPSHOT_KEY);
  } catch {
  }
}

function wellFormed(value: unknown): value is StartupSnapshot {
  const snapshot = value as Partial<StartupSnapshot> | null;
  return typeof snapshot === "object" && snapshot !== null && snapshot.version === STARTUP_SNAPSHOT_VERSION
    && typeof snapshot.who?.origin === "string" && typeof snapshot.who.environmentId === "string" && typeof snapshot.who.person === "string"
    && typeof snapshot.savedAt === "number" && Array.isArray(snapshot.sections) && Array.isArray(snapshot.bots)
    && snapshot.bots.every((bot) => typeof bot?.id === "string" && typeof bot.threadId === "string" && typeof bot.name === "string" && Array.isArray(bot.messages));
}

/** This server's and this person's snapshot. Any other version, a parse failure or a shape it does not expect deletes
 * it; another server's or person's is deleted too, so a shared computer never holds one person's lines for the next. */
export function readStartupSnapshot(storage: Storage, who: StartupWho): StartupSnapshot | null {
  let raw: string | null;
  try {
    raw = storage.getItem(STARTUP_SNAPSHOT_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  if (!wellFormed(parsed) || !sameWho(parsed.who, who)) {
    forgetStartupSnapshot(storage);
    return null;
  }
  return parsed;
}

/** What the snapshot needs from the page; tests hand in their own. */
export interface StartupSnapshotHost {
  storage: Storage | null;
  who: () => Promise<StartupWho | null>;
  /** Kept only while the place's `features.startupSnapshot` is on and Off the grid is off. */
  keeps: (state: AppState) => boolean;
  getState: () => AppState;
  subscribe: (listener: () => void) => () => void;
  paint: (snapshot: StartupSnapshot) => void;
  later: (run: () => void, ms: number) => () => void;
  onLeave: (run: () => void) => () => void;
}

export const STARTUP_SNAPSHOT_WRITE_MS = 5_000;

/** Paints the kept snapshot once its server and person are known, if the live snapshot has not landed first, then
 * keeps it current while the app is in use and as the page is left. */
export function runStartupSnapshot(host: StartupSnapshotHost): () => void {
  let stopped = false;
  let who: StartupWho | null = null;
  let cancelWrite = () => {};
  const write = () => {
    cancelWrite();
    cancelWrite = () => {};
    const state = host.getState();
    if (!who || !host.storage || state.hydrated !== true || !state.config) return;
    if (!host.keeps(state)) return forgetStartupSnapshot(host.storage);
    const snapshot = startupSnapshotOf(state, who);
    if (snapshot) writeStartupSnapshot(host.storage, snapshot);
  };
  let last: AppState | null = null;
  const changed = () => {
    const state = host.getState();
    if (!who || state === last || state.hydrated !== true) return;
    last = state;
    cancelWrite();
    cancelWrite = host.later(write, STARTUP_SNAPSHOT_WRITE_MS);
  };
  const unsubscribe = host.subscribe(changed);
  const stopLeave = host.onLeave(write);
  void host.who().then((known) => {
    if (stopped || !known || !host.storage) return;
    who = known;
    const state = host.getState();
    if (state.hydrated !== true && state.bots.length === 0) {
      const snapshot = readStartupSnapshot(host.storage, known);
      if (snapshot) host.paint(snapshot);
    }
    changed();
  }, () => {});
  return () => {
    stopped = true;
    cancelWrite();
    unsubscribe();
    stopLeave();
  };
}
