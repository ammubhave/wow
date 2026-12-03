/**
 * Who is in which voice channel, from Discord's gateway. The REST API can't list a channel's
 * members (only one person's voice state at a time, by their user id), and WOW keeps no gateway
 * connection open; so this opens a session just long enough for Discord to send each server's
 * state (GUILD_CREATE, which lists everyone in a voice channel), then closes it.
 *
 * Each session counts against the bot's daily session starts (1000 a day; running out resets the
 * bot's token), so callers check what's left first and keep the result for a while (see
 * DiscordClient.occupiedVoiceChannels).
 */

/** The socket this reads from: a Workers WebSocket, or a stand-in in tests. */
export type GatewaySocket = {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "message", listener: (event: {data: unknown}) => void): void;
  addEventListener(type: "close" | "error", listener: (event: unknown) => void): void;
};

/** GUILDS (servers and their channels) and GUILD_VOICE_STATES (who's in voice); not privileged. */
export const GATEWAY_INTENTS = (1 << 0) | (1 << 7);

type GatewayPayload = {op: number; d?: any; s?: number | null; t?: string | null};

/**
 * Identifies on `socket` and collects, for each server the bot is in, the voice channels someone is
 * connected to. Resolves once every server Discord said it would send has arrived, or with those
 * that did by `timeoutMs` (one missing is unknown, not empty); rejects if Discord ends the session
 * first. Closes the socket either way.
 */
export function readVoiceStates(
  socket: GatewaySocket,
  token: string,
  {timeoutMs = 15_000}: {timeoutMs?: number} = {}
): Promise<Map<string, Set<string>>> {
  const guilds = new Map<string, Set<string>>();
  let expected: Set<string> | undefined;
  let sequence: number | null = null;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  return new Promise<Map<string, Set<string>>>((resolve, reject) => {
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearInterval(heartbeat);
      clearTimeout(timeout);
      try {
        socket.close(1000, "done");
      } catch {
        // Already closed.
      }
      if (error) reject(error);
      else resolve(guilds);
    };
    timeout = setTimeout(() => finish(), timeoutMs);
    socket.addEventListener("close", () => finish(new Error("Discord closed the gateway session")));
    socket.addEventListener("error", () => finish(new Error("The gateway connection failed")));
    socket.addEventListener("message", event => {
      if (done || typeof event.data !== "string") return;
      let payload: GatewayPayload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      if (typeof payload.s === "number") sequence = payload.s;
      switch (payload.op) {
        // Hello: identify, and keep the session alive for however long this takes.
        case 10: {
          const interval = Number(payload.d?.heartbeat_interval);
          if (Number.isFinite(interval) && interval > 0) {
            heartbeat = setInterval(
              () => socket.send(JSON.stringify({op: 1, d: sequence})),
              interval
            );
          }
          socket.send(
            JSON.stringify({
              op: 2,
              d: {
                token,
                intents: GATEWAY_INTENTS,
                properties: {os: "linux", browser: "wow", device: "wow"},
              },
            })
          );
          return;
        }
        // Heartbeat asked for now.
        case 1:
          socket.send(JSON.stringify({op: 1, d: sequence}));
          return;
        // Reconnect, or invalid session (identifying too often, say): this session is over.
        case 7:
        case 9:
          finish(new Error(`Discord ended the gateway session (op ${payload.op})`));
          return;
        case 0:
          break;
        default:
          return;
      }
      if (payload.t === "READY") {
        const listed: unknown = payload.d?.guilds;
        expected = new Set(
          Array.isArray(listed)
            ? listed.flatMap(guild => (typeof guild?.id === "string" ? [guild.id] : []))
            : []
        );
        for (const id of guilds.keys()) expected.delete(id);
        if (expected.size === 0) finish();
        return;
      }
      if (payload.t === "GUILD_CREATE" && typeof payload.d?.id === "string") {
        // A server in an outage comes without its state: unknown, so left out.
        if (payload.d.unavailable) return;
        const states: unknown = payload.d.voice_states;
        guilds.set(
          payload.d.id,
          new Set(
            Array.isArray(states)
              ? states.flatMap(state =>
                  typeof state?.channel_id === "string" ? [state.channel_id] : []
                )
              : []
          )
        );
        expected?.delete(payload.d.id);
        if (expected?.size === 0) finish();
      }
    });
  });
}
