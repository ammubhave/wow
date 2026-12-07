import {
  ChatAttachment,
  ChatAttachmentGroup,
  ChatAttachmentInput,
  ChatConversation,
  ChatLoader,
  ChatMessage,
  EmptyState,
  PromptInput,
  TextShimmer,
  useChatConversation,
  usePromptInputTokens,
} from "@heroui-pro/react";
import {Avatar, Button, Menu, Spinner} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {useQuery} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import {ArrowDownIcon, MessagesSquareIcon, PinIcon, ReplyIcon, XIcon} from "lucide-react";
import {useEffect, useEffectEvent, useRef, useState} from "react";
import {TokenFieldValue} from "react-aria-components/TokenField";
import {flushSync} from "react-dom";
// react-use-websocket is CommonJS-only; its named exports interop reliably (see use-websocket.ts).
import {ReadyState} from "react-use-websocket/dist/lib/constants";
import {toast} from "sonner";
import {cn} from "tailwind-variants";

import {IconButton, IconTooltip} from "@/components/icon-button";
import {AwardBadges} from "@/features/awards/awards-provider";
import {usePresences} from "@/features/presences/presences";
import {PuzzleVoiceStrip} from "@/features/voice/voice-ui";
import {useWorkspace} from "@/hooks/use-workspace";
import {describeChatMessage, track} from "@/lib/analytics";
import {apiSocketUrl, apiUrl} from "@/lib/api-endpoint";
import {ARRIVE_FROM_BOTTOM, useMountedAt} from "@/lib/arrivals";
import {authClient} from "@/lib/auth-client";
import {isExpired, loadOutbox, type Outgoing, outboxKey, saveOutbox} from "@/lib/chat-outbox";
import {CHAT_TEXT_MAX_LENGTH} from "@/lib/chat-text";
import {intlLocale} from "@/lib/direction";
import {orpc} from "@/lib/orpc";
import {uploadImage} from "@/lib/upload-image";
import {useWebSocket} from "@/lib/use-websocket";
import {m} from "@/paraglide/messages";
import type {
  ChatMessage as ChatMessageData,
  ChatRefusal,
  ChatRoomReceivedMessage,
  ChatRoomSentMessage,
  ReplyQuote,
} from "@/server/do/chat";
import {mentionMarkdown, plainMentions} from "@/server/notifications";
import {VOICE_LOBBY} from "@/server/voice";

import {MessageActions, MessageEditor, PinnedBar} from "./chat-message-tools";
import {EggoText} from "./eggo";
import {ImageLightbox} from "./image-lightbox";
import {LazyMarkdown} from "./lazy-markdown";
import {Optional} from "./optional";
import {ReactionPicker, Reactions} from "./reactions";
import {userAvatarSrc, userInitials} from "./user-hover-card";

const EGGO = "Eggö";

/** Scrolling back: older messages load once you're within this of the top. */
const LOAD_OLDER_WITHIN_PX = 400;

/** Scrolls to a message that's here and focuses it (which highlights it). */
function showMessage(id: string) {
  const element = document.getElementById(`chat-message-${id}`);
  element?.scrollIntoView({behavior: "smooth", block: "center"});
  element?.focus({preventScroll: true});
}

/**
 * HeroUI's button back to the newest message (shown while you're scrolled up). When others'
 * messages arrive while you're up there, it says how many: "3 new messages ↓".
 */
function ScrollToNewest({messages, me}: {messages: ChatMessageData[]; me: string | undefined}) {
  const {isAtBottom, scrollToBottom} = useChatConversation();
  const newestId = messages.at(-1)?.id ?? "";
  // The newest message you'd seen: the latest one while you were at the bottom.
  const [seenId, setSeenId] = useState(newestId);
  if (isAtBottom && seenId !== newestId) setSeenId(newestId);
  const unseen = isAtBottom
    ? 0
    : messages.filter(msg => msg.id > seenId && msg.userId !== me && !msg.deleted).length;
  if (unseen === 0) {
    return (
      <ChatConversation.ScrollButton
        aria-label={m.ca_chat_scroll_newest()}
        tooltip={m.ca_chat_scroll_newest()}
      />
    );
  }
  return (
    <div className="chat-conversation__scroll-button-container">
      <Button
        size="sm"
        className="chat-conversation__scroll-button animate-in fade-in zoom-in-95 rounded-full duration-150 motion-reduce:animate-none"
        onPress={() => scrollToBottom()}>
        {m.ca_chat_new_messages({count: unseen})}
        <ArrowDownIcon />
      </Button>
    </div>
  );
}

/** On a reply: who and what it replies to. Pressing it goes to that message, if it's loaded. */
function ReplyQuoteLine({quote}: {quote: ReplyQuote}) {
  return (
    <button
      type="button"
      onClick={() => showMessage(quote.id)}
      className="border-separator hover:border-accent text-muted -mb-0.5 flex max-w-full min-w-0 cursor-pointer items-center gap-1 border-s-2 ps-2 text-start text-xs transition-colors">
      <bdi className="text-foreground shrink-0 font-medium">{quote.name}</bdi>
      <span className="min-w-0 truncate">{quote.text}</span>
    </button>
  );
}

/** Consecutive messages from one sender within this window are grouped under one header. */
const GROUP_WINDOW_MS = 60 * 1000;

function formatTime(date: Date) {
  return date.toLocaleString(intlLocale(), {weekday: "short", hour: "2-digit", minute: "2-digit"});
}

type PendingImage = {key: string; file: File; src: string};

