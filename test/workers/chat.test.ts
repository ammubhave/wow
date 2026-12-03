import {listDurableObjectIds, runInDurableObject} from "cloudflare:test";
import {env} from "cloudflare:workers";
import {v7 as uuidv7} from "uuid";
import {beforeAll, describe, expect, it} from "vite-plus/test";

import {CHAT_NONCE_KEPT_MS, CHAT_OUTBOX_MAX_AGE_MS} from "@/lib/chat-text";
import type {ChatMessage, ChatRoom, ChatRoomReceivedMessage} from "@/server/do/chat";
import {READ_ONLY_HEADER} from "@/server/workspace-access";

import {migrate} from "./db";
import {openSocket} from "./socket";

beforeAll(migrate);

type Snapshot = Extract<ChatRoomReceivedMessage, {type: "snapshot"}>;
type History = Extract<ChatRoomReceivedMessage, {type: "history"}>;

/** A puzzle's chat room with `count` messages already in it, "#1" the oldest. */
async function roomWith(count: number) {
  const puzzleId = crypto.randomUUID();
  const stub = env.CHAT_ROOMS.getByName(puzzleId);
  // uuidv7 ids like the room makes, from the past (so they sort before anything sent now).
  const ids = Array.from({length: count}, (_, i) => uuidv7({msecs: 1_700_000_000_000 + i}));
  await runInDurableObject(stub, (room: ChatRoom) => {
    for (let i = 1; i <= count; i++) {
      room.save({
        id: ids[i - 1]!,
        name: "Ada",
        userId: "ada",
        text: `#${i}`,
        timestamp: 1_700_000_000_000 + i,
        reactions: {},
      });
    }
  });
  return {stub, ids, url: `https://wow.test/api/chat/${puzzleId}`};
}

const texts = (messages: ChatMessage[]) => messages.map(m => m.text);

describe("chat history", () => {
  it("opens on the newest page and pages back to the first message", async () => {
    const {stub, url} = await roomWith(250);
    const socket = await openSocket(stub, url);
    const snapshot = await socket.next<Snapshot>(m => m.type === "snapshot");
    expect(snapshot.messages).toHaveLength(100);
    expect(snapshot.messages[0]?.text).toBe("#151");
    expect(snapshot.messages.at(-1)?.text).toBe("#250");
    expect(snapshot.hasMore).toBe(true);

    const all = [...snapshot.messages];
    let hasMore = snapshot.hasMore;
    while (hasMore) {
      socket.send({type: "history", before: all[0]!.id});
      // oxlint-disable-next-line no-await-in-loop
      const page = await socket.next<History>(m => m.type === "history");
      all.unshift(...page.messages);
      hasMore = page.hasMore;
    }
    expect(all).toHaveLength(250);
    expect(texts(all)).toEqual(Array.from({length: 250}, (_, i) => `#${i + 1}`));
    socket.close();
  });

  it("says there's nothing older when the whole chat fits", async () => {
    const {stub, url} = await roomWith(100);
    const socket = await openSocket(stub, url);
    const snapshot = await socket.next<Snapshot>(m => m.type === "snapshot");
    expect(snapshot.messages).toHaveLength(100);
    expect(snapshot.hasMore).toBe(false);
    socket.close();
  });

  it("lets an archived (read-only) room scroll back, but not post", async () => {
    const {stub, url} = await roomWith(150);
    const socket = await openSocket(stub, url, {[READ_ONLY_HEADER]: "1"});
    const snapshot = await socket.next<Snapshot>(m => m.type === "snapshot");
    socket.send({type: "history", before: snapshot.messages[0]!.id});
    const page = await socket.next<History>(m => m.type === "history");
    expect(texts(page.messages)).toEqual(Array.from({length: 50}, (_, i) => `#${i + 1}`));
    expect(page.hasMore).toBe(false);

    socket.send({type: "send", text: "hello from the archive", nonce: "n1"});
    // Refused, by its nonce, so the sender's browser stops sending it.
    expect(await socket.next(m => m.type === "refused")).toEqual({
      type: "refused",
      nonce: "n1",
      reason: "readOnly",
    });
    await expect(socket.next(m => m.type === "message", 500)).rejects.toThrow();
    socket.close();
  });

  it("refuses a message or edit that's too long, saying so", async () => {
    const {stub, ids, url} = await roomWith(1);
    const socket = await openSocket(stub, url);
    await socket.next<Snapshot>(m => m.type === "snapshot");
    socket.send({type: "send", text: "x".repeat(4001), nonce: "long"});
    expect(await socket.next(m => m.type === "refused")).toEqual({
      type: "refused",
      nonce: "long",
      reason: "tooLong",
    });
    socket.send({type: "edit", messageId: ids[0]!, text: "x".repeat(4001)});
    expect(await socket.next(m => m.type === "refused")).toEqual({
      type: "refused",
      messageId: ids[0],
      reason: "tooLong",
    });
    await expect(socket.next(m => m.type === "message", 500)).rejects.toThrow();
    socket.close();
  });
});

