import {DurableObject} from "cloudflare:workers";
import {v7 as uuidv7} from "uuid";

import {closeRemoved, openSockets} from "@/server/do/sockets";
import {
  compactReadState,
  NOTIFICATION_PING,
  NOTIFICATION_PONG,
  type NewNotification,
  type NotificationMessage,
  notificationClientMessageSchema,
  type ReadState,
  type WorkspaceNotification,
} from "@/server/notifications";
import {pushNotification} from "@/server/push";

// Ids are uuidv7, so they sort in time order. `to_user_ids`: who it's for (a JSON array), or
// NULL for everyone (see isFor).
const SCHEMA = `
CREATE TABLE IF NOT EXISTS notification (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  to_user_ids TEXT,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS read_state (
  user_id TEXT PRIMARY KEY,
  seen_at INTEGER NOT NULL,
  read_ids TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS broadcast_key (
  key TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
`;

/** How long a broadcast's key keeps a retry of it from going out again. */
const KEY_TTL_MS = 24 * 60 * 60 * 1000;
/** Only the notifications this person may see (`?` is their user id). */
const FOR_USER = `(to_user_ids IS NULL OR EXISTS (SELECT 1 FROM json_each(to_user_ids) WHERE value = ?))`;

/** How many notifications are kept (the oldest beyond are dropped): a hunt's worth, and more. */
const KEEP = 5000;
/** How many a newly connected socket gets, and how many each "older" page has. */
const PAGE = 100;
/**
 * Bounded, as a last resort: only ids newer than something still unread are kept (see
 * compactReadState), and only of notifications still kept, so this is rarely reached.
 */
const READ_IDS = KEEP;

/** Header the API route uses to tell the room whose socket this is (set server-side only). */
export const NOTIFICATION_USER_HEADER = "x-wow-user-id";

type SocketAttachment = {userId: string};

/**
 * Mentions are only for whoever was mentioned, and Drive sharing problems only for the owners;
 * everything else is for everyone. Others never receive them (a mention quotes the message).
 */
const isFor = (notification: WorkspaceNotification, userId: string) =>
  !("toUserIds" in notification) || notification.toUserIds.includes(userId);

/**
 * A workspace's notifications: pushed live to every member, and kept, so the bell can page back
 * through them. Also keeps each person's read state, so "read" follows them across browsers and
 * devices.
 */
