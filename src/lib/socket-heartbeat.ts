/**
 * Keeping a socket alive (see `keepAlive` in use-websocket.ts): the client sends `HEARTBEAT_PING`
 * now and then, and a room that supports it answers `HEARTBEAT_PONG` without waking up (its
 * `setWebSocketAutoResponse`). Bare strings, never JSON, so no app message can be mistaken for one.
 */
export const HEARTBEAT_PING = "ping";
export const HEARTBEAT_PONG = "pong";
/**
 * How often the client pings. Each ping is an incoming message the rooms are billed for, so this
 * is as rare as it can be: under Cloudflare's 100s idle cutoff, and well under the rooms' 3 minutes
 * without a ping before a socket counts as gone (background tabs' timers run late). A dead
 * connection is mostly noticed sooner anyway: the client also pings when the tab comes back into
 * view or the network returns (see `keepAlive`).
 */
export const HEARTBEAT_INTERVAL_MS = 50_000;
/** A ping unanswered this long means the connection is dead: the client drops it and reconnects. */
export const HEARTBEAT_TIMEOUT_MS = 20_000;
