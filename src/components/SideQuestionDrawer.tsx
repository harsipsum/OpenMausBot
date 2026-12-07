import { X } from "lucide-react";
import { sideQuestionFromComposer } from "@/lib/composer-commands";
import { t } from "@/lib/i18n";
import { dismissSideChatError, openSideChat, refuseSideChat, useSideChat } from "@/state/side-chat";
import type { SideQuestionTarget } from "@/state/side-question";
import { useStoreDispatch } from "@/state/store-select";

/** `/side`, `/btw` (or `/byb`) in a bot's chat, with or without text: a side chat opens on the right, a real thread of the
 * bot's with its tools, and any text is its first message. Where no single bot holds the chat (a room) it is refused, and the
 * text stays in the composer. */
export function useComposerSideQuestion({ target, phone, text, editText, stopDictation, focusComposer }: {
  target?: SideQuestionTarget;
  /** One column, no room beside the chat. */
  phone?: boolean;
  text: string;
  editText: (text: string) => void;
  stopDictation: () => void;
  focusComposer: () => void;
}) {
  const dispatch = useStoreDispatch();
  const question = sideQuestionFromComposer(text);
  const { opening } = useSideChat();

  function submit() {
    if (question === null) return;
    stopDictation();
    if (!target) return refuseSideChat(t("sideChat.roomRefused"));
    if (phone) return refuseSideChat(t("sideChat.phoneRefused"));
    if (opening) return;
    editText("");
    void openSideChat({ ...target, text: question, dispatch }).then((opened) => {
      // Not opened: the command comes back so nothing typed is lost.
      if (!opened) editText(text);
    });
  }

  return { available: Boolean(target) && !phone, target, command: question !== null, submit, focusComposer };
}

/** Under the composer: why a side chat did not open. The side chat itself is in the thread panel on the right. */
export function SideQuestionDrawer({ onClosed }: { target?: SideQuestionTarget; onClosed: () => void }) {
  const { error } = useSideChat();
  if (!error) return null;
  return (
    <div role="alert" data-side-chat-error="" className="mb-2 flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[13px] text-danger">
      <span className="min-w-0 flex-1">{error}</span>
      <button type="button" className="ui-icon-button shrink-0" aria-label={t("sideChat.dismiss")} title={t("sideChat.dismiss")}
        onClick={() => { dismissSideChatError(); onClosed(); }}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