describe("chat messages", () => {
  it("saves a sent message, shares it, and keeps pins in the order they were pinned", async () => {
    const {stub, ids, url} = await roomWith(3);
    const socket = await openSocket(stub, url);
    await socket.next<Snapshot>(m => m.type === "snapshot");

    socket.send({type: "send", text: "new one"});
    const sent = await socket.next<{message: ChatMessage}>(m => m.type === "message" && m.isNew);
    expect(sent.message.text).toBe("new one");

    for (const [messageId, pinned] of [
      [ids[2]!, true],
      [ids[0]!, true],
      [sent.message.id, true],
      [ids[2]!, false],
    ] as const) {
      socket.send({type: "pin", messageId, pinned});
      // oxlint-disable-next-line no-await-in-loop
      await socket.next(m => m.type === "message" && m.message.id === messageId);
    }
    socket.close();

    // A new visitor sees the message and the pins, oldest pin first.
    const again = await openSocket(stub, url);
    const snapshot = await again.next<Snapshot>(m => m.type === "snapshot");
    expect(texts(snapshot.messages).at(-1)).toBe("new one");
    expect(texts(snapshot.pinned)).toEqual(["#1", "new one"]);
    again.close();
  });

  it("posts a message sent again (same nonce) only once, and confirms it to the sender", async () => {
    const {stub, url} = await roomWith(0);
    const socket = await openSocket(stub, url);
    await socket.next<Snapshot>(m => m.type === "snapshot");
    socket.send({type: "send", text: "once", nonce: "n1"});
    const first = await socket.next<{message: ChatMessage}>(m => m.type === "message" && m.isNew);
    expect(first.message.nonce).toBe("n1");
    socket.close();

    // Reconnected, not knowing whether it arrived: sent again.
    const again = await openSocket(stub, url);
    await again.next<Snapshot>(m => m.type === "snapshot");
    again.send({type: "send", text: "once", nonce: "n1"});
    const confirmed = await again.next<{message: ChatMessage; isNew?: boolean}>(
      m => m.type === "message"
    );
    expect(confirmed.isNew).toBeUndefined();
    expect(confirmed.message.id).toBe(first.message.id);
    again.close();

    const later = await openSocket(stub, url);
    const snapshot = await later.next<Snapshot>(m => m.type === "snapshot");
    expect(texts(snapshot.messages)).toEqual(["once"]);
    later.close();
  });

  it("recognizes a message sent again however many messages came since", async () => {
    const {stub, url} = await roomWith(0);
    const socket = await openSocket(stub, url);
    await socket.next<Snapshot>(m => m.type === "snapshot");
    socket.send({type: "send", text: "once", nonce: "n1"});
    const first = await socket.next<{message: ChatMessage}>(m => m.type === "message" && m.isNew);
    socket.close();

    // A busy chat: hundreds of messages since, before the sender's browser reconnects.
    await runInDurableObject(stub, (room: ChatRoom) => {
      for (let i = 1; i <= 250; i++) {
        room.save({
          id: uuidv7(),
          name: "Bo",
          userId: "bo",
          text: `later #${i}`,
          timestamp: Date.now(),
          reactions: {},
        });
      }
    });

    const again = await openSocket(stub, url);
    await again.next<Snapshot>(m => m.type === "snapshot");
    again.send({type: "send", text: "once", nonce: "n1"});
    const confirmed = await again.next<{message: ChatMessage; isNew?: boolean}>(
      m => m.type === "message"
    );
    expect(confirmed.isNew).toBeUndefined();
    expect(confirmed.message.id).toBe(first.message.id);
    again.close();
  });

  it("forgets nonces once no browser would send their message again", async () => {
    const {stub} = await roomWith(0);
    await runInDurableObject(stub, (room: ChatRoom) => {
      const now = Date.now();
      room.rememberNonce("ada", "old", "m1", now - CHAT_NONCE_KEPT_MS - 1);
      room.rememberNonce("ada", "recent", "m2", now - CHAT_OUTBOX_MAX_AGE_MS);
      room.rememberNonce("ada", "new", "m3", now);
      const kept = room.sql
        .exec<{nonce: string}>("SELECT nonce FROM sent_nonce ORDER BY nonce")
        .toArray()
        .map(row => row.nonce);
      expect(kept).toEqual(["new", "recent"]);
    });
  });

  it("quotes the message a reply answers, and ignores a reply to an unknown message", async () => {
    const {stub, url} = await roomWith(0);
    const socket = await openSocket(stub, url);
    await socket.next<Snapshot>(m => m.type === "snapshot");
    socket.send({type: "send", text: "what   is\nthe answer"});
    const original = await socket.next<{message: ChatMessage}>(
      m => m.type === "message" && m.isNew
    );
    socket.send({type: "send", text: "TROUT", replyTo: original.message.id});
    const reply = await socket.next<{message: ChatMessage}>(m => m.type === "message" && m.isNew);
    expect(reply.message.replyTo).toEqual({
      id: original.message.id,
      name: original.message.name,
      text: "what is the answer",
    });
    socket.send({type: "send", text: "orphan", replyTo: "no-such-message"});
    const orphan = await socket.next<{message: ChatMessage}>(m => m.type === "message" && m.isNew);
    expect(orphan.message.replyTo).toBeUndefined();
    socket.close();
  });

  it("answers an Eggö command with Eggö's message", async () => {
    const {stub, url} = await roomWith(0);
    const socket = await openSocket(stub, url);
    await socket.next<Snapshot>(m => m.type === "snapshot");
    socket.send({type: "send", text: "!help please"});
    const mine = await socket.next<{message: ChatMessage}>(m => m.type === "message" && m.isNew);
    const eggo = await socket.next<{message: ChatMessage}>(m => m.type === "message" && m.isNew);
    expect(mine.message.reactions).toEqual({like: 1});
    expect(eggo.message).toMatchObject({name: "Eggö", text: "!help"});
    socket.close();
  });

  it("deletes everything when the puzzle is deleted", async () => {
    const {stub} = await roomWith(5);
    const puzzleId = (await runInDurableObject(stub, (_room: ChatRoom, state) => state.id.name))!;
    await stub.clear(puzzleId);
    const left = await runInDurableObject(stub, (_room: ChatRoom, state) =>
      state.storage.sql
        .exec<{name: string}>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .toArray()
    );
    expect(left.filter(t => !t.name.startsWith("_cf"))).toEqual([]);
    expect((await listDurableObjectIds(env.CHAT_ROOMS)).length).toBeGreaterThan(0);
  });
});