export class NotificationRoom extends DurableObject<Env> {
  sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(NOTIFICATION_PING, NOTIFICATION_PONG)
    );
    this.sql = ctx.storage.sql;
    this.sql.exec(SCHEMA);
  }

  async fetch(request: Request) {
    const userId = request.headers.get(NOTIFICATION_USER_HEADER);
    // Only the authorizing API route reaches the room, and it always says who's connecting.
    if (!userId) return new Response("Missing user", {status: 400});
    const {"0": client, "1": server} = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({userId} satisfies SocketAttachment);
    // The read state comes with the history, so the page never counts the history as unread
    // before learning what was read ("(99+)" flashing in the title). And again on its own after
    // it, as before, for extension builds that hold the history until a read state arrives.
    const readState = this.readState(userId);
    const history: NotificationMessage = {type: "history", ...this.page(userId), readState};
    server.send(JSON.stringify(history));
    server.send(JSON.stringify({type: "readState", ...readState} satisfies NotificationMessage));
    return new Response(null, {status: 101, webSocket: client});
  }

  /**
   * A new notification: kept, sent to the sockets of everyone it's for, and pushed to their
   * devices (Web Push, for when WOW isn't open). `workspaceId` is this room's name.
   *
   * With a `key`, from a sender that may try again (an announcement's request id, a chat mention
   * delivered until it hears back), a repeat is ignored: it shows once even if the first try got
   * here and only the answer was lost. False when that key was already sent.
   */
  async broadcast(
    workspaceId: string,
    data: NewNotification,
    {key}: {key?: string} = {}
  ): Promise<boolean> {
    if (key !== undefined) {
      const now = Date.now();
      const inserted = this.sql.exec(
        `INSERT INTO broadcast_key (key, at) VALUES (?, ?) ON CONFLICT (key) DO NOTHING`,
        key,
        now
      ).rowsWritten;
      if (inserted === 0) return false;
      this.sql.exec(`DELETE FROM broadcast_key WHERE at < ?`, now - KEY_TTL_MS);
    }
    const notification: WorkspaceNotification = {...data, id: uuidv7(), timestamp: Date.now()};
    this.save(notification);
    const payload = JSON.stringify(notification satisfies NotificationMessage);
    for (const ws of openSockets(this.ctx)) {
      const attachment: SocketAttachment | null = ws.deserializeAttachment();
      if (attachment && isFor(notification, attachment.userId)) ws.send(payload);
    }
    // In the background: whoever sent it (a chat message, a solve) doesn't wait on push services.
    this.ctx.waitUntil(
      pushNotification(workspaceId, notification).catch((error: unknown) =>
        console.error("Couldn't send push notifications", error)
      )
    );
    // Now and then, drop the oldest beyond what's kept.
    if (Math.random() < 0.1) {
      this.sql.exec(
        `DELETE FROM notification WHERE id < (
           SELECT id FROM notification ORDER BY id DESC LIMIT 1 OFFSET ?
         )`,
        KEEP - 1
      );
    }
    return true;
  }

  /** Marking read (some notifications, or everything so far), or asking for older ones. */
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string") return;
    let update;
    try {
      update = notificationClientMessageSchema.parse(JSON.parse(message));
    } catch {
      return; // Ignore malformed messages instead of throwing in the DO.
    }
    const attachment: SocketAttachment | null = ws.deserializeAttachment();
    if (!attachment) return;
    if (update.type === "older") {
      const older: NotificationMessage = {
        type: "older",
        ...this.page(attachment.userId, update.before),
      };
      ws.send(JSON.stringify(older));
      return;
    }
    const current = this.readState(attachment.userId);
    let seenAt = current.seenAt;
    let readIds = current.readIds;
    if (update.type === "readAll") {
      // Up to the newest notification they saw (by the room's clock, not the browser's), or
      // the newest of all. Ones after it they'd already opened stay read.
      const newest = (
        update.upTo === undefined
          ? this.sql.exec<{at: number}>("SELECT at FROM notification ORDER BY id DESC LIMIT 1")
          : this.sql.exec<{at: number}>("SELECT at FROM notification WHERE id = ?", update.upTo)
      ).toArray()[0];
      seenAt = Math.max(seenAt, newest?.at ?? seenAt);
    } else {
      readIds = [...new Set([...readIds, ...update.ids])];
    }
    const next = this.compactReadState(attachment.userId, seenAt, readIds);
    this.saveReadState(attachment.userId, next);
    // Every one of this person's tabs and devices updates.
    const payload = JSON.stringify({type: "readState", ...next} satisfies NotificationMessage);
    for (const socket of openSockets(this.ctx)) {
      const other: SocketAttachment | null = socket.deserializeAttachment();
      if (other?.userId === attachment.userId) socket.send(payload);
    }
  }

  /** Cuts off someone no longer in the workspace (see disconnectFromWorkspace). */
  async disconnectUser(userId: string) {
    closeRemoved(
      openSockets(this.ctx).filter(ws => {
        const attachment: SocketAttachment | null = ws.deserializeAttachment();
        return attachment?.userId === userId;
      })
    );
  }

  /** What `userId` may see, newest first: the newest, or those older than `before`. */
  page(
    userId: string,
    before?: string
  ): {notifications: WorkspaceNotification[]; hasMore: boolean} {
    const rows = (
      before === undefined
        ? this.sql.exec<{data: string}>(
            `SELECT data FROM notification WHERE ${FOR_USER} ORDER BY id DESC LIMIT ?`,
            userId,
            PAGE + 1
          )
        : this.sql.exec<{data: string}>(
            `SELECT data FROM notification WHERE id < ? AND ${FOR_USER} ORDER BY id DESC LIMIT ?`,
            before,
            userId,
            PAGE + 1
          )
    ).toArray();
    return {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- written by save().
      notifications: rows.slice(0, PAGE).map(row => JSON.parse(row.data) as WorkspaceNotification),
      hasMore: rows.length > PAGE,
    };
  }

  save(notification: WorkspaceNotification) {
    this.sql.exec(
      "INSERT OR REPLACE INTO notification (id, at, to_user_ids, data) VALUES (?, ?, ?, ?)",
      notification.id,
      notification.timestamp,
      "toUserIds" in notification ? JSON.stringify(notification.toUserIds) : null,
      JSON.stringify(notification)
    );
  }

  /** `userId`'s read state, kept small (see compactReadState). */
  compactReadState(userId: string, seenAt: number, readIds: string[]): ReadState {
    const ids = JSON.stringify(readIds);
    const read = this.sql
      .exec<{id: string; at: number}>(
        "SELECT id, at FROM notification WHERE id IN (SELECT value FROM json_each(?))",
        ids
      )
      .toArray();
    // Their own solves never show as unread (see the bell), so they don't hold `seenAt` back.
    const oldestUnread = this.sql
      .exec<{at: number | null}>(
        `SELECT MIN(at) AS at FROM notification
         WHERE at > ? AND ${FOR_USER}
           AND id NOT IN (SELECT value FROM json_each(?))
           AND NOT (json_extract(data, '$.type') = 'solved'
                    AND json_extract(data, '$.by.id') IS ?)`,
        seenAt,
        userId,
        ids,
        userId
      )
      .toArray()[0]?.at;
    return compactReadState(
      seenAt,
      read.map(({id, at}) => ({id, at})),
      oldestUnread ?? undefined,
      READ_IDS
    );
  }

  readState(userId: string): ReadState {
    const row = this.sql
      .exec<{seen_at: number; read_ids: string}>(
        "SELECT seen_at, read_ids FROM read_state WHERE user_id = ?",
        userId
      )
      .toArray()[0];
    if (!row) return {seenAt: 0, readIds: []};
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- written by saveReadState().
    return {seenAt: row.seen_at, readIds: JSON.parse(row.read_ids) as string[]};
  }

  saveReadState(userId: string, {seenAt, readIds}: ReadState) {
    this.sql.exec(
      "INSERT OR REPLACE INTO read_state (user_id, seen_at, read_ids) VALUES (?, ?, ?)",
      userId,
      seenAt,
      JSON.stringify(readIds)
    );
  }
}
