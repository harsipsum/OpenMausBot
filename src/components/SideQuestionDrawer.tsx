import { X } from "lucide-react";
import { useRef } from "react";
import { sideQuestionFromComposer } from "@/lib/composer-commands";
import { draftRevision } from "@/lib/drafts";
import { t } from "@/lib/i18n";
import { dismissSideChatError, openSideChat, refuseSideChat, useSideChat } from "@/state/side-chat";
import type { SideQuestionTarget } from "@/state/side-question";
import { useStoreDispatch } from "@/state/store-select";

/** The draft and its revision an error belongs to: the error shows until the person types or moves to another chat. */
const scopeOf = (draftId: string) => `${draftId}#${draftRevision(draftId)}`;

/** `/side`, `/btw` (or `/byb`) in a bot's chat, with or without text: a side chat opens on the right, a real thread of the
 * bot's with its tools, and any text is its first message. The command stays in the composer until the side chat is open.
 * Where no single bot holds the chat (a room) it is refused, and the text stays in the composer. */
export function useComposerSideQuestion({ target, phone, draftId, text, editText, stopDictation, focusComposer }: {
  target?: SideQuestionTarget;
  /** One column, no room beside the chat. */
  phone?: boolean;
  draftId: string;
  text: string;
  editText: (text: string) => void;
  stopDictation: () => void;
  focusComposer: () => void;
}) {
  const dispatch = useStoreDispatch();
  const question = sideQuestionFromComposer(text);
  const { opening } = useSideChat();
  const shown = useRef({ draftId, text });
  shown.current = { draftId, text };

  function submit() {
    if (question === null) return;
    stopDictation();
    const scope = scopeOf(draftId);
    if (!target) return refuseSideChat(t("sideChat.roomRefused"), scope);
    if (phone) return refuseSideChat(t("sideChat.phoneRefused"), scope);
    if (opening) return;
    void openSideChat({ ...target, text: question, dispatch, scope }).then((opened) => {
      // Cleared once open, and only when the person is still in this chat and has not typed since.
      if (opened && shown.current.draftId === draftId && shown.current.text === text && scopeOf(draftId) === scope) editText("");
    });
  }

  return { available: Boolean(target) && !phone, target, command: question !== null, submit, focusComposer };
}

/** Under the composer: why a side chat did not open, in the chat it was asked in. The side chat itself is in the thread panel on the right. */
export function SideQuestionDrawer({ draftId, onClosed }: { draftId: string; onClosed: () => void }) {
  const { error, errorScope } = useSideChat();
  if (!error || errorScope !== scopeOf(draftId)) return null;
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
