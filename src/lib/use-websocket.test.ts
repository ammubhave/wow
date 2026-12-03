import {createOrJoinSocket} from "react-use-websocket/dist/lib/create-or-join";
import {sharedWebSockets} from "react-use-websocket/dist/lib/globals";
import type {Options, WebSocketLike} from "react-use-websocket/dist/lib/types";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {HEARTBEAT_PING} from "./socket-heartbeat";
import {
  keepAlive,
  type KeepAliveSocket,
  NO_SOCKET_MS,
  sharedSender,
  STUCK_MS,
  watchShared,
} from "./use-websocket";

/** A socket the test opens and drops by hand. */
class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = 0;
  sent: unknown[] = [];
  onopen?: (event: object) => void;
  onclose?: (event: object) => void;
  onmessage?: (event: object) => void;
  onerror?: (event: object) => void;
  constructor(public url: string) {
    sockets.push(this);
  }
  send(message: unknown) {
    if (this.readyState !== 1) throw new Error("Sent on a socket that isn't open");
    this.sent.push(message);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({code: 1006});
  }
}

let sockets: FakeSocket[] = [];

describe("sharedSender", () => {
  it("sends on the current socket, queueing while it isn't open", () => {
    let socket: FakeSocket | undefined;
    const sender = sharedSender(() => socket);
    sender.send("a");
    socket = new FakeSocket("ws://x");
    sender.send("b");
    sender.send("dropped", false);
    socket.open();
    // Queued messages go out before a newer one, in the order they were sent.
    sender.send("c");
    expect(socket.sent).toEqual(["a", "b", "c"]);
    sender.flush();
    expect(socket.sent).toEqual(["a", "b", "c"]);
    socket.drop();
    sender.send("d");
    socket = new FakeSocket("ws://x");
    socket.open();
    sender.flush();
    expect(socket.sent).toEqual(["d"]);
  });
});

// The library's own sharing, without React: two hooks on one URL, as WorkspaceProvider and
// VoiceProvider share the workspace socket.
describe("a shared socket reconnected by another hook", () => {
  const url = "ws://x/api/workspaces/a?diffs";
  const realWebSocket = globalThis.WebSocket;
  beforeEach(() => {
    sockets = [];
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a stand-in for the browser's.
    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
  });
  afterEach(() => {
    globalThis.WebSocket = realWebSocket;
    delete sharedWebSockets[url];
  });

  /** One hook: its own reference to the socket, and its own (here, manual) reconnect. */
  function hook() {
    const webSocketRef: {current: WebSocketLike | null} = {current: null};
    const startRef = {current: () => {}};
    // Reconnecting is left to the test, to choose which hook goes first.
    const optionsRef = {current: {share: true, shouldReconnect: () => false} satisfies Options};
    const join = () =>
      createOrJoinSocket(
        webSocketRef,
        url,
        () => {},
        optionsRef,
        () => {},
        startRef,
        {current: 0},
        {current: Date.now()},
        () => {}
      );
    let leave = join();
    startRef.current = () => {
      leave();
      leave = join();
    };
    return {webSocketRef, reconnect: () => startRef.current(), leave: () => leave()};
  }

  it("sends on the new socket before this hook's own reconnect", () => {
    const workspace = hook();
    const voice = hook();
    const send = sharedSender(() => sharedWebSockets[url]);
    sockets[0]!.open();
    send.send("in the call");
    expect(sockets[0]!.sent).toEqual(["in the call"]);

    sockets[0]!.drop();
    send.send("queued while closed");
    // The workspace hook's timer fires first and opens a new socket; voice's hasn't fired yet.
    workspace.reconnect();
    sockets[1]!.open();
    // The library still has voice pointing at the closed socket (the bug)...
    expect(voice.webSocketRef.current).toBe(sockets[0]);
    // ...but the shared sender goes through the new one.
    send.flush();
    send.send("in the call again");
    expect(sockets[1]!.sent).toEqual(["queued while closed", "in the call again"]);

    // Voice's own timer joins the same socket rather than opening another.
    voice.reconnect();
    expect(sockets).toHaveLength(2);
    workspace.leave();
    voice.leave();
  });
});

