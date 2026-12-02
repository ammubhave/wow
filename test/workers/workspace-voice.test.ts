import {runInDurableObject} from "cloudflare:test";
import {env} from "cloudflare:workers";
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {REMOVED_CLOSE_CODE} from "@/lib/socket-close";
import {HEARTBEAT_PING, HEARTBEAT_PONG} from "@/lib/socket-heartbeat";
import {
  migrateVoiceSessions,
  WORKSPACE_PATCHES_PARAM,
  WORKSPACE_USER_HEADER,
  type WorkspaceRoom,
} from "@/server/do/workspace";
import type {VoiceState, VoiceUpdate} from "@/server/voice";

import {migrate} from "./db";
import {openSocket} from "./socket";

beforeAll(migrate);
afterEach(() => vi.restoreAllMocks());

const HOUR = 60 * 60 * 1000;
const workspaceRoom = () => env.WORKSPACE_ROOMS.getByName(crypto.randomUUID());

describe("voice session records", () => {
  it("remembers who created each SFU session", async () => {
    const stub = workspaceRoom();
    await stub.registerVoiceSession("s1", "ada");
    await stub.registerVoiceSession("s2", "bob");
    await runInDurableObject(stub, (room: WorkspaceRoom) => {
      expect(room.voiceSessionOwner("s1")).toBe("ada");
      expect(room.voiceSessionOwner("s2")).toBe("bob");
      expect(room.voiceSessionOwner("s3")).toBeUndefined();
    });
  });

  it("drops records unused for too long to still be in a call", async () => {
    const stub = workspaceRoom();
    await stub.registerVoiceSession("old", "ada");
    await runInDurableObject(stub, (_room: WorkspaceRoom, state) => {
      state.storage.sql.exec(
        "UPDATE voice_session SET created_at = ?, last_used_at = ? WHERE id = 'old'",
        Date.now() - 49 * HOUR,
        Date.now() - 49 * HOUR
      );
    });
    vi.spyOn(Math, "random").mockReturnValue(0);
    await stub.registerVoiceSession("new", "ada");
    await runInDurableObject(stub, (room: WorkspaceRoom) => {
      expect(room.voiceSessionOwner("old")).toBeUndefined();
      expect(room.voiceSessionOwner("new")).toBe("ada");
    });
  });
});

/** When each session's record was last used. */
const lastUsed = (state: DurableObjectState, id: string) =>
  state.storage.sql
    .exec<{at: number | null}>("SELECT last_used_at AS at FROM voice_session WHERE id = ?", id)
    .toArray()[0]?.at;

