import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {
  isExpired,
  loadOutbox,
  mergeOutbox,
  type Outgoing,
  outboxKey,
  saveOutbox,
} from "@/lib/chat-outbox";
import {CHAT_NONCE_KEPT_MS, CHAT_OUTBOX_MAX_AGE_MS} from "@/lib/chat-text";

const NOW = 1_800_000_000_000;
const msg = (nonce: string, extra: Partial<Outgoing> = {}): Outgoing => ({
  nonce,
  text: nonce,
  sentAt: NOW,
  ...extra,
});
const nonces = (outbox: Outgoing[]) => outbox.map(o => o.nonce);

/** A Storage in memory (the unit tests run in Node). */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: i => [...items.keys()][i] ?? null,
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: key => void items.delete(key),
    clear: () => items.clear(),
  };
}

describe("mergeOutbox", () => {
  it("adds this tab's new message without dropping another tab's", () => {
    const a = msg("a");
    const b = msg("b");
    // Tab 1 knows only `a`; tab 2 saved `b` meanwhile.
    expect(nonces(mergeOutbox([a, b], [a], [a, msg("c")]))).toEqual(["a", "b", "c"]);
  });

  it("removes only what this tab removed", () => {
    const a = msg("a");
    const b = msg("b");
    expect(nonces(mergeOutbox([a, b], [a], []))).toEqual(["b"]);
  });

  it("doesn't bring back what another tab already removed", () => {
    const a = msg("a");
    const b = msg("b");
    // Tab 1 still has `a` in memory; tab 2 has confirmed it and removed it.
    expect(nonces(mergeOutbox([b], [a], [a, msg("c")]))).toEqual(["b", "c"]);
  });

  it("updates a message this tab changed (refused), in place", () => {
    const a = msg("a");
    const b = msg("b");
    const refused = {...a, refused: "tooLong" as const};
    expect(mergeOutbox([a, b], [a], [refused])).toEqual([refused, b]);
  });
});

describe("isExpired", () => {
  it("expires an unsent message once it's older than the outbox keeps them", () => {
    expect(isExpired(msg("a", {sentAt: NOW - CHAT_OUTBOX_MAX_AGE_MS + 1}), NOW)).toBe(false);
    expect(isExpired(msg("a", {sentAt: NOW - CHAT_OUTBOX_MAX_AGE_MS}), NOW)).toBe(true);
  });

  it("keeps a refused one (never sent again) until it's discarded", () => {
    expect(isExpired(msg("a", {sentAt: 0, refused: "readOnly"}), NOW)).toBe(false);
  });

  it("only sends again while the room is sure to remember the nonce", () => {
    expect(CHAT_NONCE_KEPT_MS).toBeGreaterThan(CHAT_OUTBOX_MAX_AGE_MS);
  });
});

describe("saved outbox", () => {
  const key = outboxKey("ada", "/api/chat/p1");
  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps both tabs' unsent messages, and each tab removes only its own", () => {
    // Two tabs open on the chat, each sending a message.
    const tab1 = loadOutbox(key, NOW);
    const tab2 = loadOutbox(key, NOW);
    const one = msg("one");
    const two = msg("two");
    saveOutbox(key, tab1, [...tab1, one]);
    saveOutbox(key, tab2, [...tab2, two]);
    expect(nonces(loadOutbox(key, NOW))).toEqual(["one", "two"]);

    // Tab 1's message is confirmed: tab 2's is still kept.
    saveOutbox(key, [one], []);
    expect(nonces(loadOutbox(key, NOW))).toEqual(["two"]);
    saveOutbox(key, [two], []);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("drops messages too old to send again, and dates undated ones from now", () => {
    localStorage.setItem(
      key,
      JSON.stringify([
        msg("old", {sentAt: NOW - CHAT_OUTBOX_MAX_AGE_MS - 1}),
        msg("refused", {sentAt: 0, refused: "invalid"}),
        {nonce: "undated", text: "undated"},
        msg("recent"),
      ])
    );
    const loaded = loadOutbox(key, NOW);
    expect(nonces(loaded)).toEqual(["refused", "undated", "recent"]);
    expect(loaded.find(o => o.nonce === "undated")?.sentAt).toBe(NOW);
    // Saved that way, so the undated one keeps its date.
    expect(loadOutbox(key, NOW + 1000)).toEqual(loaded);
    expect(nonces(loadOutbox(key, NOW + CHAT_OUTBOX_MAX_AGE_MS))).toEqual(["refused"]);
  });

  it("loads nothing when storage is blocked", () => {
    const blocked = memoryStorage();
    blocked.getItem = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    vi.stubGlobal("localStorage", blocked);
    expect(loadOutbox(key, NOW)).toEqual([]);
    expect(() => saveOutbox(key, [], [msg("a")])).not.toThrow();
  });
});
