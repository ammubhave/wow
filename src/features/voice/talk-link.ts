import {z} from "zod";

import {TALK_CHANNEL} from "@/server/voice";

/** How long setting up the connection may take before it's tried again. */
const CONNECT_TIMEOUT_MS = 20_000;
/** While talking, "talking" is said again this often: for whoever starts listening meanwhile. */
export const TALK_REPEAT_MS = 1000;
/** A "talking" heard lasts this long unless said again (covers a lost "stopped", or a crash). */
export const TALK_HEARD_FOR_MS = 3500;
/** A connection no longer needed is kept this long, in case it's needed again. */
export const TALK_IDLE_MS = 5 * 60_000;
const FIRST_RETRY_MS = 2000;
const MAX_RETRY_MS = 60_000;
/** A change that failed (a pull whose channel isn't published yet, say) is retried after this. */
const FIRST_SYNC_RETRY_MS = 5000;

const TALKING = "1";
const QUIET = "0";

/** The parts of the SFU's answers used here (anything unexpected is left out). */
const sfuResponseSchema = z.object({
  errorCode: z.string().optional().catch(undefined),
  sessionId: z.string().optional().catch(undefined),
  iceServers: z
    .array(
      z.object({
        urls: z.union([z.string(), z.array(z.string())]),
        username: z.string().optional(),
        credential: z.string().optional(),
      })
    )
    .optional()
    .catch(undefined),
  sessionDescription: z
    .object({type: z.enum(["offer", "answer"]), sdp: z.string()})
    .optional()
    .catch(undefined),
  dataChannel: z.object({id: z.number().optional()}).optional().catch(undefined),
  dataChannels: z
    .array(
      z.object({
        id: z.number().optional(),
        sessionId: z.string().optional(),
        errorCode: z.string().optional(),
      })
    )
    .optional()
    .catch(undefined),
});
type SfuResponse = z.infer<typeof sfuResponseSchema>;

export type TalkLinkOptions = {
  /** The voice proxy's URL prefix (requests go to `${prefix}/sessions/...`). */
  prefix: string;
  /** Extra headers for each request (the extension's access token), read at request time. */
  headers?: () => Headers;
  /** This tab's talk channel is published on this session (undefined: not publishing). */
  onPublished: (sessionId: string | undefined) => void;
  /** Whoever publishes on `sessionId` started or stopped talking. */
  onTalk: (sessionId: string, talking: boolean) => void;
  /** For tests. */
  fetch?: typeof fetch;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
};

type Connection = {pc: RTCPeerConnection; sessionId: string};
type Watched = {id: number; channel: RTCDataChannel; quiet?: ReturnType<typeof setTimeout>};

/**
 * Who's talking, over SFU data channels (see TALK_CHANNEL): one small SFU session per tab, with no
 * audio on it. While you're in a call it publishes your talk channel; it pulls the talk channels of
 * everyone in any call, so the board shows who's talking anywhere without anyone hearing them, and
 * without waking the workspace room.
 *
 * Its own connection rather than the call's: partytracks negotiates on that one whenever it likes,
 * and the SFU needs one change at a time per session. Here every change runs in turn.
 *
 * Say what's wanted with `update` (any time; it connects, reconnects and catches up on its own)
 * and whether you're talking with `setTalking`.
 */
export class TalkLink {
  readonly #options: TalkLinkOptions;
  readonly #fetch: typeof fetch;
  #closed = false;
  #connection: Connection | null = null;
  #connecting = false;
  #retryMs = FIRST_RETRY_MS;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  #syncRetryTimer: ReturnType<typeof setTimeout> | undefined;
  #syncRetryMs = FIRST_SYNC_RETRY_MS;
  /** Changes to the SFU session, one at a time. */
  #queue: Promise<void> = Promise.resolve();
  #syncQueued = false;