describe("voice session records, by last use", () => {
  it("keeps a session that's still in use, however long ago it started", async () => {
    const stub = workspaceRoom();
    await stub.registerVoiceSession("long-call", "ada");
    await stub.registerVoiceSession("old-unused", "ada");
    await stub.registerVoiceSession("from-before", "ada");
    await runInDurableObject(stub, (_room: WorkspaceRoom, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "UPDATE voice_session SET created_at = ?, last_used_at = ? WHERE id = 'long-call'",
        Date.now() - 72 * HOUR,
        Date.now() - HOUR
      );
      sql.exec(
        "UPDATE voice_session SET created_at = ?, last_used_at = ? WHERE id = 'old-unused'",
        Date.now() - 72 * HOUR,
        Date.now() - 49 * HOUR
      );
      // Recorded before last_used_at existed.
      sql.exec(
        "UPDATE voice_session SET created_at = ?, last_used_at = NULL WHERE id = 'from-before'",
        Date.now() - 49 * HOUR
      );
    });
    vi.spyOn(Math, "random").mockReturnValue(0);
    await stub.registerVoiceSession("new", "ada");
    await runInDurableObject(stub, (room: WorkspaceRoom) => {
      expect(room.voiceSessionOwner("long-call")).toBe("ada");
      expect(room.voiceSessionOwner("old-unused")).toBeUndefined();
      expect(room.voiceSessionOwner("from-before")).toBeUndefined();
      expect(room.voiceSessionOwner("new")).toBe("ada");
    });
  });

  it("lets only a session's creator change it, and counts that as a use", async () => {
    const stub = workspaceRoom();
    await stub.registerVoiceSession("talk", "ada");
    await runInDurableObject(stub, (_room: WorkspaceRoom, state) => {
      state.storage.sql.exec("UPDATE voice_session SET last_used_at = 0 WHERE id = 'talk'");
    });
    expect(await stub.isVoiceSessionOwner("talk", "bob")).toBe(false);
    expect(await stub.isVoiceSessionOwner("unknown", "ada")).toBe(false);
    await runInDurableObject(stub, (_room: WorkspaceRoom, state) => {
      expect(lastUsed(state, "talk")).toBe(0);
    });
    // The voice proxy asking for her (a talk connection only pulling, in nobody's call state).
    expect(await stub.isVoiceSessionOwner("talk", "ada")).toBe(true);
    await runInDurableObject(stub, (_room: WorkspaceRoom, state) => {
      expect(lastUsed(state, "talk")).toBeGreaterThan(Date.now() - 60_000);
    });
  });

  it("adds the last-use column to a room from before it existed", async () => {
    const stub = workspaceRoom();
    await runInDurableObject(stub, (_room: WorkspaceRoom, state) => {
      const sql = state.storage.sql;
      sql.exec("DROP TABLE voice_session");
      sql.exec(
        "CREATE TABLE voice_session (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL)"
      );
      sql.exec("INSERT INTO voice_session VALUES ('s1', 'ada', 1)");
      migrateVoiceSessions(sql);
      // Running again (every time the room starts) changes nothing.
      migrateVoiceSessions(sql);
      expect(lastUsed(state, "s1")).toBeNull();
      expect(sql.exec("SELECT user_id FROM voice_session").one().user_id).toBe("ada");
    });
  });
});

const user = (id: string) => ({id, name: id, email: null, image: null});

/** A room for a real workspace, and a way to open sockets to it as someone. */
async function workspaceWithSockets() {
  const workspaceId = crypto.randomUUID();
  await db
    .insert(schema.organization)
    .values({
      id: workspaceId,
      name: "Waffles",
      slug: `waffles-${workspaceId}`,
      createdAt: new Date(),
    });
  const stub = env.WORKSPACE_ROOMS.getByName(workspaceId);
  await stub.initialize(workspaceId);
  const connect = async (id: string) => {
    const socket = await openSocket(stub, `https://wow.test/?${WORKSPACE_PATCHES_PARAM}`, {
      [WORKSPACE_USER_HEADER]: JSON.stringify(user(id)),
    });
    const {connectionId} = await socket.next<{connectionId: string}>(m => m.type === "voiceHello");
    return {...socket, connectionId};
  };
  return {stub, connect};
}

const inCall = (sessionId: string): VoiceUpdate => ({
  type: "voice",
  room: "lobby",
  muted: true,
  camera: false,
  screen: false,
  tracks: {mic: {sessionId, trackName: "mic"}},
});

/** The next voice state listing exactly these connections in the lobby. */
const lobbyIs = (connectionIds: string[]) => (m: VoiceState) =>
  m.type === "voice" &&
  JSON.stringify((m.rooms.lobby ?? []).map(p => p.connectionId).toSorted()) ===
    JSON.stringify(connectionIds.toSorted());