const MAX_IMAGES = 10;
// Matches the server's limit; bigger images are scaled down and re-encoded before upload.
const IMAGE_LIMITS = {maxBytes: 5 * 1024 * 1024, maxSide: 2560};

/** While you type, say so at most this often; someone's "typing" lapses this long after their last. */
const TYPING_PING_MS = 3000;
const TYPING_TTL_MS = 6000;

/** "Priya is typing", "Priya and Diego are typing", "Priya, Diego and 2 others are typing". */
function typingText(names: string[]) {
  if (names.length === 1) return m.ca_chat_typing_one({name: names[0]!});
  if (names.length <= 3) {
    return m.ca_chat_typing_few({names: names.slice(0, -1).join(", "), last: names.at(-1)!});
  }
  return m.ca_chat_typing_many({names: names.slice(0, 2).join(", "), count: names.length - 2});
}

/** Who else is typing, just above the composer (its space is kept, so nothing jumps). */
function TypingIndicator({names}: {names: string[]}) {
  const text = names.length > 0 ? typingText(names) : "";
  return (
    <div className="text-muted flex h-5 items-center gap-1.5 px-3 text-xs" aria-live="polite">
      {text && (
        <>
          <ChatLoader.Dots size="sm" label={text} />
          <span className="min-w-0 truncate" aria-hidden>
            {text}…
          </span>
        </>
      )}
    </div>
  );
}

function startsGroup(messages: ChatMessageData[], idx: number) {
  const message = messages[idx]!;
  const previous = messages[idx - 1];
  return (
    !previous ||
    previous.name !== message.name ||
    message.timestamp - previous.timestamp > GROUP_WINDOW_MS
  );
}

/** Why the room refused a message, for its sender. */
function refusalText(reason: ChatRefusal) {
  switch (reason) {
    case "tooLong":
      return m.ca_chat_refused_too_long({max: CHAT_TEXT_MAX_LENGTH});
    case "readOnly":
      return m.ca_chat_refused_read_only();
    default:
      return m.ca_chat_refused_invalid();
  }
}

/** Inserts or replaces a message, keeping the list in id (= sent) order. */
function upsertMessage(messages: ChatMessageData[], message: ChatMessageData) {
  if (messages.some(msg => msg.id === message.id)) {
    return messages.map(msg => (msg.id === message.id ? message : msg));
  }
  const at = messages.findIndex(msg => msg.id > message.id);
  return at === -1 ? [...messages, message] : messages.toSpliced(at, 0, message);
}

/** Whether the chat's connection has been down for more than a brief blip. */
function useIsOffline(readyState: ReadyState) {
  const isOpen = readyState === ReadyState.OPEN;
  const [isOffline, setIsOffline] = useState(false);
  useEffect(() => {
    if (isOpen) return undefined;
    const timer = setTimeout(() => setIsOffline(true), 1500);
    // Open again.
    return () => {
      clearTimeout(timer);
      setIsOffline(false);
    };
  }, [isOpen]);
  return isOffline;
}

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const EMOJI_ONLY =
  /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200d|\ufe0f|\u20e3|\s)+$/u;

/** A message of just a few emoji (no text), which shows big. */
function isEmojiOnly(text: string) {
  const trimmed = text.trim();
  if (!trimmed || !EMOJI_ONLY.test(trimmed) || !EMOJI.test(trimmed)) return false;
  const emoji = [...new Intl.Segmenter().segment(trimmed)].filter(s => s.segment.trim()).length;
  return emoji <= 5;
}

/** Someone who can be @mentioned (a workspace member). */
type Member = {id: string; name: string; email: string; image: string | null};

/**
 * A chat: a puzzle's (with that puzzle's call), or, without `puzzleId`, the team's chat on the
 * blackboard (with the lobby call).
 */
/**
 * Keeps the chat on its newest message when the room above it changes: people's chips arriving in
 * the strip just after the page opens, or the pinned bar appearing, shrink the conversation's box.
 * HeroUI's conversation follows new messages but not its own box shrinking, which left the newest
 * messages out of view. If you were reading at the bottom, you stay there; if you'd scrolled up,
 * your place is left alone.
 */
function useStayAtNewest(rootRef: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const log = rootRef.current?.querySelector<HTMLElement>('[data-slot="chat-conversation"]');
    if (!log || typeof ResizeObserver === "undefined") return undefined;
    // Within a line of the bottom counts as at the bottom.
    const isAtBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 24;
    const reading = {atBottom: true};
    const onScroll = () => {
      reading.atBottom = isAtBottom();
    };
    // A box getting smaller doesn't scroll, so `reading.atBottom` still says where you were.
    const observer = new ResizeObserver(() => {
      if (reading.atBottom && !isAtBottom()) log.scrollTop = log.scrollHeight;
    });
    log.addEventListener("scroll", onScroll, {passive: true});
    observer.observe(log);
    return () => {
      log.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [rootRef]);
}

