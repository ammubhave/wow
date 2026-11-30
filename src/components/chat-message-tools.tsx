import {ChatMessage} from "@heroui-pro/react";
import {Button, Popover, TextArea} from "@heroui/react";
import {
  ChevronDownIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  ReplyIcon,
  Trash2Icon,
} from "lucide-react";
import {useEffect, useRef, useState} from "react";
import {cn} from "tailwind-variants";

import {IconButton} from "@/components/icon-button";
import {CHAT_TEXT_MAX_LENGTH} from "@/lib/chat-text";
import {isComposing} from "@/lib/ime";
import {m} from "@/paraglide/messages";
import type {ChatMessage as ChatMessageData} from "@/server/do/chat";
import {MENTION_PATTERN, mentionMarkdown, plainMentions} from "@/server/notifications";

/** Pin/unpin, and (on your own messages) edit and delete, for a message's hover bar. */
export function MessageActions({
  message,
  isMine,
  onReply,
  onPin,
  onEdit,
  onDelete,
}: {
  message: ChatMessageData;
  isMine: boolean;
  /** Missing where you can't post (an archived workspace). */
  onReply?: () => void;
  onPin: (pinned: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [isConfirming, setIsConfirming] = useState(false);
  return (
    <>
      {onReply && (
        <ChatMessage.Action
          aria-label={m.ca_chat_reply()}
          tooltip={m.ca_chat_reply()}
          onPress={onReply}>
          <ReplyIcon className="size-4 rtl:-scale-x-100" />
        </ChatMessage.Action>
      )}
      <ChatMessage.Action
        aria-label={message.pinned ? m.ca_chat_unpin_message() : m.ca_chat_pin_message()}
        tooltip={message.pinned ? m.ca_chat_unpin() : m.ca_chat_pin_tooltip()}
        onPress={() => onPin(!message.pinned)}>
        {message.pinned ? <PinOffIcon className="size-4" /> : <PinIcon className="size-4" />}
      </ChatMessage.Action>
      {isMine && (
        <>
          <ChatMessage.Action
            aria-label={m.ca_chat_edit_message()}
            tooltip={m.ca_chat_edit()}
            onPress={onEdit}>
            <PencilIcon className="size-4" />
          </ChatMessage.Action>
          <Popover isOpen={isConfirming} onOpenChange={setIsConfirming}>
            <ChatMessage.Action
              aria-label={m.ca_chat_delete_message()}
              tooltip={m.ca_chat_delete()}>
              <Trash2Icon className="size-4" />
            </ChatMessage.Action>
            <Popover.Content placement="top end">
              <Popover.Dialog
                aria-label={m.ca_chat_delete_message()}
                className="flex flex-col gap-2 p-3">
                <p className="text-sm">{m.ca_chat_delete_confirm()}</p>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onPress={() => setIsConfirming(false)}>
                    {m.ca_common_cancel()}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onPress={() => {
                      setIsConfirming(false);
                      onDelete();
                    }}>
                    {m.ca_chat_delete()}
                  </Button>
                </div>
              </Popover.Dialog>
            </Popover.Content>
          </Popover>
        </>
      )}
    </>
  );
}

/**
 * Editing a message in place. It's shown with its mentions as plain "@Name"; those still in the
 * text when you save become mentions again.
 */
export function MessageEditor({
  message,
  onSave,
  onCancel,
}: {
  message: ChatMessageData;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(() => plainMentions(message.text));
  // Opens focused with the caret at the end, ready to keep typing.
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const input = inputRef.current;
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }, []);
  /** The text as it would be saved: with each original mention whose "@Name" survived the edit. */
  const restoredText = () => {
    let restored = text.trim();
    for (const [, name, userId] of message.text.matchAll(MENTION_PATTERN)) {
      // A function, so "$&"-like text in a name is kept as is (not read as a replacement pattern).
      restored = restored.replace(`@${name}`, () => mentionMarkdown(name!, userId!));
    }
    return restored;
  };
  // Counted as saved (mentions as their markup), which is what the room limits.
  const length = restoredText().length;
  const isTooLong = length > CHAT_TEXT_MAX_LENGTH;
  const save = () => {
    const restored = restoredText();
    if (!restored || isTooLong) return;
    if (restored === message.text) onCancel();
    else onSave(restored);
  };
  return (
    <div className="flex flex-col gap-1">
      <TextArea
        aria-label={m.ca_chat_edit_message()}
        ref={inputRef}
        value={text}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (isComposing(event)) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.stopPropagation();
            save();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            onCancel();
          }
        }}
        className="min-h-16 text-sm"
      />
      {isTooLong && (
        <p className="text-danger text-xs" role="alert">
          {m.ca_chat_too_long({length, max: CHAT_TEXT_MAX_LENGTH})}
        </p>
      )}
      <p className="text-muted text-xs">
        {m.ca_chat_editor_hint()}
        <span className="ms-2 inline-flex gap-1">
          <Button size="sm" variant="ghost" className="h-6 px-2" onPress={onCancel}>
            {m.ca_common_cancel()}
          </Button>
          <Button size="sm" className="h-6 px-2" isDisabled={isTooLong} onPress={save}>
            {m.ca_common_save()}
          </Button>
        </span>
      </p>
    </div>
  );
}

/**
 * Above the chat: what's pinned (newest first). Collapsed it shows the latest pin; expanded, all of
 * them, each jumping to its message (when it's loaded) or unpinning.
 */
export function PinnedBar({
  pinned,
  onJump,
  onUnpin,
}: {
  pinned: ChatMessageData[];
  onJump: (id: string) => void;
  onUnpin: (id: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  if (pinned.length === 0) return null;
  const sorted = pinned.toSorted((a, b) => (b.pinned?.at ?? 0) - (a.pinned?.at ?? 0));
  const shown = isOpen ? sorted : sorted.slice(0, 1);
  return (
    <section
      aria-label={m.ca_chat_pinned_messages()}
      className="border-separator bg-surface-secondary/50 mx-2 mb-1 border px-2 py-1.5">
      <button
        type="button"
        className="text-muted flex w-full items-center gap-1 text-xs"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(open => !open)}>
        <PinIcon className="size-3" />
        {m.ca_chat_pinned_count({count: pinned.length})}
        {pinned.length > 1 && (
          <ChevronDownIcon className={cn("ms-auto size-3.5 transition", isOpen && "rotate-180")} />
        )}
      </button>
      <ul className={cn("flex flex-col", isOpen && "max-h-48 overflow-y-auto")}>
        {shown.map(message => (
          <li key={message.id} className="group/pin flex items-start gap-2 py-0.5">
            <button
              type="button"
              className="min-w-0 flex-1 text-start text-sm hover:underline"
              onClick={() => onJump(message.id)}>
              <span className="font-medium">{message.name}: </span>
              <span className="line-clamp-2">
                {plainMentions(message.text) ||
                  (message.images?.length ? m.ca_chat_an_image() : "")}
              </span>
            </button>
            <IconButton
              size="sm"
              variant="ghost"
              className="h-6 w-6 min-w-6 opacity-60 group-hover/pin:opacity-100"
              label={m.ca_chat_unpin_named({name: message.name})}
              onPress={() => onUnpin(message.id)}>
              <PinOffIcon className="size-3.5" />
            </IconButton>
          </li>
        ))}
      </ul>
    </section>
  );
}
