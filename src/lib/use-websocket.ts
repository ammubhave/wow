import {useEffect, useMemo} from "react";
// react-use-websocket is CommonJS-only; its named export interops reliably (the default does not).
import {ReadyState} from "react-use-websocket/dist/lib/constants";
import {sharedWebSockets} from "react-use-websocket/dist/lib/globals";
import type {
  Options,
  SendMessage,
  WebSocketHook,
  WebSocketMessage,
} from "react-use-websocket/dist/lib/types";
import {useWebSocket as useWebSocketBase} from "react-use-websocket/dist/lib/use-websocket";

import {apiSocketProtocols} from "./api-endpoint";
import {REMOVED_CLOSE_CODE} from "./socket-close";
import {
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_PING,
  HEARTBEAT_PONG,
  HEARTBEAT_TIMEOUT_MS,
} from "./socket-heartbeat";

/**
 * react-use-websocket, reconnecting with backoff for as long as it takes (unless the room cut you
 * off for leaving the workspace, see REMOVED_CLOSE_CODE), and with its
 * `instanceof WebSocket` check off. Some browser extensions replace
 * `window.WebSocket`, which made that check throw an empty `Error` right after the socket opened,
 * leaving it without listeners: realtime updates silently stopped for those people.
 *
 * With `share`, messages go out on the socket the hooks share, not the library's own reference
 * to it (see `sharedSender`).
 *
 * With `keepAlive`, pings the room now and then and reconnects if it stops answering (see
 * `keepAlive`). Only for sockets whose room answers pings (setWebSocketAutoResponse with
 * HEARTBEAT_PING), or they'd reconnect every minute.
 */
export function useWebSocket<T = unknown>(
  url: string | (() => string | Promise<string>) | null,
  {keepAlive: withKeepAlive = false, ...options}: Options & {keepAlive?: boolean} = {},
  connect = true
): WebSocketHook<T> {
  const socket = useWebSocketBase<T>(
    url,
    {
      skipAssert: true,
      reconnectAttempts: Infinity,
      reconnectInterval,
      // Signs in with the extension's access token, if it has one (see api-endpoint.ts).
      protocols: apiSocketProtocols(),
      ...options,
      // A pong is never anyone's message (whichever hook on a shared socket asked for pings).
      onMessage: event => {
        if (event.data !== HEARTBEAT_PONG) options.onMessage?.(event);
      },
      filter: event => event.data !== HEARTBEAT_PONG && (options.filter?.(event) ?? true),
      // Cut off for no longer being in the workspace: trying again would only be refused.
      shouldReconnect: event =>
        event.code !== REMOVED_CLOSE_CODE && (options.shouldReconnect?.(event) ?? false),
    },
    connect
  );
  // The library keys shared sockets by the URL as given (unless it rewrites it, as for these).
  const sharedUrl =
    options.share && typeof url === "string" && !options.queryParams && !options.fromSocketIO
      ? url
      : null;
  const {getWebSocket} = socket;
  useEffect(() => {
    if (!withKeepAlive || socket.readyState !== ReadyState.OPEN) return;
    // The socket itself: a shared one's `getWebSocket` is a proxy that refuses method calls.
    const raw = sharedUrl === null ? getWebSocket() : sharedWebSockets[sharedUrl];
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a browser WebSocket here.
    if (raw) keepAlive(raw as unknown as KeepAliveSocket);
  }, [withKeepAlive, socket.readyState, sharedUrl, getWebSocket]);
  // Memoized by hand on purpose: the sender holds what's queued while the socket is closed, so it
  // must never be recreated (the compiler's memoization is an optimization, not a promise).
  const sender = useMemo(
    () => (sharedUrl === null ? null : sharedSender(() => sharedWebSockets[sharedUrl])),
    [sharedUrl]
  );
  const {sendMessage: baseSend, readyState} = socket;
  // Every hook on a shared socket hears when it opens, so this sends what was queued while closed.
  useEffect(() => {
    if (readyState === ReadyState.OPEN) sender?.flush();
  }, [readyState, sender]);
  const sendMessage: SendMessage = (message, keep) =>
    sender ? sender.send(message, keep) : baseSend(message, keep);
  const sendJsonMessage = (message: unknown, keep?: boolean) =>
    sendMessage(JSON.stringify(message), keep);
  return {...socket, sendMessage, sendJsonMessage};
}

// The library's own sends are typed this loosely too.
type SocketLike = {readyState: number; send?(message: WebSocketMessage): void};