export function Chat({puzzleId}: {puzzleId?: string}) {
  const {workspaceSlug} = useParams({from: "/_workspace/$workspaceSlug"});
  const isArchived = useWorkspace().archivedAt !== null;
  const chatPath = puzzleId ? `/api/chat/${puzzleId}` : `/api/workspaces/${workspaceSlug}/chat`;
  const imageUrl = (id: string) => apiUrl(`${chatPath}/images/${id}`);
  // null until the room's snapshot arrives.
  const [messages, setMessages] = useState<ChatMessageData[] | null>(null);
  // The composer's text with @mention tokens (each carries the member it refers to).
  const tokens = usePromptInputTokens<Member>({triggers: ["@"]});
  const input = tokens.value.toString();
  const clearInput = () => tokens.setValue(new TokenFieldValue<Member>([]));
  /** The message as sent: text, with mentions as markdown links the room can find. */
  const outgoingText = () =>
    tokens.value.segments
      .map(segment =>
        segment.type === "token" && segment.value
          ? mentionMarkdown(segment.value.name, segment.value.id)
          : segment.text
      )
      .join("");
  const {data: memberList} = useQuery(
    orpc.workspaces.members.list.queryOptions({input: {workspaceSlug}})
  );
  const mentionable = (memberList?.members ?? [])
    .map(member => member.user)
    .filter(user => user.name.toLowerCase().includes(tokens.query.toLowerCase()))
    .slice(0, 8);
  const pickTopSuggestion = (event: React.KeyboardEvent) => {
    const top = mentionable[0];
    const highlighted =
      event.target instanceof HTMLElement && event.target.getAttribute("aria-activedescendant");
    if (
      (event.key === "Enter" || event.key === "Tab") &&
      !event.shiftKey &&
      tokens.isOpen &&
      top &&
      !highlighted
    ) {
      event.preventDefault();
      event.stopPropagation();
      tokens.insertToken(`@${top.name}`, {value: top});
    }
  };
  const [images, setImages] = useState<PendingImage[]>([]);
  // Every pinned message (some may be older than the loaded ones), and the one being edited.
  const [pinned, setPinned] = useState<ChatMessageData[]>([]);
  // Scrolling back: whether the room has older messages than the ones here, and whether a page of
  // them is on its way.
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // A page asked for and not yet here (scroll events come faster than renders).
  const requestingOlder = useRef(false);
  // A pinned message that isn't loaded yet: older pages load until it is, then it's shown.
  const pendingJump = useRef<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // The message your next one replies to (chosen with Reply on it), quoted above the composer.
  const [replyingTo, setReplyingTo] = useState<ReplyQuote | null>(null);
  const startReply = (message: ChatMessageData) => {
    const text = plainMentions(message.text).replaceAll(/\s+/g, " ").trim();
    setReplyingTo({
      id: message.id,
      name: message.name,
      text: text || (message.images?.length ? m.ca_chat_reply_image() : ""),
    });
    // Straight to typing the reply.
    requestAnimationFrame(() =>
      rootRef.current
        ?.querySelector<HTMLElement>(".react-aria-TokenField [contenteditable]")
        ?.focus()
    );
  };
  const me = authClient.useSession().data?.user.id;
  const [isUploading, setIsUploading] = useState(false);
  const mountedAt = useMountedAt();
  // Who else is typing, and until when (they keep saying so while they type).
  const [typists, setTypists] = useState<Record<string, {name: string; until: number}>>({});
  // Messages sent and not yet confirmed (see Outgoing), kept per account (none until it's known).
  // The socket handlers read the ref.
  const storageKey = me === undefined ? null : outboxKey(me, chatPath);
  const [outbox, setOutboxState] = useState<Outgoing[]>(() =>
    typeof window === "undefined" || storageKey === null ? [] : loadOutbox(storageKey)
  );
  const outboxRef = useRef(outbox);
  // Saved as a change (another tab on this chat saves its own outbox alongside: see mergeOutbox).
  const setOutbox = (update: (current: Outgoing[]) => Outgoing[]) => {
    const previous = outboxRef.current;
    const next = update(previous);
    outboxRef.current = next;
    if (storageKey !== null) saveOutbox(storageKey, previous, next);
    setOutboxState(next);
  };

  // Previews are blob: URLs; release whatever is still pending when the chat closes.
  const releaseImages = useEffectEvent(() =>
    images.forEach(image => URL.revokeObjectURL(image.src))
  );
  useEffect(() => () => releaseImages(), []);

  const addImages = (files: File[]) => {
    const added = files
      .filter(file => file.type.startsWith("image/"))
      .map(file => ({key: crypto.randomUUID(), file, src: URL.createObjectURL(file)}));
    setImages(current => {
      const next = [...current, ...added];
      next.slice(MAX_IMAGES).forEach(image => URL.revokeObjectURL(image.src));
      return next.slice(0, MAX_IMAGES);
    });
  };
  const removeImage = (key: string) =>
    setImages(current => {
      const removed = current.find(image => image.key === key);
      if (removed) URL.revokeObjectURL(removed.src);
      return current.filter(image => image.key !== key);
    });

  // Reconnects when the workspace is archived or unarchived: the room decides on connecting
  // whether this connection may post.
  const {sendJsonMessage, readyState, getWebSocket} = useWebSocket<ChatRoomReceivedMessage>(
    apiSocketUrl(isArchived ? `${chatPath}?archived` : chatPath),
    {
      share: false,
      shouldReconnect: () => true,
      // Notices a dead connection (a laptop that slept, a changed network), so the offline banner
      // shows and it reconnects, rather than seeming connected while nothing arrives.
      keepAlive: true,
      // Nothing reads `lastMessage`; skip storing it (messages are kept in `messages` above).
      filter: () => false,
      onMessage: event => {
        const message: ChatRoomReceivedMessage = JSON.parse(event.data);
        if (message.type === "typing") {
          const {userId, name} = message;
          setTypists(current => ({
            ...current,
            [userId]: {name, until: Date.now() + TYPING_TTL_MS},
          }));
          return;
        }
        if (message.type === "message" && message.isNew && message.message.userId) {
          // Their new message is here: they're done typing it. (Reactions, edits and pins to their
          // older messages also arrive as "message", but say nothing about typing.)
          const {userId} = message.message;
          setTypists(current =>
            Object.fromEntries(Object.entries(current).filter(([id]) => id !== userId))
          );
        }
        if (message.type === "refused") {
          const {nonce, messageId, reason} = message;
          if (nonce !== undefined) {
            // Kept, saying why, until discarded; never sent again.
            setOutbox(current =>
              current.map(o => (o.nonce === nonce ? {...o, refused: reason} : o))
            );
          } else if (messageId !== undefined) {
            toast.error(m.ca_chat_edit_refused({reason: refusalText(reason)}));
          }
          return;
        }
        if (message.type === "snapshot") {
          const newest = message.messages;
          // (Re)connected: what's in the snapshot made it; the rest is sent (again), unless it's
          // too old to be sure the room would know it posted already (see isExpired).
          const arrived = new Set(newest.flatMap(msg => (msg.nonce ? [msg.nonce] : [])));
          setOutbox(current => current.filter(o => !arrived.has(o.nonce) && !isExpired(o)));
          for (const outgoing of outboxRef.current) if (!outgoing.refused) transmit(outgoing);
          setPinned(message.pinned ?? []);
          requestingOlder.current = false;
          setMessages(prev => {
            // A reconnect: keep the older messages already loaded when they join up with the
            // snapshot (no gap between them), so scrolling back isn't lost.
            const first = newest[0];
            if (!prev || !first || !prev.some(msg => msg.id === first.id)) {
              setHasOlder(message.hasMore);
              return newest;
            }
            return [...prev.filter(msg => msg.id < first.id), ...newest];
          });
          setLoadingOlder(false);
        } else if (message.type === "history") {
          requestingOlder.current = false;
          // Shown above what's here: keep the view where it was (measured from the bottom, which
          // doesn't move), rather than jumping to the top of the new page.
          const log = conversation();
          const fromBottom = log && log.scrollHeight - log.scrollTop;
          flushSync(() => {
            setMessages(prev => {
              const have = new Set(prev?.map(msg => msg.id));
              return [...message.messages.filter(msg => !have.has(msg.id)), ...(prev ?? [])];
            });
            setHasOlder(message.hasMore);
            setLoadingOlder(false);
          });
          if (log && fromBottom !== null) log.scrollTop = log.scrollHeight - fromBottom;
          const oldest = message.messages[0];
          const wanted = pendingJump.current;
          if (wanted) {
            // Looking for a pinned message: show it once it's here, or keep going back.
            if (document.getElementById(`chat-message-${wanted}`)) {
              pendingJump.current = null;
              showMessage(wanted);
            } else if (message.hasMore && oldest) {
              requestOlder(oldest.id);
            } else {
              pendingJump.current = null;
              toast(m.ca_chat_message_not_found());
            }
          } else if (message.hasMore && oldest && log && log.scrollTop < LOAD_OLDER_WITHIN_PX) {
            // Still near the top (a short page, or a fast scroll): the next one.
            requestOlder(oldest.id);
          }
        } else if (message.type === "message") {
          const updated = message.message;
          const {nonce} = updated;
          if (nonce && outboxRef.current.some(o => o.nonce === nonce)) {
            setOutbox(current => current.filter(o => o.nonce !== nonce));
          }
          setPinned(prev =>
            updated.pinned
              ? [...prev.filter(msg => msg.id !== updated.id), updated]
              : prev.filter(msg => msg.id !== updated.id)
          );
          setMessages(prev => {
            if (!prev) return [updated];
            // A reaction, edit or unpin of a message older than the ones loaded: it shows up
            // when scrolling back (shown now, it would sit out of place, among the newest).
            const oldest = prev[0];
            const isLoaded = prev.some(msg => msg.id === updated.id);
            if (!isLoaded && !message.isNew && oldest && updated.id < oldest.id) return prev;
            return upsertMessage(prev, updated);
          });
        }
      },
    }
  );

  const isOffline = useIsOffline(readyState);

  /**
   * Sends a message (again) if the socket is open. Never queued by the socket: the outbox resends
   * on reconnecting, and the socket's own queue would send it a second time.
   */
  const transmit = (outgoing: Outgoing) => {
    const {nonce, text} = outgoing;
    const message: ChatRoomSentMessage = {type: "send", text, nonce};
    if (outgoing.images) message.images = outgoing.images;
    if (outgoing.replyTo) message.replyTo = outgoing.replyTo.id;
    sendJsonMessage(message, false);
  };
  // Signed in as someone (else) since: their outbox, sent now if connected (nonces keep anything
  // already here from posting twice).
  const loadOutboxFor = useEffectEvent((key: string | null) => {
    const loaded = key === null ? [] : loadOutbox(key);
    outboxRef.current = loaded;
    setOutboxState(loaded);
    if (readyState === ReadyState.OPEN) for (const outgoing of loaded) transmit(outgoing);
  });
  const loadedKey = useRef(storageKey);
  useEffect(() => {
    if (loadedKey.current === storageKey) return;
    loadedKey.current = storageKey;
    loadOutboxFor(storageKey);
  }, [storageKey]);

  /**
   * A new message: kept in the outbox until the room confirms it. `replyTo` is the reply target
   * as it was when Send was pressed. Posting can come after an upload, from the render that
   * started it, so whether the socket is open is asked of the socket itself: a reconnect during
   * the upload resent the outbox without this message, and only sending it now gets it there.
   */
  const post = (text: string, imageIds: string[] | undefined, replyTo: ReplyQuote | null) => {
    const outgoing: Outgoing = {
      nonce: crypto.randomUUID(),
      text,
      images: imageIds,
      sentAt: Date.now(),
      ...(replyTo && {replyTo}),
    };
    setOutbox(current => [...current, outgoing]);
    if (getWebSocket()?.readyState === ReadyState.OPEN) transmit(outgoing);
    trackChat({type: "send", text, images: imageIds}, puzzleId ? "puzzle" : "team");
    // The next thing you type gets announced right away.
    lastTypingPingRef.current = 0;
  };

  const send = (message: ChatRoomSentMessage) => {
    sendJsonMessage(message);
    trackChat(message, puzzleId ? "puzzle" : "team");
    // The next thing you type gets announced right away.
    if (message.type === "send") lastTypingPingRef.current = 0;
  };

  // While you're composing, let the others know (every few seconds, not every keystroke).
  const lastTypingPingRef = useRef(0);
  useEffect(() => {
    if (!input.trim()) return;
    const now = Date.now();
    if (now - lastTypingPingRef.current < TYPING_PING_MS) return;
    lastTypingPingRef.current = now;
    // Not queued while disconnected: a stale "typing" sent on reconnect would be wrong.
    sendJsonMessage({type: "typing"} satisfies ChatRoomSentMessage, false);
  }, [input, sendJsonMessage]);

  // Drop people who've stopped typing.
  const anyoneTyping = Object.keys(typists).length > 0;
  useEffect(() => {
    if (!anyoneTyping) return undefined;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTypists(current =>
        Object.fromEntries(Object.entries(current).filter(([, typist]) => typist.until > now))
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [anyoneTyping]);

  // The composer as it is now, for putting back a message whose images failed to upload.
  const tokensValueRef = useRef(tokens.value);
  useEffect(() => {
    tokensValueRef.current = tokens.value;
  }, [tokens.value]);

  // Counted as sent (mentions as their markup), which is what the room limits.
  const sendLength = outgoingText().length;
  const isTooLong = sendLength > CHAT_TEXT_MAX_LENGTH;

  const handleSend = async () => {
    if (isUploading || isTooLong || (!input.trim() && images.length === 0)) return;
    const text = outgoingText();
    // What it replies to is settled now; a reply chosen while its images upload is the next one's.
    const replyTo = replyingTo;
    setReplyingTo(null);
    if (images.length === 0) {
      post(text, undefined, replyTo);
      clearInput();
      return;
    }
    // Taken out of the composer now, so anything typed or attached while they upload stays for
    // the next message instead of being cleared with this one.
    const sending = images;
    const sentValue = tokens.value;
    clearInput();
    setImages([]);
    setIsUploading(true);
    try {
      const ids = await Promise.all(
        sending.map(image => uploadImage(image.file, imageUrl, IMAGE_LIMITS))
      );
      post(text, ids, replyTo);
      sending.forEach(image => URL.revokeObjectURL(image.src));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : m.ca_chat_upload_error());
      // Back to replying to what it replied to, unless another reply was chosen meanwhile.
      setReplyingTo(current => current ?? replyTo);
      // Put the unsent message back, ahead of whatever was added since, so nothing is lost.
      setImages(current => {
        const next = [...sending, ...current];
        next.slice(MAX_IMAGES).forEach(image => URL.revokeObjectURL(image.src));
        return next.slice(0, MAX_IMAGES);
      });
      const typedSince = tokensValueRef.current.segments;
      tokens.setValue(
        new TokenFieldValue<Member>(
          typedSince.length === 0
            ? sentValue.segments
            : [...sentValue.segments, {type: "text", text: " "}, ...typedSince]
        )
      );
    } finally {
      setIsUploading(false);
    }
  };

  const rootRef = useRef<HTMLDivElement>(null);
  useStayAtNewest(rootRef);
  /** The scrolling message list. */
  const conversation = () =>
    rootRef.current?.querySelector<HTMLElement>('[data-slot="chat-conversation"]') ?? null;

  /** Asks for the page before a message (one request at a time). */
  const requestOlder = (before: string) => {
    if (requestingOlder.current) return;
    requestingOlder.current = true;
    setLoadingOlder(true);
    sendJsonMessage({type: "history", before} satisfies ChatRoomSentMessage);
  };
  /** The page before the oldest message here, if the room has one. */
  const loadOlder = () => {
    const oldest = messages?.[0];
    if (oldest && hasOlder) requestOlder(oldest.id);
  };
  /** Scrolled near the top: the page before. */
  const onScroll = useEffectEvent(() => {
    const log = conversation();
    if (log && log.scrollTop < LOAD_OLDER_WITHIN_PX) loadOlder();
  });
  // The list (and its scroll box) appears once the snapshot is here.
  const loaded = messages !== null;
  useEffect(() => {
    const log = rootRef.current?.querySelector('[data-slot="chat-conversation"]');
    if (!loaded || !log) return undefined;
    const listener = () => onScroll();
    log.addEventListener("scroll", listener, {passive: true});
    return () => log.removeEventListener("scroll", listener);
  }, [loaded]);

  /** Scrolls to a (pinned) message, loading older ones first if it isn't here yet. */
  const jumpTo = (id: string) => {
    if (messages?.some(msg => msg.id === id)) {
      showMessage(id);
      return;
    }
    pendingJump.current = id;
    // Scrolled up (past the few pixels it still counts as the bottom), the conversation stops
    // following the newest message, which would otherwise pull the view back down as older pages
    // make the list longer.
    const log = conversation();
    if (log) log.scrollTop = Math.max(0, log.scrollTop - 16);
    loadOlder();
  };

  // Who's here: on this puzzle, or (team chat) on the workspace's other pages, like the board.
  const presences = usePresences(puzzleId ?? workspaceSlug);
  // A message keeps its sender's name as it was when sent, so members are shown by their name now
  // (it may have changed since). Others (former members, Eggö) keep the name they sent with.
  const memberById = new Map((memberList?.members ?? []).map(({user}) => [user.id, user]));
  const memberOf = (userId: string | undefined) =>
    userId === undefined ? undefined : memberById.get(userId);
  const senderIdById = new Map([...(messages ?? []), ...pinned].map(msg => [msg.id, msg.userId]));
  const withCurrentNames = (message: ChatMessageData): ChatMessageData => {
    const name = memberOf(message.userId)?.name ?? message.name;
    const quoted = message.replyTo && memberOf(senderIdById.get(message.replyTo.id))?.name;
    return name === message.name && (!quoted || quoted === message.replyTo?.name)
      ? message
      : {
          ...message,
          name,
          ...(message.replyTo && quoted ? {replyTo: {...message.replyTo, name: quoted}} : {}),
        };
  };
  const shownMessages = messages?.map(withCurrentNames) ?? null;
  const shownPinned = pinned.map(withCurrentNames);
  // Senders who aren't members: the picture of whoever here goes by that name.
  const presenceByName = new Map(presences.map(user => [user.name, user]));

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col pb-4">
      <Optional area="voice strip">
        <PuzzleVoiceStrip room={puzzleId ?? VOICE_LOBBY} viewers={presences} />
      </Optional>
      <PinnedBar
        pinned={shownPinned}
        onJump={jumpTo}
        onUnpin={id => send({type: "pin", messageId: id, pinned: false})}
      />
      {/* Instant, not animated: on every page load the messages arrive (and images and markdown
          fill in) after the conversation mounts, and a smooth scroll down through them was
          distracting. The "newest" button still scrolls smoothly. */}
      <ChatConversation className="flex-1" initial="instant" resize="instant">
        <ChatConversation.Content className="gap-0 px-3 py-3">
          {shownMessages === null ? (
            <ChatLoader.Skeleton label={m.ca_chat_loading_messages()} />
          ) : shownMessages.length === 0 ? (
            <EmptyState size="sm">
              <EmptyState.Header>
                <EmptyState.Media variant="icon">
                  <MessagesSquareIcon />
                </EmptyState.Media>
                <EmptyState.Title>{m.ca_chat_empty_title()}</EmptyState.Title>
                <EmptyState.Description>
                  {puzzleId ? m.ca_chat_empty_description_puzzle() : m.ca_chat_empty_description()}
                </EmptyState.Description>
              </EmptyState.Header>
            </EmptyState>
          ) : (
            <>
              {hasOlder ? (
                <div className="text-muted flex h-8 items-center justify-center gap-2 text-xs">
                  {loadingOlder && <Spinner size="sm" aria-label={m.ca_chat_loading_earlier()} />}
                  {loadingOlder ? (
                    <TextShimmer>{m.ca_chat_loading_earlier_shimmer()}</TextShimmer>
                  ) : null}
                </div>
              ) : (
                <p className="text-muted py-2 text-center text-xs">{m.ca_chat_start()}</p>
              )}
              {shownMessages.map((message, idx) => {
                const isFirstInGroup = startsGroup(shownMessages, idx);
                const sender = memberOf(message.userId) ?? presenceByName.get(message.name);
                return (
                  <ChatMessage.Assistant
                    key={message.id}
                    id={`chat-message-${message.id}`}
                    // Focusable (not tabbable) so tapping a message on a touch screen, which has no
                    // hover, focuses it and reveals its reaction button.
                    tabIndex={-1}
                    // `group`: the reaction button appears while the message is hovered or focused.
                    // A follow-up's stand-in for the avatar keeps its width but not its height,
                    // which would make one-line follow-ups taller than their text and space a
                    // sender's messages unevenly.
                    className={cn(
                      "group hover:bg-surface-secondary/60 focus:bg-surface-secondary/60 relative -mx-2 px-2 outline-none *:data-[slot=chat-message-avatar-spacer]:h-0",
                      isFirstInGroup ? "mt-2 pt-1 pb-0.5" : "py-0.5",
                      message.timestamp > mountedAt && ARRIVE_FROM_BOTTOM
                    )}>
                    {/* A message mentioning you, arriving while you're here, glows a moment. */}
                    {message.timestamp > mountedAt &&
                      me !== undefined &&
                      message.userId !== me &&
                      message.text.includes(`(#mention-${me})`) && (
                        <span
                          aria-hidden
                          className="animate-mention-glow bg-accent/20 pointer-events-none absolute inset-0 rounded-md"
                        />
                      )}
                    <ChatMessage.Avatar
                      show={isFirstInGroup}
                      alt={message.name}
                      src={sender ? userAvatarSrc(sender) : undefined}
                      fallback={message.name === EGGO ? "🧇" : userInitials(message.name)}
                    />
                    <ChatMessage.Body className="gap-1 pe-0">
                      {isFirstInGroup && (
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1 text-sm font-semibold">
                            {message.name}
                            <AwardBadges userId={message.userId} />
                          </span>
                          <span className="text-muted flex items-center gap-1 text-xs">
                            {message.pinned && (
                              <PinIcon
                                className="text-accent size-3"
                                aria-label={m.ca_chat_pinned_by({name: message.pinned.by})}
                              />
                            )}
                            <time
                              dateTime={new Date(message.timestamp).toISOString()}
                              title={new Date(message.timestamp).toLocaleString(intlLocale())}>
                              {formatTime(new Date(message.timestamp))}
                            </time>
                          </span>
                        </div>
                      )}
                      <ChatMessage.Content className="flex min-w-0 flex-1 flex-col gap-1.5 wrap-anywhere">
                        {message.replyTo && !message.deleted && (
                          <ReplyQuoteLine quote={message.replyTo} />
                        )}
                        {message.deleted ? (
                          <p className="text-muted text-sm italic">{m.ca_chat_message_deleted()}</p>
                        ) : editingId === message.id ? (
                          <MessageEditor
                            message={message}
                            onCancel={() => setEditingId(null)}
                            onSave={text => {
                              send({type: "edit", messageId: message.id, text});
                              setEditingId(null);
                            }}
                          />
                        ) : message.name === EGGO ? (
                          <EggoText text={message.text} />
                        ) : isEmojiOnly(message.text) ? (
                          // Just an emoji or few, sent big (as in most chat apps).
                          <p className="text-4xl leading-tight">{message.text}</p>
                        ) : (
                          message.text && <LazyMarkdown>{message.text}</LazyMarkdown>
                        )}
                        {message.editedAt && !message.deleted && editingId !== message.id && (
                          <span
                            className="text-muted -mt-1 text-xs"
                            title={m.ca_chat_edited_title({
                              time: new Date(message.editedAt).toLocaleString(intlLocale()),
                            })}>
                            {m.ca_chat_edited()}
                          </span>
                        )}
                        {message.images?.map(id => (
                          <ImageLightbox
                            key={id}
                            src={imageUrl(id)}
                            alt={m.ca_chat_shared_by({name: message.name})}
                          />
                        ))}
                      </ChatMessage.Content>
                      {/* Floats over the corner instead of taking a column on every message. */}
                      {!message.deleted && editingId !== message.id && (
                        <ChatMessage.Actions className="bg-surface absolute end-1 -top-3 opacity-0 shadow-sm transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[aria-expanded=true]]:opacity-100">
                          <ReactionPicker
                            onReact={reaction =>
                              send({type: "react", messageId: message.id, reaction})
                            }
                          />
                          <MessageActions
                            message={message}
                            onReply={isArchived ? undefined : () => startReply(message)}
                            isMine={me !== undefined && message.userId === me}
                            onPin={isPinned =>
                              send({type: "pin", messageId: message.id, pinned: isPinned})
                            }
                            onEdit={() => setEditingId(message.id)}
                            onDelete={() => send({type: "delete", messageId: message.id})}
                          />
                        </ChatMessage.Actions>
                      )}
                      <Reactions
                        reactions={message.reactions}
                        isMine={reaction => !!me && !!message.reactedBy?.[reaction]?.includes(me)}
                        onReact={reaction => send({type: "react", messageId: message.id, reaction})}
                      />
                    </ChatMessage.Body>
                  </ChatMessage.Assistant>
                );
              })}
            </>
          )}
          {outbox.map(outgoing => (
            <div
              key={outgoing.nonce}
              className="border-default text-muted -mx-2 mt-2 flex flex-col gap-1 rounded-md border border-dashed px-2 py-1.5 text-sm">
              <p className="text-foreground/70 wrap-anywhere whitespace-pre-wrap">
                {outgoing.text || m.ca_chat_outgoing_images({count: outgoing.images?.length ?? 0})}
              </p>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className={cn(outgoing.refused && "text-danger")}>
                  {outgoing.refused ? (
                    refusalText(outgoing.refused)
                  ) : isOffline ? (
                    m.ca_chat_not_sent()
                  ) : (
                    <TextShimmer>{m.ca_chat_sending()}</TextShimmer>
                  )}
                </span>
                <button
                  type="button"
                  className="hover:text-foreground underline"
                  onClick={() =>
                    setOutbox(current => current.filter(o => o.nonce !== outgoing.nonce))
                  }>
                  {m.ca_chat_discard()}
                </button>
              </div>
            </div>
          ))}
        </ChatConversation.Content>
        <ScrollToNewest messages={messages ?? []} me={me} />
      </ChatConversation>
      {isTooLong && !isArchived ? (
        <p className="text-danger flex h-5 items-center px-3 text-xs" role="alert">
          <span className="min-w-0 truncate">
            {m.ca_chat_too_long({length: sendLength, max: CHAT_TEXT_MAX_LENGTH})}
          </span>
        </p>
      ) : isOffline && !isArchived ? (
        <output className="text-warning flex h-5 items-center gap-1.5 px-3 text-xs">
          <Spinner size="sm" />
          <TextShimmer className="min-w-0 truncate">{m.ca_chat_offline()}</TextShimmer>
        </output>
      ) : (
        <TypingIndicator names={Object.values(typists).map(typist => typist.name)} />
      )}
      {/* An archived workspace's chat can be read, not added to (the room refuses messages too). */}
      {isArchived ? (
        <p className="text-muted px-3 pb-3 text-center text-xs">{m.ca_chat_archived()}</p>
      ) : (
        <div className="px-3">
          {replyingTo && (
            <div className="animate-in fade-in slide-in-from-bottom-1 mb-1 flex items-center gap-2 text-xs duration-150 motion-reduce:animate-none">
              <ReplyIcon className="text-muted size-3.5 shrink-0 rtl:-scale-x-100" aria-hidden />
              <span className="text-muted min-w-0 flex-1 truncate">
                {replyingTo.text ? (
                  <ParaglideMessage
                    message={m.ca_chat_reply_to_text}
                    inputs={{name: replyingTo.name, text: replyingTo.text}}
                    markup={{
                      name: ({children}) => (
                        <span className="text-foreground font-medium">{children}</span>
                      ),
                    }}
                  />
                ) : (
                  <ParaglideMessage
                    message={m.ca_chat_reply_to}
                    inputs={{name: replyingTo.name}}
                    markup={{
                      name: ({children}) => (
                        <span className="text-foreground font-medium">{children}</span>
                      ),
                    }}
                  />
                )}
              </span>
              <IconButton
                size="sm"
                variant="ghost"
                label={m.ca_chat_cancel_reply()}
                className="size-6 min-w-6"
                onPress={() => setReplyingTo(null)}>
                <XIcon className="size-3.5" />
              </IconButton>
            </div>
          )}
          <PromptInput
            layout="compact"
            size="sm"
            status={isUploading ? "submitted" : "ready"}
            onSubmit={() => void handleSend()}>
            <ChatAttachmentInput accept="image/*" onFilesSelected={addImages}>
              <ChatAttachmentInput.Dropzone
                render={dropzoneProps => (
                  <PromptInput.Shell {...dropzoneProps}>
                    {/* Tokens wraps only the field and its suggestions (a menu in the toolbar would
                      join the suggestion list). */}
                    <PromptInput.Tokens>
                      {/* TokenInput's React Aria wrapper must let the editable field occupy
                        the compact shell's textarea grid area. */}
                      <PromptInput.Content className="[&_.react-aria-TokenField]:contents">
                        {images.length > 0 && (
                          <PromptInput.Attachments>
                            <ChatAttachmentGroup>
                              {images.map(image => (
                                <ChatAttachment
                                  key={image.key}
                                  // Pasted, dropped or picked: it pops in, so you see it was added.
                                  className="animate-in fade-in zoom-in-75 duration-200 ease-out motion-reduce:animate-none"
                                  mimeType={image.file.type}
                                  name={image.file.name}
                                  size={image.file.size}
                                  src={image.src}>
                                  <ChatAttachment.Preview />
                                  <IconTooltip label={m.ca_chat_remove_image()}>
                                    <ChatAttachment.Remove
                                      aria-label={m.ca_chat_remove_image()}
                                      onPress={() => removeImage(image.key)}
                                    />
                                  </IconTooltip>
                                </ChatAttachment>
                              ))}
                            </ChatAttachmentGroup>
                          </PromptInput.Attachments>
                        )}
                        {/* Enter or Tab with suggestions showing (and none highlighted yet) picks
                          the top one, like other chat apps, instead of sending "@Pri". */}
                        <div className="contents" onKeyDownCapture={pickTopSuggestion}>
                          <PromptInput.TokenInput
                            tokens={tokens}
                            aria-label={m.ca_chat_message_label()}
                            // One line even in the puzzle page's narrow chat column; the empty chat explains !help.
                            placeholder={m.ca_chat_placeholder()}
                          />
                        </div>
                      </PromptInput.Content>
                      <PromptInput.TokenSuggestions
                        isOpen={tokens.isOpen && mentionable.length > 0}
                        placement="top start"
                        tokens={tokens}>
                        <Menu aria-label={m.ca_chat_mention_member()} items={mentionable}>
                          {user => (
                            <Menu.Item
                              id={user.id}
                              textValue={user.name}
                              onAction={() => tokens.insertToken(`@${user.name}`, {value: user})}>
                              <Avatar size="sm" className="size-6">
                                <Avatar.Image src={userAvatarSrc(user)} alt="" />
                                <Avatar.Fallback>{userInitials(user.name)}</Avatar.Fallback>
                              </Avatar>
                              <span className="truncate">{user.name}</span>
                            </Menu.Item>
                          )}
                        </Menu>
                      </PromptInput.TokenSuggestions>
                    </PromptInput.Tokens>
                    <PromptInput.Toolbar>
                      <PromptInput.ToolbarEnd>
                        <IconTooltip label={m.ca_chat_send()}>
                          <PromptInput.Send
                            aria-label={m.ca_chat_send()}
                            // The composer only enables Send for text; an image on its own is a message too.
                            isDisabled={
                              isUploading || isTooLong || (!input.trim() && images.length === 0)
                            }
                          />
                        </IconTooltip>
                      </PromptInput.ToolbarEnd>
                    </PromptInput.Toolbar>
                  </PromptInput.Shell>
                )}
              />
            </ChatAttachmentInput>
          </PromptInput>
        </div>
      )}
    </div>
  );
}

/** Product analytics for what you do in a chat (see `track`). */
function trackChat(message: ChatRoomSentMessage, room: "puzzle" | "team") {
  switch (message.type) {
    case "send":
      track("chat_message_sent", {
        ...describeChatMessage(message.text, message.images?.length),
        room,
      });
      break;
    case "edit":
      track("chat_message_edited");
      break;
    case "delete":
      track("chat_message_deleted");
      break;
    case "pin":
      track(message.pinned ? "chat_message_pinned" : "chat_message_unpinned");
      break;
    case "react":
      track("chat_reaction_toggled", {isCustomEmoji: message.reaction.startsWith(":")});
      break;
  }
}
