/** The side beside the chat holds one panel at a time. Besides the store's own panels (Computer, settings, inspector,
 * activity), these take it: a side chat or subagent thread, a file, a published app, the notifications list, or a page
 * opened in the chat's page pane. Whichever opens last keeps it. `closeSidePanels` (page-open.ts) claims the side for
 * one of them; each closes itself here when another one claims it. */
export type SidePanel = "thread" | "file" | "app" | "notifications" | "page";

type Listener = (opened: SidePanel | undefined, key: string | undefined) => void;
const listeners = new Set<Listener>();

/** `opened` takes the side and every other panel closes; with no `opened`, all of them close. `key` tells two of one kind
 * apart (two pages), so the older one closes too. */
export function claimSide(opened?: SidePanel, key?: string): void {
  // A copy: a listener may close a panel that stops listening as it unmounts.
  for (const listener of Array.from(listeners)) listener(opened, key);
}

/** Runs `close` when another panel claims the side: one of another kind, or of the same kind with another key. */
export function onSideClaimed(panel: SidePanel, close: () => void, key?: () => string | undefined): () => void {
  const listener: Listener = (opened, openedKey) => {
    if (opened !== panel || (key && openedKey !== key())) close();
  };
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
