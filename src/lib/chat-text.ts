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
