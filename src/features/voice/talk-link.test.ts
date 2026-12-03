import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {TALK_HEARD_FOR_MS, TALK_IDLE_MS, TalkLink} from "./talk-link";

/** A data channel the test can open and send on by hand. */
class FakeChannel extends EventTarget {
  readyState: RTCDataChannelState = "connecting";
  sent: string[] = [];
  constructor(
    public label: string,
    public id: number
  ) {
    super();
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = "closed";
  }
  open() {
    this.readyState = "open";
    this.dispatchEvent(new Event("open"));
  }
  receive(data: string) {
    this.dispatchEvent(Object.assign(new Event("message"), {data}));
  }
}

/** A peer connection that connects as soon as it has answered the SFU's offer. */
class FakePeerConnection extends EventTarget {
  connectionState: RTCPeerConnectionState = "new";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  channels: FakeChannel[] = [];
  closed = false;
  async setRemoteDescription(description: RTCSessionDescriptionInit) {
    this.remoteDescription = description;
  }
  async createAnswer() {
    return {type: "answer" as const, sdp: "answer-sdp"};
  }
  async setLocalDescription(description: RTCSessionDescriptionInit) {
    this.localDescription = description;
    queueMicrotask(() => this.setState("connected"));
  }
  createDataChannel(label: string, {id}: RTCDataChannelInit) {
    const channel = new FakeChannel(label, id!);
    this.channels.push(channel);
    return channel as unknown as RTCDataChannel;
  }
  close() {
    this.closed = true;
  }
  setState(state: RTCPeerConnectionState) {
    this.connectionState = state;
    this.dispatchEvent(new Event("connectionstatechange"));
  }
  channel(label: string) {
    return this.channels.find(c => c.label === label && c.readyState !== "closed");
  }
}

type Call = {method: string; path: string; body: unknown};

/** The voice proxy: answers like the SFU, and records what it was asked. */
function fakeSfu() {
  const calls: Call[] = [];
  let sessions = 0;
  let nextChannelId = 1;
  const missing = new Set<string>();
  /** Sessions the proxy no longer knows as yours. */
  const refused = new Set<string>();
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace("/api/voice/w", "");
    const method = init?.method ?? "GET";
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({method, path, body});
    const json = (value: unknown) => new Response(JSON.stringify(value));
    if (path === "/sessions/new") return json({sessionId: `s${++sessions}`});
    const session = /^\/sessions\/([^/]+)\//.exec(path)?.[1];
    if (session && refused.has(session)) {
      return new Response(JSON.stringify({errorCode: "forbidden"}), {status: 403});
    }
    if (path === "/generate-ice-servers") return json({iceServers: []});
    if (path.endsWith("/datachannels/establish")) {
      return json({
        requiresImmediateRenegotiation: true,
        sessionDescription: {type: "offer", sdp: "offer-sdp"},
        dataChannel: {id: 0},
      });
    }
    if (path.endsWith("/renegotiate") || path.endsWith("/datachannels/close")) return json({});
    if (path.endsWith("/datachannels/new")) {
      const {dataChannels} = body as {dataChannels: {location: string; sessionId?: string}[]};
      return json({
        dataChannels: dataChannels.map(channel =>
          channel.sessionId && missing.has(channel.sessionId)
            ? {...channel, errorCode: "not_found"}
            : {...channel, id: nextChannelId++}
        ),
      });
    }
    return new Response(null, {status: 404});
  });
  return {calls, fetch, missing, refused};
}

