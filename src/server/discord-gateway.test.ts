import {describe, expect, it, vi} from "vite-plus/test";

import {GATEWAY_INTENTS, type GatewaySocket, readVoiceStates} from "./discord-gateway";

/** A stand-in gateway socket: what the code sent, and a way to send it Discord's messages. */
function fakeSocket() {
  const listeners = new Map<string, ((event: any) => void)[]>();
  const sent: any[] = [];
  const socket: GatewaySocket & {closed?: number} = {
    send: data => sent.push(JSON.parse(data)),
    close(code) {
      socket.closed = code;
    },
    addEventListener(type: string, listener: (event: any) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
  };
  const emit = (type: string, event: unknown) => {
    for (const listener of listeners.get(type) ?? []) listener(event);
  };
  const receive = (payload: object) => emit("message", {data: JSON.stringify(payload)});
  return {socket, sent, receive, emit};
}

const ready = (...ids: string[]) => ({
  op: 0,
  s: 1,
  t: "READY",
  d: {guilds: ids.map(id => ({id, unavailable: true}))},
});
const guild = (id: string, channels: (string | null)[]) => ({
  op: 0,
  s: 2,
  t: "GUILD_CREATE",
  d: {id, voice_states: channels.map((channel_id, i) => ({user_id: `u${i}`, channel_id}))},
});

describe("readVoiceStates", () => {
  it("identifies, then collects each server's occupied voice channels", async () => {
    const {socket, sent, receive} = fakeSocket();
    const result = readVoiceStates(socket, "bot-token");
    receive({op: 10, d: {heartbeat_interval: 41250}});
    expect(sent[0]).toMatchObject({op: 2, d: {token: "bot-token", intents: GATEWAY_INTENTS}});
    receive(ready("g1", "g2"));
    receive(guild("g1", ["v1", "v1", null]));
    receive(guild("g2", []));
    const guilds = await result;
    expect(guilds.get("g1")).toEqual(new Set(["v1"]));
    expect(guilds.get("g2")).toEqual(new Set());
    expect(socket.closed).toBe(1000);
  });

  it("leaves out a server that doesn't arrive in time (unknown, not empty)", async () => {
    vi.useFakeTimers();
    try {
      const {socket, receive} = fakeSocket();
      const result = readVoiceStates(socket, "t", {timeoutMs: 1000});
      receive({op: 10, d: {heartbeat_interval: 41250}});
      receive(ready("g1", "g2"));
      receive(guild("g1", ["v1"]));
      // In an outage: no state.
      receive({op: 0, t: "GUILD_CREATE", d: {id: "g2", unavailable: true}});
      await vi.advanceTimersByTimeAsync(1000);
      const guilds = await result;
      expect([...guilds.keys()]).toEqual(["g1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails when Discord refuses the session", async () => {
    const {socket, receive} = fakeSocket();
    const result = readVoiceStates(socket, "t");
    receive({op: 10, d: {heartbeat_interval: 41250}});
    receive({op: 9, d: false});
    await expect(result).rejects.toThrow(/op 9/);
    expect(socket.closed).toBe(1000);
  });

  it("fails when the connection closes first", async () => {
    const {socket, emit} = fakeSocket();
    const result = readVoiceStates(socket, "t");
    emit("close", {code: 4004});
    await expect(result).rejects.toThrow(/closed/);
  });
});