describe("voice state over the workspace socket", () => {
  it("refreshes a session's last use whenever its owner reports it", async () => {
    const {stub, connect} = await workspaceWithSockets();
    await stub.registerVoiceSession("s1", "ada");
    await runInDurableObject(stub, (_room: WorkspaceRoom, state) => {
      state.storage.sql.exec("UPDATE voice_session SET last_used_at = 0 WHERE id = 's1'");
    });
    const ada = await connect("ada");
    ada.send(inCall("s1"));
    await ada.next(lobbyIs([ada.connectionId]));
    await runInDurableObject(stub, (_room: WorkspaceRoom, state) => {
      expect(lastUsed(state, "s1")).toBeGreaterThan(Date.now() - 60_000);
    });
  });

  it("tells the browser when it claims a session the room doesn't know", async () => {
    const {connect} = await workspaceWithSockets();
    const ada = await connect("ada");
    ada.send(inCall("forgotten"));
    expect(await ada.next(m => m.type === "voiceError")).toEqual({
      type: "voiceError",
      error: "unknownSession",
    });
  });

  it("passes on a talk channel only from a session of your own", async () => {
    const {stub, connect} = await workspaceWithSockets();
    await stub.registerVoiceSession("s1", "ada");
    await stub.registerVoiceSession("t1", "ada");
    await stub.registerVoiceSession("t2", "bob");
    const ada = await connect("ada");
    ada.send({...inCall("s1"), talk: "t2"});
    expect(await ada.next(m => m.type === "voiceError")).toEqual({
      type: "voiceError",
      error: "unknownSession",
    });
    ada.send({...inCall("s1"), talk: "t1"});
    const state = await ada.next<VoiceState>(lobbyIs([ada.connectionId]));
    expect(state.rooms.lobby?.[0]?.talk).toBe("t1");
  });

  it("passes on whether someone is deafened, and takes calls from clients that don't say", async () => {
    const {stub, connect} = await workspaceWithSockets();
    await stub.registerVoiceSession("s1", "ada");
    await stub.registerVoiceSession("s2", "bob");
    const ada = await connect("ada");
    ada.send({...inCall("s1"), deafened: true});
    const state = await ada.next<VoiceState>(lobbyIs([ada.connectionId]));
    expect(state.rooms.lobby?.[0]?.deafened).toBe(true);
    // An older client, from before deafening.
    const bob = await connect("bob");
    bob.send(inCall("s2"));
    const both = await ada.next<VoiceState>(lobbyIs([ada.connectionId, bob.connectionId]));
    expect(both.rooms.lobby?.find(p => p.connectionId === bob.connectionId)?.deafened).toBe(
      undefined
    );
  });

  it("drops the old socket's call when the same tab comes back on a new one", async () => {
    const {stub, connect} = await workspaceWithSockets();
    await stub.registerVoiceSession("s1", "ada");
    const bob = await connect("bob");
    const before = await connect("ada");
    before.send(inCall("s1"));
    await bob.next(lobbyIs([before.connectionId]));
    // The old socket is still open as far as the room knows.
    const after = await connect("ada");
    after.send(inCall("s1"));
    await bob.next(lobbyIs([after.connectionId]));
    expect((await before.closed).code).toBe(4408);
  });

  it("answers pings", async () => {
    const {connect} = await workspaceWithSockets();
    const ada = await connect("ada");
    ada.sendRaw(HEARTBEAT_PING);
    expect(await ada.next(m => m === HEARTBEAT_PONG)).toBe(HEARTBEAT_PONG);
  });

  it("drops someone from the call once their socket stops pinging", async () => {
    const {stub, connect} = await workspaceWithSockets();
    await stub.registerVoiceSession("s1", "ada");
    await stub.registerVoiceSession("s3", "cy");
    const bob = await connect("bob");
    const ada = await connect("ada");
    // From before heartbeats: never pings, so it's never judged by them.
    const cy = await connect("cy");
    ada.sendRaw(HEARTBEAT_PING);
    await ada.next(m => m === HEARTBEAT_PONG);
    ada.send(inCall("s1"));
    cy.send(inCall("s3"));
    await bob.next(lobbyIs([ada.connectionId, cy.connectionId]));

    // Ada pinged just now: still there when the room next wakes (here, for anyone's message).
    bob.sendRaw("wake");
    await expect(bob.next(lobbyIs([cy.connectionId]), 200)).rejects.toThrow();

    // Four minutes on, without another ping from her.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 4 * 60_000);
    bob.sendRaw("wake");
    expect((await ada.closed).code).toBe(4408);
    await bob.next(lobbyIs([cy.connectionId]));
  });
});

