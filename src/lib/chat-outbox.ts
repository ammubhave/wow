import type {ChatRefusal, ReplyQuote} from "@/server/do/chat";

/**
 * A message you sent that the room hasn't confirmed yet. It's sent again (with the same nonce, so
 * it can't post twice) whenever the chat reconnects, and kept in the browser so closing the tab
 * doesn't lose it. `refused`: the room won't take it (see ChatRefusal); it stays, saying why, until
 * you discard it, and isn't sent again.
 */
export type Outgoing = {
  nonce: string;
  text: string;
  images?: string[];
  replyTo?: ReplyQuote;
  refused?: ChatRefusal;
};

const PREFIX = "wow:chat-outbox:";

/** Per account as well as per chat: someone else signing in on this browser never sends yours. */
export const outboxKey = (userId: string, chatPath: string) => `${PREFIX}${userId}:${chatPath}`;

export function loadOutbox(key: string): Outgoing[] {
  try {
    const saved = localStorage.getItem(key);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- written by saveOutbox().
    return saved ? (JSON.parse(saved) as Outgoing[]) : [];
  } catch {
    return [];
  }
}

export function saveOutbox(key: string, outbox: Outgoing[]) {
  try {
    if (outbox.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(outbox));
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