/**
 * Sends on whatever socket `current` returns now, queueing (when `keep`) while it isn't open,
 * until `flush`.
 *
 * Hooks sharing a socket each schedule their own reconnect when it drops; the first to fire opens
 * the new socket, and the rest join it only when their own timers fire, up to seconds later. The
 * library tells every hook the new socket is open right away, but until then a hook's `sendMessage`
 * still points at the closed one and queues its messages, and once it joins it's already "open",
 * so they're never sent. That's how a reconnect dropped you from the call list about half the
 * time: VoiceProvider resent your call state on the old socket, and the room never heard it.
 */
export function sharedSender(current: () => SocketLike | undefined) {
  const queue: WebSocketMessage[] = [];
  const open = () => {
    const socket = current();
    return socket?.readyState === ReadyState.OPEN && socket.send ? socket : undefined;
  };
  return {
    send(message: WebSocketMessage, keep = true) {
      const socket = open();
      if (!socket) {
        if (keep) queue.push(message);
        return;
      }
      // Anything still queued goes first, so an older message never lands after a newer one.
      for (const queued of queue.splice(0)) socket.send!(queued);
      socket.send!(message);
    },
    flush() {
      const socket = open();
      if (socket) for (const message of queue.splice(0)) socket.send!(message);
    },
  };
}

/** The parts of a WebSocket `keepAlive` uses (the library's handlers are its `on…` properties). */
export type KeepAliveSocket = {
  readyState: number;
  send(message: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "message" | "close", listener: () => void): void;
  onopen: unknown;
  onmessage: unknown;
  onerror: unknown;
  onclose: ((event: Pick<CloseEvent, "code" | "reason" | "wasClean">) => void) | null;
};

/** WebSocket.OPEN (the library's ReadyState is an enum of the same numbers). */
const OPEN = 1;

/** Sockets being kept alive, so hooks sharing one don't each ping it. */
const keptAlive = new WeakSet<object>();

/**
 * Pings `ws` every HEARTBEAT_INTERVAL_MS, and at once when the tab comes back into view or the
 * network comes back (when a dead connection is most likely). If a ping goes unanswered (nothing
 * at all heard since) for HEARTBEAT_TIMEOUT_MS, the connection is dead (a laptop that slept, a
 * network that changed) though the browser may not notice for minutes: it's dropped and the hooks
 * reconnect.
 *
 * Dropping it doesn't wait for the browser's close handshake, which never completes on a dead
 * connection: the library's handlers are detached (so nothing late from the old socket gets
 * applied on top of the new one's state) and its close handler is called right away.
 */
export function keepAlive(
  ws: KeepAliveSocket,
  interval = HEARTBEAT_INTERVAL_MS,
  timeout = HEARTBEAT_TIMEOUT_MS
) {
  if (keptAlive.has(ws)) return;
  keptAlive.add(ws);
  let heardAt = Date.now();
  let pingedAt: number | undefined;
  let stopped = false;
  ws.addEventListener("message", () => {
    heardAt = Date.now();
  });
  const waiting = () => pingedAt !== undefined && heardAt < pingedAt;
  const stop = () => {
    stopped = true;
    clearInterval(timer);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
    }
  };
  // Timers are throttled in background tabs, so this judges by when the last ping went out, not
  // by how often it runs.
  const check = () => {
    if (stopped || ws.readyState !== OPEN) return;
    if (!waiting() || Date.now() - pingedAt! < timeout) return;
    stop();
    const onclose = ws.onclose;
    // The library's own handlers, which it sets this way.
    // oxlint-disable-next-line unicorn/prefer-add-event-listener
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try {
      ws.close(4000, "Heartbeat timed out");
    } catch {
      // Already closing.
    }
    onclose?.({code: 4000, reason: "Heartbeat timed out", wasClean: false});
  };
  const ping = () => {
    if (stopped || ws.readyState !== OPEN) return;
    // Waiting on an answer: don't move the goalposts.
    if (waiting()) return check();
    try {
      ws.send(HEARTBEAT_PING);
      pingedAt = Date.now();
      setTimeout(check, timeout);
    } catch {
      // Closing; its close handler reconnects.
    }
  };
  const onWake = () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") ping();
  };
  const timer = setInterval(ping, interval);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
  }
  ws.addEventListener("close", stop);
}

/**
 * Milliseconds before reconnect attempt `attempt` (from 0; it resets once connected): 1s, 2s, 4s…
 * up to 30s, each randomly 50–150% of that. The library's default (every 5s, giving up after 20
 * tries) had every client retry in lockstep after a deploy, and stop for good after ~100s.
 */
function reconnectInterval(attempt: number) {
  return Math.min(30_000, 1000 * 2 ** attempt) * (0.5 + Math.random());
}
