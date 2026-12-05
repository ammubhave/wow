import {CHAT_OUTBOX_MAX_AGE_MS} from "@/lib/chat-text";
import type {ChatRefusal, ReplyQuote} from "@/server/do/chat";

/**
 * A message you sent that the room hasn't confirmed yet. It's sent again (with the same nonce, so
 * it can't post twice) whenever the chat reconnects, and kept in the browser so closing the tab
 * doesn't lose it. `refused`: the room won't take it (see ChatRefusal); it stays, saying why, until
 * you discard it, and isn't sent again. `sentAt`: when you sent it (by this browser's clock); it's
 * only sent again for CHAT_OUTBOX_MAX_AGE_MS, while the room is sure to remember its nonce.
 */
export type Outgoing = {
  nonce: string;
  text: string;
  images?: string[];
  replyTo?: ReplyQuote;
  refused?: ChatRefusal;
  sentAt?: number;
};

const PREFIX = "wow:chat-outbox:";

/** Per account as well as per chat: someone else signing in on this browser never sends yours. */
export const outboxKey = (userId: string, chatPath: string) => `${PREFIX}${userId}:${chatPath}`;

/**
 * Too old to send again: the room might not recognize it as sent already. A refused one is never
 * sent again anyway, so it stays (saying why) until it's discarded.
 */
export const isExpired = (outgoing: Outgoing, now = Date.now()) =>
  !outgoing.refused && (outgoing.sentAt ?? now) <= now - CHAT_OUTBOX_MAX_AGE_MS;

/** What's saved for this chat (nothing, if what's there is unreadable: it's replaced). */
function readSaved(key: string): Outgoing[] {
  try {
    // Storage can be off (some private modes, blocked site data): then nothing's saved.
    const saved = localStorage.getItem(key);
    if (!saved) return [];
    const parsed: unknown = JSON.parse(saved);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- written by write().
    return Array.isArray(parsed) ? (parsed as Outgoing[]) : [];
  } catch {
    return [];
  }
}

function write(key: string, outbox: Outgoing[]) {
  try {
    if (outbox.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(outbox));
  } catch {
    // Storage off or full: unsent messages just aren't kept past this page.
  }
}

/**
 * The messages saved for this chat that can still be sent, or are refused. Ones from before
 * messages were dated count from now (their age is unknown); ones too old to send are dropped.
 */
export function loadOutbox(key: string, now = Date.now()): Outgoing[] {
  try {
    const saved = readSaved(key);
    const fresh = saved
      .map(outgoing => (outgoing.sentAt === undefined ? {...outgoing, sentAt: now} : outgoing))
      .filter(outgoing => !isExpired(outgoing, now));
    if (fresh.length !== saved.length || fresh.some((outgoing, i) => outgoing !== saved[i])) {
      write(key, fresh);
    }
    return fresh;
  } catch {
    return [];
  }
}

/**
 * The saved outbox after one tab's change from `previous` to `next`. Other tabs on the same chat
 * keep their own outbox and save theirs too, so this changes only what this tab changed: the
 * messages it added or updated, and the ones it removed (confirmed, discarded or expired).
 * Everything else saved, another tab's unsent messages, is left as it is.
 */
export function mergeOutbox(saved: Outgoing[], previous: Outgoing[], next: Outgoing[]) {
  const before = new Map(previous.map(outgoing => [outgoing.nonce, outgoing]));
  const kept = new Set(next.map(outgoing => outgoing.nonce));
  const removed = new Set(previous.flatMap(o => (kept.has(o.nonce) ? [] : [o.nonce])));
  const merged = saved.filter(outgoing => !removed.has(outgoing.nonce));
  for (const outgoing of next) {
    if (before.get(outgoing.nonce) === outgoing) continue;
    const index = merged.findIndex(o => o.nonce === outgoing.nonce);
    if (index === -1) merged.push(outgoing);
    else merged[index] = outgoing;
  }
  return merged;
}

/** Saves one tab's change to its outbox (see mergeOutbox). */
export function saveOutbox(key: string, previous: Outgoing[], next: Outgoing[]) {
  try {
    write(key, mergeOutbox(readSaved(key), previous, next));
  } catch {
    // Private browsing, or storage full: it's still sent from memory.
  }
}

/**
 * Forgets every unsent chat message in this browser (signing out): whoever signs in next mustn't
 * see them, or send them. Older outboxes (from before they were kept per account) too.
 */
export function clearChatOutboxes() {
  try {
    const keys = Array.from({length: localStorage.length}, (_, i) => localStorage.key(i));
    for (const key of keys) if (key?.startsWith(PREFIX)) localStorage.removeItem(key);
  } catch {
    // Storage unavailable: nothing was kept.
  }
}
