import {MENTION_PATTERN} from "@/server/notifications";

/**
 * The longest a chat message's text may be, as sent: mentions count as their markdown
 * (`[@Name](#mention-<userId>)`), not as the "@Name" the composer shows.
 */
export const CHAT_TEXT_MAX_LENGTH = 4000;

/**
 * Whether a message says "@here" (a word of its own, any case). A mention of someone whose name
 * starts with "Here" (`[@Here Be Dragons](#mention-…)`) is a mention of them, not "@here".
 */
export const mentionsHere = (text: string) =>
  /(^|[^\w@])@here\b/i.test(text.replaceAll(MENTION_PATTERN, " "));

/**
 * How long an unsent chat message is kept to be sent again (see chat-outbox.ts). One older than
 * this is dropped rather than sent: the room may have forgotten its nonce (see
 * CHAT_NONCE_KEPT_MS), so it could post twice.
 */
export const CHAT_OUTBOX_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * How long a chat room remembers who sent each nonce, so a message sent again is recognized and
 * not posted twice. Well beyond the outbox's limit, so a browser whose clock is set back
 * by up to a couple of days meanwhile still can't resend one the room has forgotten.
 */
export const CHAT_NONCE_KEPT_MS = 3 * CHAT_OUTBOX_MAX_AGE_MS;