  #publish = false;
  #wanted = new Set<string>();
  #talking = false;
  #repeat: ReturnType<typeof setInterval> | undefined;
  #published: {id: number; channel: RTCDataChannel} | null = null;
  #watched = new Map<string, Watched>();

  constructor(options: TalkLinkOptions) {
    this.#options = options;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
  }

  /** Whether to publish your talk channel (in a call), and whose to pull (by session id). */
  update({publish, watch}: {publish: boolean; watch: Iterable<string>}) {
    if (this.#closed) return;
    this.#publish = publish;
    this.#wanted = new Set(watch);
    if (this.#needed) this.#ensureConnected();
    this.#checkIdle();
    this.#scheduleSync();
  }

  /** Whether you're talking now (sent only while publishing). */
  setTalking(talking: boolean) {
    if (talking === this.#talking) return;
    this.#talking = talking;
    clearInterval(this.#repeat);
    this.#repeat = talking ? setInterval(() => this.#say(), TALK_REPEAT_MS) : undefined;
    this.#say();
  }

  /** Starts over on a new session (the workspace room no longer knows this one). */
  restart() {
    this.#disconnect();
    if (this.#needed) this.#ensureConnected();
  }

  close() {
    this.#closed = true;
    clearTimeout(this.#retryTimer);
    clearTimeout(this.#idleTimer);
    clearInterval(this.#repeat);
    this.#disconnect();
  }

  get #needed() {
    return this.#publish || this.#wanted.size > 0;
  }

  /** Lets a connection nobody needs go after a while (and keeps one that's needed again). */
  #checkIdle() {
    if (this.#needed || !this.#connection) {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = undefined;
    } else {
      this.#idleTimer ??= setTimeout(() => {
        this.#idleTimer = undefined;
        if (!this.#needed) this.#disconnect();
      }, TALK_IDLE_MS);
    }
  }

  #ensureConnected() {
    if (this.#closed || this.#connection || this.#connecting || this.#retryTimer) return;
    this.#connecting = true;
    void this.#startConnection();
  }

  async #startConnection() {
    let connection: Connection;
    try {
      connection = await this.#connect();
    } catch (error) {
      this.#connecting = false;
      console.warn("Couldn't connect to show who's talking", error);
      this.#retryLater();
      return;
    }
    this.#connecting = false;
    if (this.#closed) {
      connection.pc.close();
      return;
    }
    this.#retryMs = FIRST_RETRY_MS;
    this.#connection = connection;
    this.#checkIdle();
    connection.pc.addEventListener("connectionstatechange", () => {
      const {connectionState} = connection.pc;
      if (connectionState === "failed" || connectionState === "closed") this.#lost(connection);
    });
    this.#scheduleSync();
  }

  #retryLater() {
    if (this.#closed || !this.#needed) return;
    const delay = this.#retryMs;
    this.#retryMs = Math.min(this.#retryMs * 2, MAX_RETRY_MS);
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      if (this.#needed) this.#ensureConnected();
    }, delay);
  }

  /** A new SFU session with its data transport set up (no channels yet). */
  async #connect(): Promise<Connection> {
    const created = await this.#request("POST", "/sessions/new");
    const {sessionId} = created;
    if (!sessionId) throw new Error("No session");
    const {iceServers} = await this.#request("GET", "/generate-ice-servers");
    const createPeerConnection =
      this.#options.createPeerConnection ?? (config => new RTCPeerConnection(config));
    const pc = createPeerConnection({iceServers, bundlePolicy: "max-bundle"});
    try {
      // The SFU offers the data transport (with its own `server-events` channel); we answer.
      const established = await this.#request(
        "POST",
        `/sessions/${sessionId}/datachannels/establish`,
        {dataChannel: {location: "remote", dataChannelName: "server-events"}}
      );
      if (established.sessionDescription) {
        await pc.setRemoteDescription(established.sessionDescription);
        await pc.setLocalDescription(await pc.createAnswer());
        await this.#request("PUT", `/sessions/${sessionId}/renegotiate`, {
          sessionDescription: {type: "answer", sdp: pc.localDescription?.sdp},
        });
      }
      // The SFU opens its own `server-events` channel itself, in band (the browser accepts it on
      // its own). Creating it here too, on the same id, is refused by the browser.
      await connected(pc, CONNECT_TIMEOUT_MS);
      return {pc, sessionId};
    } catch (error) {
      pc.close();
      throw error;
    }
  }

  #lost(connection: Connection) {
    if (this.#connection !== connection) return;
    this.#disconnect();
    this.#retryLater();
  }

  /** Drops the connection and everything on it (nobody it was hearing is talking any more). */
  #disconnect() {
    const connection = this.#connection;
    this.#connection = null;
    clearTimeout(this.#syncRetryTimer);
    this.#syncRetryTimer = undefined;
    this.#syncRetryMs = FIRST_SYNC_RETRY_MS;
    clearTimeout(this.#idleTimer);
    this.#idleTimer = undefined;
    if (this.#published) {
      this.#published = null;
      this.#options.onPublished(undefined);
    }
    for (const [sessionId, watched] of this.#watched) {
      clearTimeout(watched.quiet);
      this.#options.onTalk(sessionId, false);
    }
    this.#watched.clear();
    connection?.pc.close();
  }

  /** Brings the session in line with what's wanted (once whatever's running has finished). */
  #scheduleSync() {
    if (this.#syncQueued || !this.#connection) return;
    this.#syncQueued = true;
    this.#queue = this.#queue.then(() => this.#syncNow());
  }

  async #syncNow() {
    this.#syncQueued = false;
    const connection = this.#connection;
    if (!connection) return;
    let done = false;
    try {
      done = await this.#sync(connection);
    } catch (error) {
      console.warn("Couldn't update who's talking", error);
      // The proxy no longer knows the session as yours (its record expired: a tab left open for
      // days): retrying it would be refused forever, so start over on a new one.
      if (error instanceof SfuRequestError && error.status === 403) {
        this.#lost(connection);
        return;
      }
    }
    if (done) this.#syncRetryMs = FIRST_SYNC_RETRY_MS;
    else if (this.#connection === connection) this.#syncLater();
  }

  /** Tries again later, less and less often while it keeps failing. */
  #syncLater() {
    if (this.#syncRetryTimer) return;
    const delay = this.#syncRetryMs;
    this.#syncRetryMs = Math.min(this.#syncRetryMs * 2, MAX_RETRY_MS);
    this.#syncRetryTimer = setTimeout(() => {
      this.#syncRetryTimer = undefined;
      this.#scheduleSync();
    }, delay);
  }

  /** One round of changes; whether everything wanted is now in place. */
  async #sync(connection: Connection): Promise<boolean> {
    const {pc, sessionId} = connection;
    const current = () => this.#connection === connection;

    if (this.#publish && !this.#published) {
      const response = await this.#request("POST", `/sessions/${sessionId}/datachannels/new`, {
        dataChannels: [{location: "local", dataChannelName: TALK_CHANNEL}],
      });
      const id = response.dataChannels?.[0]?.id;
      if (typeof id !== "number" || response.dataChannels?.[0]?.errorCode) {
        throw new Error("Couldn't publish the talk channel");
      }
      if (!current()) return false;
      const channel = pc.createDataChannel(TALK_CHANNEL, {negotiated: true, id});
      channel.addEventListener("open", () => this.#say());
      this.#published = {id, channel};
      this.#options.onPublished(sessionId);
    } else if (!this.#publish && this.#published) {
      const {id, channel} = this.#published;
      this.#published = null;
      this.#options.onPublished(undefined);
      channel.close();
      await this.#request("PUT", `/sessions/${sessionId}/datachannels/close`, {
        dataChannels: [{id}],
      });
    }

    const dropped = [...this.#watched].filter(([publisher]) => !this.#wanted.has(publisher));
    if (dropped.length > 0) {
      for (const [publisher, watched] of dropped) {
        clearTimeout(watched.quiet);
        watched.channel.close();
        this.#watched.delete(publisher);
        this.#options.onTalk(publisher, false);
      }
      await this.#request("PUT", `/sessions/${sessionId}/datachannels/close`, {
        dataChannels: dropped.map(([, {id}]) => ({id})),
      });
    }

    const pending = [...this.#wanted].filter(
      publisher => publisher !== sessionId && !this.#watched.has(publisher)
    );
    if (pending.length === 0) return true;
    const toPull = pending.slice(0, 64);
    const response = await this.#request("POST", `/sessions/${sessionId}/datachannels/new`, {
      dataChannels: toPull.map(publisher => ({
        location: "remote",
        sessionId: publisher,
        dataChannelName: TALK_CHANNEL,
      })),
    });
    if (!current()) return false;
    let missed = pending.length > toPull.length;
    for (const publisher of toPull) {
      const pulled = response.dataChannels?.find(item => item.sessionId === publisher);
      if (typeof pulled?.id !== "number" || pulled.errorCode) {
        missed = true;
        continue;
      }
      // If it's wanted no more by now, the round already queued for that drops it.
      const channel = pc.createDataChannel(`${TALK_CHANNEL}:${publisher}`, {
        negotiated: true,
        id: pulled.id,
      });
      const watched: Watched = {id: pulled.id, channel};
      channel.addEventListener("message", event => this.#heard(publisher, watched, event.data));
      this.#watched.set(publisher, watched);
    }
    return !missed;
  }

  #heard(publisher: string, watched: Watched, data: unknown) {
    if (this.#watched.get(publisher) !== watched) return;
    clearTimeout(watched.quiet);
    watched.quiet = undefined;
    if (data === TALKING) {
      this.#options.onTalk(publisher, true);
      watched.quiet = setTimeout(() => this.#options.onTalk(publisher, false), TALK_HEARD_FOR_MS);
    } else if (data === QUIET) {
      this.#options.onTalk(publisher, false);
    }
  }

  #say() {
    const channel = this.#published?.channel;
    if (channel?.readyState !== "open") return;
    try {
      channel.send(this.#talking ? TALKING : QUIET);
    } catch {
      // Closing meanwhile: the next connection says it again.
    }
  }

  async #request(method: string, path: string, body?: unknown): Promise<SfuResponse> {
    const headers = new Headers(this.#options.headers?.());
    if (body !== undefined) headers.set("Content-Type", "application/json");
    const response = await this.#fetch(`${this.#options.prefix}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json: unknown = await response.json().catch(() => null);
    const parsed: SfuResponse = sfuResponseSchema.catch({}).parse(json);
    if (!response.ok || parsed.errorCode) {
      throw new SfuRequestError(
        `${method} ${path}: ${response.status} ${parsed.errorCode ?? ""}`,
        response.status
      );
    }
    return parsed;
  }
}

/** A request the voice proxy (or the SFU behind it) refused. */
class SfuRequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Resolves once `pc` connects; rejects if it fails, closes, or takes longer than `timeout`. */
function connected(pc: RTCPeerConnection, timeout: number) {
  return new Promise<void>((resolve, reject) => {
    if (pc.connectionState === "connected") {
      resolve();
      return;
    }
    const timer = setTimeout(() => finish(new Error("Timed out connecting")), timeout);
    const onChange = () => {
      if (pc.connectionState === "connected") finish();
      else if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        finish(new Error(`Connection ${pc.connectionState}`));
      }
    };
    const finish = (error?: Error) => {
      clearTimeout(timer);
      pc.removeEventListener("connectionstatechange", onChange);
      if (error) reject(error);
      else resolve();
    };
    pc.addEventListener("connectionstatechange", onChange);
  });
}