describe("someone removed from the workspace mid-call", () => {
  it("drops them from the call, and hands back their SFU sessions to close", async () => {
    const {stub, connect} = await workspaceWithSockets();
    await stub.registerVoiceSession("s1", "ada");
    await stub.registerVoiceSession("t1", "ada");
    await stub.registerVoiceSession("s2", "bob");
    const bob = await connect("bob");
    const ada = await connect("ada");
    ada.send({...inCall("s1"), talk: "t1"});
    bob.send(inCall("s2"));
    await bob.next(lobbyIs([ada.connectionId, bob.connectionId]));

    const sessions = await stub.disconnectUser("ada");

    expect(sessions.toSorted()).toEqual(["s1", "t1"]);
    expect((await ada.closed).code).toBe(REMOVED_CLOSE_CODE);
    await bob.next(lobbyIs([bob.connectionId]));
    // Forgotten: nothing more is accepted for those sessions (see isVoiceSessionOwner).
    expect(await stub.isVoiceSessionOwner("s1", "ada")).toBe(false);
    expect(await stub.isVoiceSessionOwner("s2", "bob")).toBe(true);
    expect(await stub.canPullVoiceTracks("ada", [{sessionId: "s2", trackName: "mic"}])).toBe(false);
  });

  it("hands back their sessions even when they had no socket open", async () => {
    const stub = workspaceRoom();
    await stub.registerVoiceSession("s1", "ada");
    expect(await stub.disconnectUser("ada")).toEqual(["s1"]);
    expect(await stub.disconnectUser("ada")).toEqual([]);
  });
});