function setup() {
  const sfu = fakeSfu();
  const pcs: FakePeerConnection[] = [];
  const published: (string | undefined)[] = [];
  const talking = new Set<string>();
  const link = new TalkLink({
    prefix: "/api/voice/w",
    fetch: sfu.fetch,
    createPeerConnection: () => {
      const pc = new FakePeerConnection();
      pcs.push(pc);
      return pc as unknown as RTCPeerConnection;
    },
    onPublished: sessionId => published.push(sessionId),
    onTalk: (sessionId, isTalking) => {
      if (isTalking) talking.add(sessionId);
      else talking.delete(sessionId);
    },
  });
  return {sfu, pcs, published, talking, link};
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("TalkLink", () => {
  it("connects only once something needs it", async () => {
    const {sfu, link} = setup();
    link.update({publish: false, watch: []});
    await settle();
    expect(sfu.calls).toEqual([]);
    link.close();
  });

  it("sets up the data transport by answering the SFU's offer", async () => {
    const {sfu, pcs, link} = setup();
    link.update({publish: false, watch: ["other"]});
    await settle();
    expect(sfu.calls.slice(0, 4).map(c => `${c.method} ${c.path}`)).toEqual([
      "POST /sessions/new",
      "GET /generate-ice-servers",
      "POST /sessions/s1/datachannels/establish",
      "PUT /sessions/s1/renegotiate",
    ]);
    expect(sfu.calls[2]!.body).toEqual({
      dataChannel: {location: "remote", dataChannelName: "server-events"},
    });
    expect(pcs[0]!.remoteDescription).toEqual({type: "offer", sdp: "offer-sdp"});
    expect(sfu.calls[3]!.body).toEqual({sessionDescription: {type: "answer", sdp: "answer-sdp"}});
    // The SFU opens its `server-events` channel itself: making it here too is refused by Chrome.
    expect(pcs[0]!.channel("server-events")).toBeUndefined();
    link.close();
  });

  it("publishes your talk channel while in a call, and says when you talk", async () => {
    const {sfu, pcs, published, link} = setup();
    link.update({publish: true, watch: []});
    await settle();
    expect(sfu.calls.at(-1)).toMatchObject({
      method: "POST",
      path: "/sessions/s1/datachannels/new",
      body: {dataChannels: [{location: "local", dataChannelName: "talk"}]},
    });
    expect(published).toEqual(["s1"]);
    const channel = pcs[0]!.channel("talk")!;
    channel.open();
    expect(channel.sent).toEqual(["0"]);

    link.setTalking(true);
    expect(channel.sent.at(-1)).toBe("1");
    // Said again while talking, for anyone who starts listening meanwhile.
    const before = channel.sent.length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(channel.sent.length - before).toBe(3);
    link.setTalking(false);
    expect(channel.sent.at(-1)).toBe("0");
    const after = channel.sent.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(channel.sent.length).toBe(after);

    // Leaving the call stops publishing.
    link.update({publish: false, watch: []});
    await settle();
    expect(published).toEqual(["s1", undefined]);
    expect(channel.readyState).toBe("closed");
    expect(sfu.calls.at(-1)).toMatchObject({
      method: "PUT",
      path: "/sessions/s1/datachannels/close",
    });
    link.close();
  });

  it("pulls others' talk channels and hears them start and stop", async () => {
    const {sfu, pcs, talking, link} = setup();
    link.update({publish: false, watch: ["ada", "bob"]});
    await settle();
    expect(sfu.calls.at(-1)).toMatchObject({
      path: "/sessions/s1/datachannels/new",
      body: {
        dataChannels: [
          {location: "remote", sessionId: "ada", dataChannelName: "talk"},
          {location: "remote", sessionId: "bob", dataChannelName: "talk"},
        ],
      },
    });
    const ada = pcs[0]!.channel("talk:ada")!;
    ada.receive("1");
    expect([...talking]).toEqual(["ada"]);
    ada.receive("0");
    expect([...talking]).toEqual([]);

    // A "talking" that isn't said again wears off (a lost "stopped", or they crashed).
    ada.receive("1");
    await vi.advanceTimersByTimeAsync(TALK_HEARD_FOR_MS - 100);
    expect(talking.has("ada")).toBe(true);
    ada.receive("1");
    await vi.advanceTimersByTimeAsync(TALK_HEARD_FOR_MS - 100);
    expect(talking.has("ada")).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(talking.has("ada")).toBe(false);

    // Someone who leaves is dropped, and isn't talking any more.
    ada.receive("1");
    link.update({publish: false, watch: ["bob"]});
    await settle();
    expect(talking.has("ada")).toBe(false);
    expect(ada.readyState).toBe("closed");
    expect(sfu.calls.at(-1)).toMatchObject({
      method: "PUT",
      path: "/sessions/s1/datachannels/close",
      body: {dataChannels: [{id: ada.id}]},
    });
    link.close();
  });

  it("never pulls its own channel", async () => {
    const {sfu, link} = setup();
    link.update({publish: true, watch: []});
    await settle();
    const count = sfu.calls.length;
    link.update({publish: true, watch: ["s1"]});
    await settle();
    expect(sfu.calls.length).toBe(count);
    link.close();
  });

  it("tries a pull again later when its channel isn't there yet", async () => {
    const {sfu, pcs, link} = setup();
    sfu.missing.add("ada");
    link.update({publish: false, watch: ["ada"]});
    await settle();
    expect(pcs[0]!.channel("talk:ada")).toBeUndefined();
    sfu.missing.delete("ada");
    await vi.advanceTimersByTimeAsync(5000);
    expect(pcs[0]!.channel("talk:ada")).toBeDefined();
    link.close();
  });

  it("reconnects on a new session after losing the connection", async () => {
    const {pcs, published, talking, link} = setup();
    link.update({publish: true, watch: ["ada"]});
    await settle();
    pcs[0]!.channel("talk:ada")!.receive("1");
    expect(talking.has("ada")).toBe(true);

    pcs[0]!.setState("failed");
    expect(talking.has("ada")).toBe(false);
    expect(published).toEqual(["s1", undefined]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(pcs).toHaveLength(2);
    expect(published).toEqual(["s1", undefined, "s2"]);
    expect(pcs[1]!.channel("talk:ada")).toBeDefined();
    link.close();
  });

  it("starts over on a new session when the proxy no longer knows its session", async () => {
    const {sfu, pcs, link} = setup();
    link.update({publish: false, watch: ["ada"]});
    await settle();
    expect(pcs[0]!.channel("talk:ada")).toBeDefined();
    sfu.refused.add("s1");
    link.update({publish: false, watch: ["ada", "bo"]});
    await settle();
    expect(pcs[0]!.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(pcs).toHaveLength(2);
    expect(pcs[1]!.channel("talk:ada")).toBeDefined();
    expect(pcs[1]!.channel("talk:bo")).toBeDefined();
    link.close();
  });

  it("lets the connection go a while after nothing needs it", async () => {
    const {pcs, link} = setup();
    link.update({publish: false, watch: ["ada"]});
    await settle();
    link.update({publish: false, watch: []});
    await vi.advanceTimersByTimeAsync(TALK_IDLE_MS - 1000);
    expect(pcs[0]!.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(pcs[0]!.closed).toBe(true);
    link.close();
  });

  it("starts over on a new session when asked", async () => {
    const {pcs, published, link} = setup();
    link.update({publish: true, watch: []});
    await settle();
    link.restart();
    await settle();
    expect(pcs[0]!.closed).toBe(true);
    expect(published).toEqual(["s1", undefined, "s2"]);
    link.close();
  });
});
