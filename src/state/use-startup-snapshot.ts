import { useEffect } from "react";
import { serverFetch } from "@/lib/relay-server";
import { readSessionState } from "@/lib/session";
import { offTheGrid } from "@/lib/usage-data";
import { personOf, runStartupSnapshot, type StartupWho } from "./startup-snapshot";
import type { Action, AppState } from "./store";

/** config.json `features.startupSnapshot`: paint the last roster and open conversation before the server answers. Off unless true. */
export const startupSnapshotOn = (config: AppState["config"]): boolean =>
  (config?.features as { startupSnapshot?: unknown } | undefined)?.startupSnapshot === true;

function pageStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

async function pageWho(): Promise<StartupWho | null> {
  const [session, descriptor] = await Promise.all([
    readSessionState(),
    serverFetch("/.well-known/openmausbot/environment").then((res) => res.json() as Promise<{ environmentId?: unknown }>),
  ]);
  const person = personOf(session);
  return person && typeof descriptor.environmentId === "string" ? { origin: location.origin, environmentId: descriptor.environmentId, person } : null;
}

export function useStartupSnapshot(store: { getState: () => AppState; subscribe: (listener: () => void) => () => void }, dispatch: (action: Action) => void): void {
  useEffect(() => runStartupSnapshot({
    storage: pageStorage(),
    who: pageWho,
    keeps: (state) => startupSnapshotOn(state.config) && !offTheGrid(),
    getState: store.getState,
    subscribe: store.subscribe,
    paint: (snapshot) => dispatch({ type: "startupSnapshot", snapshot }),
    later: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    onLeave: (run) => {
      const hidden = () => {
        if (document.visibilityState === "hidden") run();
      };
      addEventListener("pagehide", run);
      document.addEventListener("visibilitychange", hidden);
      return () => {
        removeEventListener("pagehide", run);
        document.removeEventListener("visibilitychange", hidden);
      };
    },
  }), [store, dispatch]);
}
