/**
 * Keeping a socket alive (see `keepAlive` in use-websocket.ts): the client sends `HEARTBEAT_PING`
 * now and then, and a room that supports it answers `HEARTBEAT_PONG` without waking up (its
 * `setWebSocketAutoResponse`). Bare strings, never JSON, so no app message can be mistaken for one.
 */
export const HEARTBEAT_PING = "ping";
export const HEARTBEAT_PONG = "pong";
/** How often the client pings. */
export const HEARTBEAT_INTERVAL_MS = 20_000;
/** A ping unanswered this long means the connection is dead: the client drops it and reconnects. */
export const HEARTBEAT_TIMEOUT_MS = 45_000;