describe("voice moderation in the room", () => {
  it("mutes someone at once, keeps them muted, and lifts it", async () => {
    const {stub, connect} = await workspaceWithSockets();
    await stub.registerVoiceSession("s1", "ada");
    await stub.registerVoiceSession("s2", "bob");
    const bob = await connect("bob");
    const ada = await connect("ada");
    ada.send({...inCall("s1"), muted: false});
    bob.send(inCall("s2"));
    await bob.next(lobbyIs([ada.connectionId, bob.connectionId]));

    await stub.setVoiceModeration("ada", {muted: true, deafened: false, by: "Bob"});
    // Older browsers understand voiceMute; newer ones also hear who did it.
    await ada.next(m => m.type === "voiceMute");
    expect(await ada.next(m => m.type === "voiceModerated")).toEqual({
      type: "voiceModerated",
      muted: true,
      deafened: false,
      by: "Bob",
    });
    const muted = await bob.next<VoiceState>(
      (m: VoiceState) => m.type === "voice" && m.rooms.lobby?.some(p => p.serverMuted) === true
    );
    const adaInCall = muted.rooms.lobby?.find(p => p.connectionId === ada.connectionId);
    expect(adaInCall).toMatchObject({muted: true, serverMuted: true});
    // Her mic isn't offered to anyone, so it isn't pulled even if her browser keeps sending.
    expect(adaInCall?.tracks.mic).toBeUndefined();
    expect(await stub.canPullVoiceTracks("bob", [{sessionId: "s1", trackName: "mic"}])).toBe(false);

    // Unmuting anyway is refused: still muted, and told to mute again.
    ada.send({...inCall("s1"), muted: false});
    await ada.next(m => m.type === "voiceMute");
    expect(await ada.next(m => m.type === "voiceModerated")).toMatchObject({muted: true});
    const still = await bob.next<VoiceState>(lobbyIs([ada.connectionId, bob.connectionId]));
    expect(still.rooms.lobby?.find(p => p.connectionId === ada.connectionId)?.muted).toBe(true);

    await stub.setVoiceModeration("ada", {muted: false, deafened: false, by: "Bob"});
    expect(await ada.next(m => m.type === "voiceModerated")).toMatchObject({muted: false});
    ada.send({...inCall("s1"), muted: false});
    const lifted = await bob.next<VoiceState>(
      (m: VoiceState) =>
        m.type === "voice" &&
        m.rooms.lobby?.find(p => p.connectionId === ada.connectionId)?.muted === false
    );
    const after = lifted.rooms.lobby?.find(p => p.connectionId === ada.connectionId);
    expect(after?.serverMuted).toBeUndefined();
    expect(after?.tracks.mic).toEqual({sessionId: "s1", trackName: "mic"});
  });

  it("keeps someone muted when they reconnect, and says so", async () => {
    const {stub, connect} = await workspaceWithSockets();
    await stub.registerVoiceSession("s1", "ada");
    await stub.setVoiceModeration("ada", {muted: true, deafened: true, by: "Bob"});
    const ada = await connect("ada");
    expect(await ada.next(m => m.type === "voiceModerated")).toEqual({
      type: "voiceModerated",
      muted: true,
      deafened: true,
      by: "Bob",
    });
    // An older browser, which says nothing of deafening, trying to talk.
    ada.send({...inCall("s1"), muted: false});
    const state = await ada.next<VoiceState>(lobbyIs([ada.connectionId]));
    expect(state.rooms.lobby?.[0]).toMatchObject({
      muted: true,
      deafened: true,
      serverMuted: true,
      serverDeafened: true,
    });
  });

  it("leaves everyone else alone", async () => {
    const {stub, connect} = await workspaceWithSockets();
    await stub.registerVoiceSession("s1", "ada");
    await stub.registerVoiceSession("s2", "bob");
    await stub.setVoiceModeration("ada", {muted: true, deafened: false, by: "Cy"});
    const bob = await connect("bob");
    // An older client: no deafened, no talk channel.
    bob.send({...inCall("s2"), muted: false});
    const state = await bob.next<VoiceState>(lobbyIs([bob.connectionId]));
    expect(state.rooms.lobby?.[0]).toMatchObject({muted: false, tracks: {mic: {sessionId: "s2"}}});
    expect(state.rooms.lobby?.[0]?.serverMuted).toBeUndefined();
    await expect(bob.next(m => m.type === "voiceMute", 200)).rejects.toThrow();
    await expect(bob.next(m => m.type === "voiceModerated", 200)).rejects.toThrow();
  });

  it("tells someone in a call to move, and only them", async () => {
    const {stub, connect} = await workspaceWithSockets();
    await stub.registerVoiceSession("s1", "ada");
    const ada = await connect("ada");
    const adaElsewhere = await connect("ada");
    ada.send(inCall("s1"));
    await ada.next(lobbyIs([ada.connectionId]));
    expect(await stub.moveVoiceUser("ada", "puzzle-1", "Bob")).toBe(true);
    expect(await ada.next(m => m.type === "voiceMoved")).toEqual({
      type: "voiceMoved",
      room: "puzzle-1",
      by: "Bob",
    });
    // Her other tab isn't in a call: it stays put.
    await expect(adaElsewhere.next(m => m.type === "voiceMoved", 200)).rejects.toThrow();
    expect(await stub.moveVoiceUser("bob", "puzzle-1", "Ada")).toBe(false);
  });

  it("takes someone out of their call, handing back its sessions to close", async () => {
    const {stub, connect} = await workspaceWithSockets();
    await stub.registerVoiceSession("s1", "ada");
    await stub.registerVoiceSession("t1", "ada");
    await stub.registerVoiceSession("s2", "bob");
    const bob = await connect("bob");
    const ada = await connect("ada");
    ada.send({...inCall("s1"), talk: "t1"});
    bob.send(inCall("s2"));
    await bob.next(lobbyIs([ada.connectionId, bob.connectionId]));

    // The call's session only: her talk connection still watches other calls.
    expect(await stub.disconnectVoiceUser("ada", "Bob")).toEqual(["s1"]);
    expect(await ada.next(m => m.type === "voiceDisconnected")).toEqual({
      type: "voiceDisconnected",
      by: "Bob",
    });
    await bob.next(lobbyIs([bob.connectionId]));
    expect(await stub.canPullVoiceTracks("ada", [{sessionId: "s2", trackName: "mic"}])).toBe(false);
    // Still in the workspace: the socket stays open, and she can join again.
    await stub.registerVoiceSession("s3", "ada");
    ada.send(inCall("s3"));
    await bob.next(lobbyIs([ada.connectionId, bob.connectionId]));
  });
});
