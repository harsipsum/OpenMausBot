import { useEffect, useRef } from "react";

import { claimSide, onSideClaimed } from "@/lib/side-panels";
import type { Action } from "@/state/store";

export interface SidePanelsOpen {
  /** The side chat or subagent thread shown beside the chat, if any. */
  threadId: string | null;
  notificationsOpen: boolean;
  /** A pinned notifications list is a rail of its own and shares the side with anything. */
  notificationsPinned: boolean;
}

/** The store's side panels in the one-panel rule (lib/side-panels): a thread or the notifications list opening beside
 * the chat closes whatever had that side, and closes itself when a file, an app, a page or the other one opens. */
export function useOneSidePanel(open: SidePanelsOpen, dispatch: (action: Action) => void): void {
  const now = useRef(open);
  now.current = open;
  useEffect(() => { if (open.threadId) claimSide("thread"); }, [open.threadId]);
  useEffect(() => { if (open.notificationsOpen && !open.notificationsPinned) claimSide("notifications"); }, [open.notificationsOpen, open.notificationsPinned]);
  useEffect(() => {
    const offs = [
      onSideClaimed("thread", () => { if (now.current.threadId) dispatch({ type: "closeForkPanel" }); }),
      onSideClaimed("notifications", () => { if (now.current.notificationsOpen && !now.current.notificationsPinned) dispatch({ type: "toggleNotifications", open: false }); }),
    ];
    return () => { for (const off of offs) off(); };
  }, [dispatch]);
}
