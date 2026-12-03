import {env} from "cloudflare:workers";
import {beforeAll, describe, expect, it} from "vite-plus/test";

import {HEARTBEAT_PING, HEARTBEAT_PONG} from "@/lib/socket-heartbeat";
import type {WhiteboardReceivedMessage} from "@/server/do/whiteboard";

import {migrate} from "./db";
import {openSocket} from "./socket";

beforeAll(migrate);

type Snapshot = Extract<WhiteboardReceivedMessage, {type: "snapshot"}>;
type Elements = Extract<WhiteboardReceivedMessage, {type: "elements"}>;

/** A fresh puzzle's whiteboard room, and a way to open sockets to it. */
function room() {
  const puzzleId = crypto.randomUUID();
  const stub = env.WHITEBOARD_ROOMS.getByName(puzzleId);
  return {
    connect: async () => {
      const socket = await openSocket(stub, `https://wow.test/api/whiteboard/${puzzleId}`);
      const snapshot = await socket.next<Snapshot>(m => m.type === "snapshot");
      return {...socket, snapshot};
    },
  };
}

const el = (id: string, version: number, versionNonce = 0, extra: object = {}) => ({
  id,
  version,
  versionNonce,
  ...extra,
});

describe("whiteboard room", () => {
  it("answers pings", async () => {
    const ada = await room().connect();
    ada.sendRaw(HEARTBEAT_PING);
    expect(await ada.next(m => m === HEARTBEAT_PONG)).toBe(HEARTBEAT_PONG);
  });

  it("keeps the newest copy when a message has the same element twice", async () => {
    const {connect} = room();
    const ada = await connect();
    const bob = await connect();
    ada.send({type: "elements", elements: [el("a", 5, 0, {x: 5}), el("a", 3, 0, {x: 3})]});
    const relayed = await bob.next<Elements>(m => m.type === "elements");
    expect(relayed.elements).toEqual([el("a", 5, 0, {x: 5})]);
    const later = await connect();
    expect(later.snapshot.elements).toEqual([el("a", 5, 0, {x: 5})]);
  });

  it("keeps deletions over older edits, and relays only what it took", async () => {
    const {connect} = room();
    const ada = await connect();
    const bob = await connect();
    ada.send({type: "elements", elements: [el("a", 2, 0, {isDeleted: true}), el("b", 1)]});
    await bob.next<Elements>(m => m.type === "elements");
    // A late edit from before the deletion, resent after a reconnect.
    bob.send({type: "elements", elements: [el("a", 1, 0, {isDeleted: false}), el("b", 2)]});
    const relayed = await ada.next<Elements>(m => m.type === "elements");
    expect(relayed.elements).toEqual([el("b", 2)]);
    const later = await connect();
    expect(later.snapshot.elements).toEqual([el("a", 2, 0, {isDeleted: true}), el("b", 2)]);
  });
});