/** A socket for keepAlive: records pings, and the test answers (or doesn't). */
function aliveSocket() {
  const listeners: Record<string, (() => void)[]> = {message: [], close: []};
  const closes: {code: number}[] = [];
  const socket = {
    readyState: 1,
    sent: [] as string[],
    closed: false,
    send(message: string) {
      this.sent.push(message);
    },
    close() {
      this.closed = true;
      this.readyState = 2;
    },
    addEventListener(type: "message" | "close", listener: () => void) {
      listeners[type]!.push(listener);
    },
    onopen: null as unknown,
    onmessage: (() => {}) as unknown,
    onerror: null as unknown,
    onclose: ((event: {code: number}) => void closes.push(event)) as KeepAliveSocket["onclose"],
    hear: () => listeners.message!.forEach(listener => listener()),
    closes,
  };
  return socket;
}

describe("keepAlive", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("pings, and leaves a socket that answers alone", () => {
    const socket = aliveSocket();
    keepAlive(socket, 20_000, 45_000);
    // Two hooks on one shared socket: one set of pings.
    keepAlive(socket, 20_000, 45_000);
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(20_000);
      socket.hear();
    }
    expect(socket.sent).toEqual(Array(10).fill(HEARTBEAT_PING));
    expect(socket.closed).toBe(false);
  });

  it("drops a socket that stops answering, and reconnects at once", () => {
    const socket = aliveSocket();
    const onmessage = socket.onmessage;
    keepAlive(socket, 20_000, 45_000);
    vi.advanceTimersByTime(20_000);
    expect(socket.sent).toEqual([HEARTBEAT_PING]);
    // No answer: no more pings meanwhile, and not dropped before the timeout.
    vi.advanceTimersByTime(40_000);
    expect(socket.sent).toEqual([HEARTBEAT_PING]);
    expect(socket.closed).toBe(false);
    vi.advanceTimersByTime(20_000);
    expect(socket.closed).toBe(true);
    // The library's close handler ran (it reconnects) without waiting for the browser's, and
    // nothing late from this socket reaches the library.
    expect(socket.closes).toEqual([expect.objectContaining({code: 4000})]);
    expect(socket.onclose).toBeNull();
    expect(socket.onmessage).toBeNull();
    expect(onmessage).not.toBeNull();
  });

  it("pings at once when the tab comes back into view, and drops it soon if dead", () => {
    const page = Object.assign(new EventTarget(), {visibilityState: "visible"});
    vi.stubGlobal("document", page);
    vi.stubGlobal("window", new EventTarget());
    try {
      const socket = aliveSocket();
      keepAlive(socket, 50_000, 20_000);
      vi.advanceTimersByTime(10_000);
      page.dispatchEvent(new Event("visibilitychange"));
      expect(socket.sent).toEqual([HEARTBEAT_PING]);
      // A laptop that slept: no answer, dropped after the timeout, not at the next interval.
      vi.advanceTimersByTime(20_000);
      expect(socket.closed).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("isn't fooled by throttled timers in a background tab", () => {
    const socket = aliveSocket();
    keepAlive(socket, 20_000, 45_000);
    vi.advanceTimersByTime(20_000);
    socket.hear();
    // The timer next runs over a minute later, long after the last answer: the socket is fine.
    vi.setSystemTime(Date.now() + 60_000);
    vi.advanceTimersByTime(20_000);
    expect(socket.closed).toBe(false);
    expect(socket.sent).toEqual([HEARTBEAT_PING, HEARTBEAT_PING]);
    // But a ping still unanswered when it next runs is.
    vi.setSystemTime(Date.now() + 60_000);
    vi.advanceTimersByTime(20_000);
    expect(socket.closed).toBe(true);
  });
});

describe("watchShared", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A shared socket and a hook's view of it, both set by hand; and what the watchdog did. */
  function watch() {
    const state = {raw: undefined as FakeSocket | undefined, hook: 0, cutOff: false};
    const done: string[] = [];
    const stop = watchShared(
      () => state.raw,
      () => state.hook,
      {
        isCutOff: () => state.cutOff,
        forget: stuck => done.push(stuck === state.raw ? "forget" : "forget other"),
        restart: () => done.push("restart"),
      }
    );
    return {state, done, stop};
  }
  /** A socket with the library's close handler on it, which records the close it's told of. */
  function libSocket(readyState: number) {
    const raw = Object.assign(new FakeSocket("u"), {readyState});
    const heard: number[] = [];
    raw.onclose = (event: object) => heard.push((event as {code: number}).code);
    raw.onmessage = () => {};
    return {raw, heard};
  }

  it("leaves an open socket alone", () => {
    const {state, done, stop} = watch();
    state.raw = libSocket(1).raw;
    state.hook = 1;
    vi.advanceTimersByTime(10 * STUCK_MS);
    expect(done).toEqual([]);
    stop();
  });

  it("drops an open socket the hook never heard open, so every hook starts over", () => {
    const {state, done, stop} = watch();
    const {raw, heard} = libSocket(1);
    state.raw = raw;
    // Noticed at the first check; fixed once it's lasted STUCK_MS.
    vi.advanceTimersByTime(STUCK_MS);
    expect(heard).toEqual([]);
    vi.advanceTimersByTime(5000);
    expect(heard).toEqual([4000]);
    expect(raw.onmessage).toBeNull();
    expect(done).toEqual([]);
    stop();
  });

  it("drops a socket stuck connecting", () => {
    const {state, stop} = watch();
    const {raw, heard} = libSocket(0);
    state.raw = raw;
    vi.advanceTimersByTime(STUCK_MS + 5000);
    expect(heard).toEqual([4000]);
    expect(raw.readyState).toBe(3);
    stop();
  });

  it("forgets and replaces a closed socket the library never attached a close handler to", () => {
    const {state, done, stop} = watch();
    const raw = Object.assign(new FakeSocket("u"), {readyState: 3});
    raw.onmessage = () => {};
    state.raw = raw;
    state.hook = 1; // The hooks still think it's open.
    vi.advanceTimersByTime(STUCK_MS + 5000);
    expect(done).toEqual(["forget", "restart"]);
    expect(raw.onmessage).toBeNull();
    stop();
  });

  it("gives a socket that's just replaced the old one its own time", () => {
    const {state, done, stop} = watch();
    state.raw = libSocket(0).raw;
    vi.advanceTimersByTime(STUCK_MS - 5000);
    // Another hook on it replaced it a moment ago.
    const fresh = libSocket(0);
    state.raw = fresh.raw;
    vi.advanceTimersByTime(STUCK_MS - 5000);
    expect(fresh.heard).toEqual([]);
    expect(done).toEqual([]);
    stop();
  });

  it("waits out the library's reconnect before opening a socket itself", () => {
    const {state, done, stop} = watch();
    state.hook = 3;
    vi.advanceTimersByTime(NO_SOCKET_MS);
    expect(done).toEqual([]);
    vi.advanceTimersByTime(5000);
    expect(done).toEqual(["restart"]);
    stop();
  });

  it("reopens for a hook left open with no socket (a close it never heard)", () => {
    const {state, done, stop} = watch();
    state.hook = 1;
    vi.advanceTimersByTime(NO_SOCKET_MS + 5000);
    expect(done).toEqual(["restart"]);
    stop();
  });

  it("leaves alone a hook the room cut off for good", () => {
    const {state, done, stop} = watch();
    state.hook = 3;
    state.cutOff = true;
    vi.advanceTimersByTime(10 * NO_SOCKET_MS);
    expect(done).toEqual([]);
    stop();
  });
});
