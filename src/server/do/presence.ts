import {DurableObject} from "cloudflare:workers";
import {Hono} from "hono";
import {z} from "zod";

import {type PresenceStatus, presenceStatusSchema} from "@/lib/presence-status";
import {HEARTBEAT_PING, HEARTBEAT_PONG} from "@/lib/socket-heartbeat";
import {authMiddleware} from "@/server/auth";
import {HonoEnv} from "@/server/context";
import {closeRemoved, openSockets} from "@/server/do/sockets";

const statusSchema = presenceStatusSchema.nullable();

type PresenceUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  status?: PresenceStatus;
};
type Attachment = {user: PresenceUser; location: string};

export type PresenceMessage =
  | {type: "snapshot"; presences: Record<string, PresenceUser[]>}
  | {type: "join"; location: string; user: PresenceUser}
  | {type: "leave"; location: string; userId: string}
  // Someone set their status (null: active again). Applies to them everywhere they are.
  | {type: "status"; userId: string; status: PresenceStatus | null};

/** What a client sends: its status changed. */
const clientMessageSchema = z.object({type: z.literal("status"), status: statusSchema});

/** A status sent as JSON in the socket's address (null if missing or not a status). */
function parseStatus(raw: string | null): PresenceStatus | null {
  if (!raw) return null;
  try {
    return statusSchema.catch(null).parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

function attachment(ws: WebSocket): Attachment | null {
  // Sockets accepted before this format (puzzleId/workspaceSlug) are read the same way.
  const data: (Partial<Attachment> & {puzzleId?: string | null; workspaceSlug?: string}) | null =
    ws.deserializeAttachment();
  if (!data?.user) return null;
  const location = data.location ?? data.puzzleId ?? data.workspaceSlug;
  return location ? {user: data.user, location} : null;
}

function sameSpot(data: Attachment | null, userId: string, location: string) {
  return data?.user.id === userId && data.location === location;
}

/**
 * A socket whose browser hasn't pinged for this long is taken to be gone (closed laptop, lost
 * network): it's cut off, so its person stops showing as here. Generous, as background tabs ping
 * late; if the browser is in fact still there, it reconnects.
 */
const STALE_SOCKET_MS = 1000 * 60 * 3;
/** How often the room checks for those while anyone is connected. */
const STALE_CHECK_MS = 1000 * 60;
/** The close code for a socket cut off as stale (as in WorkspaceRoom). */
const STALE_CLOSE_CODE = 4408;

/** Serialized once, however many sockets it goes to. */
function send(sockets: WebSocket[], message: PresenceMessage) {
  if (sockets.length === 0) return;
  const payload = JSON.stringify(message);
  for (const ws of sockets) ws.send(payload);
}

export class PresenceRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Clients ping to keep their socket alive (see HEARTBEAT_PING): answered without waking the
    // room, which instead checks when each socket last pinged (see `alarm`).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG));
  }

  async fetch(request: Request) {
    const app = new Hono<HonoEnv>();
    app.use(authMiddleware);
    app.get("/api/presence", async c => {
      const url = new URL(request.url);
      const workspaceSlug = z.string().parse(url.searchParams.get("workspaceSlug"));
      const puzzleId = z.string().nullable().parse(url.searchParams.get("puzzleId"));
      const session = c.var.session;
      if (!session) return c.body(null, 401);
      const {"0": client, "1": server} = new WebSocketPair();
      this.ctx.acceptWebSocket(server);
      // Broadcast to every participant: keep only what the presence UI renders, not the full
      // session user (email verification state, settings, ...).
      const {id, name, email, image} = session.user;
      // The status this browser has set, so a new tab or a reconnect shows it from the start.
      const status = parseStatus(url.searchParams.get("status"));
      const user: PresenceUser = {id, name, email, image: image ?? null, ...(status && {status})};
      const location = puzzleId ?? workspaceSlug;
      const others = openSockets(this.ctx).filter(ws => ws !== server);
      // Only the newcomer gets everything; everyone else hears about the one change, and only if
      // this person wasn't already shown there (another tab).
      const alreadyThere = others.some(ws => sameSpot(attachment(ws), id, location));
      server.serializeAttachment({user, location} satisfies Attachment);
      server.send(JSON.stringify({type: "snapshot", presences: this.presences()}));
      if (!alreadyThere) {
        send(others, {type: "join", location, user});
      }
      await this.scheduleStaleCheck();
      return new Response(null, {status: 101, webSocket: client});
    });
    return await app.fetch(request, this.env);
  }

  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const from = attachment(ws);
    if (!from || typeof raw !== "string") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const message = clientMessageSchema.safeParse(parsed);
    if (!message.success) return;
    const {status} = message.data;
    // Every socket of theirs (each tab, each place) remembers it, for newcomers' snapshots.
    for (const socket of openSockets(this.ctx)) {
      const data = attachment(socket);
      if (data?.user.id !== from.user.id) continue;
      const {status: _old, ...user} = data.user;
      socket.serializeAttachment({
        ...data,
        user: status ? {...user, status} : user,
      } satisfies Attachment);
    }
    send(openSockets(this.ctx), {type: "status", userId: from.user.id, status});
  }

  webSocketClose(ws: WebSocket) {
    this.depart(ws);
  }

  // Dropped connections (network loss) arrive here instead of webSocketClose.
  webSocketError(ws: WebSocket) {
    this.depart(ws);
  }

  depart(ws: WebSocket) {
    const left = attachment(ws);
    if (!left) return;
    // Forget it, so a close following an error doesn't announce the departure twice.
    ws.serializeAttachment(null);
    const others = openSockets(this.ctx).filter(other => other !== ws);
    // Still there in another tab: nothing changed for anyone.
    if (others.some(other => sameSpot(attachment(other), left.user.id, left.location))) return;
    send(others, {type: "leave", location: left.location, userId: left.user.id});
  }

  /** While anyone is connected, checks now and then for sockets that stopped pinging. */
  async scheduleStaleCheck() {
    const {storage} = this.ctx;
    if ((await storage.getAlarm()) === null) await storage.setAlarm(Date.now() + STALE_CHECK_MS);
  }

  /**
   * Cuts off sockets that stopped pinging, so their people leave. A socket that drops without a
   * goodbye otherwise stays (and shows its person as here) until the runtime notices, which can
   * take a long time. Ones that never pinged (a client from before heartbeats) are left alone.
   */
  async alarm() {
    const now = Date.now();
    for (const ws of openSockets(this.ctx)) {
      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws);
      if (!pinged || now - pinged.getTime() <= STALE_SOCKET_MS) continue;
      // Leaves now: a dead browser never answers the close, so webSocketClose may not come.
      this.depart(ws);
      try {
        ws.close(STALE_CLOSE_CODE, "No heartbeat");
      } catch {
        // Already closed.
      }
    }
    if (openSockets(this.ctx).length > 0) await this.ctx.storage.setAlarm(now + STALE_CHECK_MS);
  }

  /** Cuts off someone no longer in the workspace (see disconnectFromWorkspace). */
  async disconnectUser(userId: string) {
    const theirs = openSockets(this.ctx).filter(ws => attachment(ws)?.user.id === userId);
    const locations = new Set(theirs.map(ws => attachment(ws)!.location));
    for (const ws of theirs) ws.serializeAttachment(null);
    closeRemoved(theirs);
    // Everyone else stops seeing them now (all their tabs are gone, so each place is a "leave").
    const others = openSockets(this.ctx);
    for (const location of locations) send(others, {type: "leave", location, userId});
  }

  /** Who's where: each location (a puzzle id, or the workspace slug) and the people there. */
  presences() {
    const presences: Record<string, PresenceUser[]> = {};
    for (const ws of openSockets(this.ctx)) {
      const data = attachment(ws);
      if (!data) continue;
      const people = (presences[data.location] ??= []);
      if (!people.some(u => u.id === data.user.id)) people.push(data.user);
    }
    return presences;
  }
}
