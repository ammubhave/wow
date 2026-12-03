import {DurableObject} from "cloudflare:workers";
import {eq} from "drizzle-orm";
import {Hono} from "hono";
import {v7 as uuidv7} from "uuid";
import {z} from "zod";

import {CHAT_NONCE_KEPT_MS, CHAT_TEXT_MAX_LENGTH, mentionsHere} from "@/lib/chat-text";
import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {HEARTBEAT_PING, HEARTBEAT_PONG} from "@/lib/socket-heartbeat";
import {authMiddleware} from "@/server/auth";
import {type HonoEnv} from "@/server/context";
import {closeRemoved, openSockets} from "@/server/do/sockets";
import {MENTION_PATTERN, plainMentions} from "@/server/notifications";
import {deletePuzzleFiles, puzzleFilesPrefix} from "@/server/puzzle-files";
import {isReadOnlyRequest} from "@/server/workspace-access";

// Image ids are the SHA-256 (hex) of the uploaded bytes, stored in R2 by the images route.
const imageIdSchema = z.string().regex(/^[0-9a-f]{64}$/);

const chatRoomSentMessageSchema = z.union([
  z
    .object({
      type: z.literal("send"),
      text: z.string().max(CHAT_TEXT_MAX_LENGTH),
      images: imageIdSchema.array().max(10).optional(),
      // The sender's own id for this message (see ChatMessage.nonce).
      nonce: z.string().max(64).optional(),
      // The message this one replies to (see ChatMessage.replyTo).
      replyTo: z.string().max(64).optional(),
    })
    .refine(m => m.text.trim() !== "" || (m.images?.length ?? 0) > 0),
  z.object({
    type: z.literal("react"),
    messageId: z.string(),
    // An emoji, a team emoji (":name:"), or one of the original names ("like", "love", …).
    reaction: z.string().min(1).max(40),
  }),
  // Only the sender may edit or delete a message.
  z.object({
    type: z.literal("edit"),
    messageId: z.string(),
    text: z.string().min(1).max(CHAT_TEXT_MAX_LENGTH),
  }),
  z.object({type: z.literal("delete"), messageId: z.string()}),
  // Anyone in the puzzle may pin or unpin.
  z.object({type: z.literal("pin"), messageId: z.string(), pinned: z.boolean()}),
  // "I'm typing" (sent every few seconds while composing): relayed to the others, never stored.
  z.object({type: z.literal("typing")}),
  // Older messages, scrolling back: the page before this message (by id). Read-only rooms too.
  z.object({type: z.literal("history"), before: z.string().max(64)}),
]);
export type ChatRoomSentMessage = z.infer<typeof chatRoomSentMessageSchema>;

export type ChatMessage = {
  id: string;
  name: string;
  /** The sender (missing on messages from before it was recorded; those can't be edited). */
  userId?: string;
  text: string;
  images?: string[];
  timestamp: number;
  reactions: Record<string, number>;
  /**
   * Who reacted with each reaction (a reaction toggles per person). Counts from before this was
   * recorded stay in `reactions`, as reactions nobody can take back.
   */
  reactedBy?: Record<string, string[]>;
  editedAt?: number;
  /** Deleted by its sender: kept as a placeholder so the conversation still reads in order. */
  deleted?: boolean;
  pinned?: {by: string; at: number};
  /**
   * The id the sender's browser gave it: tells that browser its message arrived, and keeps a
   * message it sends again (not knowing whether the first try got here) from posting twice.
   */
  nonce?: string;
  /**
   * The message this replies to, as it was then: its sender and the start of its text, so the
   * quote reads even if the original is later edited, deleted or not loaded.
   */
  replyTo?: ReplyQuote;
};
export type ReplyQuote = {id: string; name: string; text: string};

/** How much of the replied-to message a reply quotes. */
const QUOTE_LENGTH = 140;
export type ChatRoomReceivedMessage =
  // `pinned`: every pinned message, including ones older than the snapshot's window. `hasMore`:
  // older messages than these exist (ask with "history").
  | {type: "snapshot"; messages: ChatMessage[]; pinned: ChatMessage[]; hasMore: boolean}
  // A page of older messages (oldest first), for the socket that asked.
  | {type: "history"; messages: ChatMessage[]; hasMore: boolean}
  // `isNew`: just sent (otherwise an existing message changed: reacted to, edited, pinned, …).
  | {type: "message"; message: ChatMessage; isNew?: boolean}
  // Someone else is typing (repeated while they are; it lapses when they stop).
  | {type: "typing"; userId: string; name: string}
  // Your message (by its nonce) or edit (by its id) was refused, and trying again won't help.
  | {type: "refused"; nonce?: string; messageId?: string; reason: ChatRefusal};

/**
 * Why the room refused a message: too long, the workspace is archived (read-only), or otherwise
 * not a message it can take (a bad image id, say).
 */
export type ChatRefusal = "tooLong" | "readOnly" | "invalid";

/** What a refused message was (for telling its sender), from its raw JSON. */
function refusalOf(raw: unknown): {nonce?: string; messageId?: string; reason: ChatRefusal} | null {
  const parsed = z
    .object({
      type: z.enum(["send", "edit"]),
      text: z.unknown(),
      nonce: z.string().max(64).optional(),
      messageId: z.string().max(64).optional(),
    })
    .safeParse(raw);
  if (!parsed.success) return null;
  const {type, text, nonce, messageId} = parsed.data;
  // Only a message the sender can tell apart: a send by its nonce, an edit by its message.
  const which = type === "send" ? (nonce === undefined ? null : {nonce}) : messageId && {messageId};
  if (!which) return null;
  const reason =
    typeof text === "string" && text.length > CHAT_TEXT_MAX_LENGTH ? "tooLong" : "invalid";
  return {...which, reason};
}

/**
 * A message per row, as JSON; `pinned_at` (its `pinned.at`) lists the pinned ones in the order
 * they were pinned. Ids are uuidv7, so they sort in the order the messages were sent.
 */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS message (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    pinned_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS message_pinned ON message (pinned_at) WHERE pinned_at IS NOT NULL;
  CREATE TABLE IF NOT EXISTS sent_nonce (
    user_id TEXT NOT NULL,
    nonce TEXT NOT NULL,
    message_id TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, nonce)
  );
  CREATE INDEX IF NOT EXISTS sent_nonce_sent_at ON sent_nonce (sent_at);
`;

/**
 * Mention notifications. `mention_notified`: who has been told about each message (so an edit
 * that drops a mention and a later one that puts it back tells them once). `mention_outbox`: the
 * notifications not yet delivered to the workspace's notification room, as JSON (`MentionOutbox`),
 * and when to try next. Queued in the same step that saves the message, then delivered by the
 * alarm, which retries until it gets through (see `alarm`).
 */
const MENTIONS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS mention_notified (
    message_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (message_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS mention_outbox (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    due_at INTEGER NOT NULL
  );
`;
/** A queued mention notification: who to tell, about what (see `queueMentions`). */
type MentionOutbox = {
  sender: Pick<Attachment, "userId" | "name" | "puzzleId" | "workspaceId">;
  toUserIds: string[];
  text: string;
};
/** How long before the first retry of a mention notification that didn't get through. */
const MENTION_RETRY_MIN_MS = 1000;
/** The longest wait between retries (each waits twice as long as the one before). */
const MENTION_RETRY_MAX_MS = 5 * 60_000;
/**
 * Tries before a mention notification is given up on: retries over about eight minutes, past which
 * it's no longer news.
 */
const MENTION_ATTEMPTS = 10;

function send(ws: WebSocket, message: ChatRoomReceivedMessage) {
  ws.send(JSON.stringify(message));
}
/** Whose room a socket is in: a puzzle's chat, or (puzzleId null) a team's chat. */
type Attachment = {
  name: string;
  userId: string;
  puzzleId: string | null;
  workspaceId: string | null;
  /** In an archived workspace: can read, but not post, react, edit or pin. */
  readOnly?: boolean;
};
function putAttachment(ws: WebSocket, data: Attachment) {
  ws.serializeAttachment({...ws.deserializeAttachment(), ...data});
}
function getAttachment(ws: WebSocket): Attachment {
  // deserializeAttachment() is typed `any`; attachments are only ever written by putAttachment above.
  return ws.deserializeAttachment();
}

/** The team chat's room name (puzzle chats are named by their puzzle id). */
export const teamChatRoomName = (workspaceId: string) => `team:${workspaceId}`;
/** Header the team chat's API route uses to tell the room which workspace it is (server-set). */
export const TEAM_CHAT_WORKSPACE_HEADER = "x-wow-team-chat-workspace";

/** The user ids @mentioned in a message. */
const mentionedIn = (text: string) =>
  new Set([...text.matchAll(MENTION_PATTERN)].map(match => match[2]!));

/** The fastest one socket's "typing" pings are relayed (the page sends one every 3s). */
const TYPING_MIN_INTERVAL_MS = 1500;

// Joining sends the newest messages only, so a long-running chat stays cheap to open; scrolling
// back loads older ones a page at a time.
const PAGE_MESSAGES = 100;

/** Eggö's commands: a message starting with one gets its reaction, and Eggö repeats it. */
const COMMANDS = [
  {value: "!stuck", reaction: "angry"},
  {value: "!help", reaction: "like"},
] as const;

/**
 * A puzzle's chat, or a team's (on the blackboard). Messages live in the room's SQLite storage,
 * which survives the object being evicted or redeployed. They're kept for as long as the puzzle
 * exists; deleting the puzzle calls `clear()`.
 */
export class ChatRoom extends DurableObject<Env> {
  sql: SqlStorage;
  /** When each socket's last "typing" was relayed (in memory: losing it on eviction is fine). */
  lastTyping = new WeakMap<WebSocket, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Clients ping to keep their socket alive (see HEARTBEAT_PING): answered without waking.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG));
    this.sql = ctx.storage.sql;
    this.sql.exec(SCHEMA);
    this.sql.exec(MENTIONS_SCHEMA);
  }

  /** A reply's quote of message `id` (if it's here and not deleted), as `{replyTo}`. */
  quote(id: string | undefined): {replyTo: ReplyQuote} | undefined {
    if (id === undefined) return undefined;
    const original = this.message(id);
    if (!original || original.deleted) return undefined;
    const text = plainMentions(original.text).replaceAll(/\s+/g, " ").trim();
    return {
      replyTo: {
        id: original.id,
        name: original.name,
        text:
          text.length > QUOTE_LENGTH
            ? `${text.slice(0, QUOTE_LENGTH)}…`
            : text || (original.images?.length ? "Image" : ""),
      },
    };
  }

  /**
   * This person's message with this nonce, if it's here already. Their browser sends a message
   * again for up to CHAT_OUTBOX_MAX_AGE_MS, which `sent_nonce` covers (see rememberNonce),
   * however many messages came since.
   */
  sentWithNonce(attachment: Attachment, nonce: string): ChatMessage | undefined {
    const sent = this.sql
      .exec<{message_id: string}>(
        "SELECT message_id FROM sent_nonce WHERE user_id = ? AND nonce = ?",
        attachment.userId,
        nonce
      )
      .toArray()[0];
    if (sent) return this.message(sent.message_id);
    // Sent before nonces were remembered apart: among the newest messages, if it's recent.
    return (
      this.sql
        .exec<{data: string}>(
          `SELECT data FROM (SELECT data FROM message ORDER BY id DESC LIMIT 200)
         WHERE json_extract(data, '$.nonce') = ? AND json_extract(data, '$.userId') = ?`,
          nonce,
          attachment.userId
        )
        .toArray()
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- written by save().
        .map(row => JSON.parse(row.data) as ChatMessage)[0]
    );
  }

  /**
   * Remembers who sent a nonce, for CHAT_NONCE_KEPT_MS (beyond the longest a browser sends a
   * message again), and forgets ones older than that.
   */
  rememberNonce(userId: string, nonce: string, messageId: string, now: number) {
    this.sql.exec("DELETE FROM sent_nonce WHERE sent_at < ?", now - CHAT_NONCE_KEPT_MS);
    this.sql.exec(
      "INSERT OR REPLACE INTO sent_nonce (user_id, nonce, message_id, sent_at) VALUES (?, ?, ?, ?)",
      userId,
      nonce,
      messageId,
      now
    );
  }

  message(id: string): ChatMessage | undefined {
    const row = this.sql
      .exec<{data: string}>("SELECT data FROM message WHERE id = ?", id)
      .toArray();
    return row[0] && JSON.parse(row[0].data);
  }

  save(message: ChatMessage) {
    this.sql.exec(
      `INSERT INTO message (id, data, pinned_at) VALUES (?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET data = excluded.data, pinned_at = excluded.pinned_at`,
      message.id,
      JSON.stringify(message),
      message.pinned?.at ?? null
    );
  }

  /** The newest page of messages (before a message, when scrolling back), oldest first. */
  page(before?: string): {messages: ChatMessage[]; hasMore: boolean} {
    // One more than a page, to know whether there's another.
    const newest = before
      ? this.messages(
          "SELECT data FROM message WHERE id < ? ORDER BY id DESC LIMIT ?",
          before,
          PAGE_MESSAGES + 1
        )
      : this.messages("SELECT data FROM message ORDER BY id DESC LIMIT ?", PAGE_MESSAGES + 1);
    return {
      messages: newest.slice(0, PAGE_MESSAGES).toReversed(),
      hasMore: newest.length > PAGE_MESSAGES,
    };
  }

  messages(query: string, ...bindings: SqlStorageValue[]): ChatMessage[] {
    return this.sql
      .exec<{data: string}>(query, ...bindings)
      .toArray()
      .map(row => JSON.parse(row.data));
  }

  async fetch(request: Request) {
    const app = new Hono<HonoEnv>();
    app.use(authMiddleware);
    const join = async (
      session: HonoEnv["Variables"]["session"],
      room: {puzzleId: string | null; workspaceId: string | null},
      readOnly: boolean
    ) => {
      const {"0": client, "1": server} = new WebSocketPair();
      this.ctx.acceptWebSocket(server);
      putAttachment(server, {
        name: session?.user.name || "User",
        userId: session?.user.id ?? "",
        ...room,
        readOnly,
      });
      const {messages, hasMore} = this.page();
      const pinned = this.messages(
        "SELECT data FROM message WHERE pinned_at IS NOT NULL ORDER BY pinned_at"
      );
      send(server, {type: "snapshot", messages, pinned, hasMore});
      return new Response(null, {status: 101, webSocket: client});
    };
    app.get("/api/chat/:puzzleId", c =>
      join(
        c.var.session,
        {puzzleId: c.req.param("puzzleId"), workspaceId: null},
        isReadOnlyRequest(c.req.raw)
      )
    );
    app.get("/api/workspaces/:workspaceSlug/chat", async c => {
      // Set by the route after checking membership (never taken from the browser).
      const workspaceId = c.req.header(TEAM_CHAT_WORKSPACE_HEADER);
      if (!workspaceId) return new Response(null, {status: 400});
      return await join(c.var.session, {puzzleId: null, workspaceId}, isReadOnlyRequest(c.req.raw));
    });
    return await app.fetch(request, this.env);
  }

  async webSocketMessage(ws: WebSocket, message: string) {
    const attachment = getAttachment(ws);
    let raw: unknown;
    try {
      raw = JSON.parse(message);
    } catch {
      return; // Ignore malformed messages instead of throwing in the DO.
    }
    const parsed = chatRoomSentMessageSchema.safeParse(raw);
    if (!parsed.success) {
      // A message or edit it can't take: tell the sender, whose browser would otherwise show it
      // as sending forever (and send it again on every reconnect).
      const refusal = refusalOf(raw);
      if (refusal) send(ws, {type: "refused", ...refusal});
      return;
    }
    const m = parsed.data;
    if (m.type === "history") {
      send(ws, {type: "history", ...this.page(m.before)});
      return;
    }
    if (attachment.readOnly) {
      if (m.type === "send" && m.nonce !== undefined) {
        send(ws, {type: "refused", nonce: m.nonce, reason: "readOnly"});
      } else if (m.type === "edit") {
        send(ws, {type: "refused", messageId: m.messageId, reason: "readOnly"});
      }
      return;
    }

    if (m.type === "typing") {
      // A client can't make the room spam everyone: one ping per socket per interval.
      const now = Date.now();
      if (now - (this.lastTyping.get(ws) ?? 0) < TYPING_MIN_INTERVAL_MS) return;
      this.lastTyping.set(ws, now);
      const typing: ChatRoomReceivedMessage = {
        type: "typing",
        userId: attachment.userId,
        name: attachment.name,
      };
      // Everyone else (not the typist's own tabs).
      for (const other of openSockets(this.ctx)) {
        if (getAttachment(other).userId !== attachment.userId) send(other, typing);
      }
      return;
    }

    if (m.type === "send") {
      // Sent again after a reconnect, but the first try made it: tell the sender it's here.
      const already = m.nonce === undefined ? undefined : this.sentWithNonce(attachment, m.nonce);
      if (already) {
        send(ws, {type: "message", message: already});
        return;
      }
      const key = uuidv7();
      // Eggö commands: the message gets the command's reaction and Eggö answers.
      const command = COMMANDS.find(cmd => m.text.startsWith(cmd.value));
      const data: ChatMessage = {
        id: key,
        text: m.text,
        ...(m.images?.length ? {images: m.images} : {}),
        name: attachment.name,
        userId: attachment.userId,
        timestamp: Date.now(),
        // Given before it's saved: saving it again later (after the mentions are sent, while
        // other messages are handled) would overwrite a reaction someone added meanwhile.
        reactions: command ? {[command.reaction]: 1} : {},
        ...(m.nonce === undefined ? {} : {nonce: m.nonce}),
        ...this.quote(m.replyTo),
      };
      // Saved before it's shared, so nobody sees a message that could still be lost.
      this.save(data);
      if (m.nonce !== undefined) {
        this.rememberNonce(attachment.userId, m.nonce, key, data.timestamp);
      }
      this.broadcast({type: "message", message: data, isNew: true});
      if (command) {
        const botKey = uuidv7();
        const botData: ChatMessage = {
          id: botKey,
          text: command.value,
          name: "Eggö",
          timestamp: Date.now(),
          reactions: {},
        };
        this.save(botData);
        this.broadcast({type: "message", message: botData, isNew: true});
      }
      await this.queueMentions(attachment, key, m.text);
    } else if (m.type === "react") {
      const data = this.message(m.messageId);
      if (data && !data.deleted && attachment.userId) {
        // Toggles your reaction: pressing one you already gave takes it back.
        const reactedBy = {...data.reactedBy};
        const by = reactedBy[m.reaction] ?? [];
        const had = by.includes(attachment.userId);
        const count = Math.max(0, (data.reactions[m.reaction] ?? 0) + (had ? -1 : 1));
        const reactions = {...data.reactions, [m.reaction]: count};
        if (count === 0) delete reactions[m.reaction];
        reactedBy[m.reaction] = had
          ? by.filter(id => id !== attachment.userId)
          : [...by, attachment.userId];
        if (reactedBy[m.reaction]!.length === 0) delete reactedBy[m.reaction];
        const updated: ChatMessage = {...data, reactions, reactedBy};
        this.save(updated);
        this.broadcast({type: "message", message: updated});
      }
    } else if (m.type === "edit" || m.type === "delete") {
      const data = this.message(m.messageId);
      // Only your own messages (by account, not by display name).
      if (!data || data.deleted || !data.userId) return;
      if (data.userId !== attachment.userId) return;
      const updated: ChatMessage =
        m.type === "edit"
          ? {...data, text: m.text, editedAt: Date.now()}
          : {
              ...data,
              text: "",
              images: undefined,
              reactions: {},
              reactedBy: undefined,
              deleted: true,
              pinned: undefined,
            };
      // A deleted message is also unpinned (it has no `pinned`).
      this.save(updated);
      this.broadcast({type: "message", message: updated});
      // Mentions the edit added (not ones already notified when it was sent).
      if (m.type === "edit") await this.queueMentions(attachment, data.id, m.text, data.text);
    } else if (m.type === "pin") {
      const data = this.message(m.messageId);
      if (!data || data.deleted) return;
      const updated: ChatMessage = {
        ...data,
        pinned: m.pinned ? {by: attachment.name, at: Date.now()} : undefined,
      };
      this.save(updated);
      this.broadcast({type: "message", message: updated});
    }
  }

  /**
   * Tells anyone @mentioned in message `messageId`, whose text is now `text` (via the workspace's
   * notifications: bell, toast), once per message: an edit tells only who it newly mentions, and
   * nobody twice. For an edit, `previousText`'s mentions were already told (also those of a
   * message sent before who was told was recorded).
   *
   * Queued in storage along with the message (so a failure to deliver it, or the room going away
   * meanwhile, doesn't lose it), and delivered by the alarm, set to go off right away.
   */
  async queueMentions(sender: Attachment, messageId: string, text: string, previousText = "") {
    const already = mentionedIn(previousText);
    const named = [...mentionedIn(text)];
    // "@here" in a puzzle's chat: everyone with this puzzle's chat open now (once, not again when
    // the message is edited).
    if (sender.puzzleId && mentionsHere(text) && !mentionsHere(previousText)) {
      for (const ws of openSockets(this.ctx)) {
        const userId = getAttachment(ws)?.userId;
        if (userId && !named.includes(userId)) named.push(userId);
      }
    }
    const told = new Set(
      this.sql
        .exec<{user_id: string}>(
          "SELECT user_id FROM mention_notified WHERE message_id = ?",
          messageId
        )
        .toArray()
        .map(row => row.user_id)
    );
    const toUserIds = named.filter(id => id !== sender.userId && !already.has(id) && !told.has(id));
    if (toUserIds.length === 0) return;
    for (const to of toUserIds) {
      this.sql.exec(
        "INSERT INTO mention_notified (message_id, user_id) VALUES (?, ?)",
        messageId,
        to
      );
    }
    const outbox: MentionOutbox = {
      sender: {
        userId: sender.userId,
        name: sender.name,
        puzzleId: sender.puzzleId,
        workspaceId: sender.workspaceId,
      },
      toUserIds,
      text: plainMentions(text).slice(0, 280),
    };
    const now = Date.now();
    this.sql.exec(
      "INSERT INTO mention_outbox (id, data, due_at) VALUES (?, ?, ?)",
      uuidv7(),
      JSON.stringify(outbox),
      now
    );
    await this.ctx.storage.setAlarm(now);
  }

  /**
   * Delivers the mention notifications due (see `queueMentions`), in the order they were queued.
   * One that doesn't get through (D1 or the notification room failing for a moment) is tried
   * again later, waiting longer each time, until it does or `MENTION_ATTEMPTS` run out. The
   * notification room takes each at most once (see NotificationRoom.broadcast), so one that got
   * through without this room hearing so isn't shown twice when it's sent again.
   */
  async alarm() {
    const due = this.sql
      .exec<{id: string; data: string; attempts: number}>(
        "SELECT id, data, attempts FROM mention_outbox WHERE due_at <= ? ORDER BY id",
        Date.now()
      )
      .toArray();
    for (const {id, data, attempts} of due) {
      try {
        // In order, one at a time.
        // oxlint-disable-next-line no-await-in-loop, typescript/no-unsafe-type-assertion -- written by queueMentions().
        await this.notifyMentions(id, JSON.parse(data) as MentionOutbox);
        this.sql.exec("DELETE FROM mention_outbox WHERE id = ?", id);
      } catch (error) {
        if (attempts + 1 >= MENTION_ATTEMPTS) {
          console.error("Gave up on a mention notification", error);
          this.sql.exec("DELETE FROM mention_outbox WHERE id = ?", id);
        } else {
          console.warn("Couldn't send a mention notification, will try again", error);
          const wait = Math.min(MENTION_RETRY_MIN_MS * 2 ** attempts, MENTION_RETRY_MAX_MS);
          this.sql.exec(
            "UPDATE mention_outbox SET attempts = ?, due_at = ? WHERE id = ?",
            attempts + 1,
            Date.now() + wait,
            id
          );
        }
      }
    }
    const next = this.sql
      .exec<{at: number | null}>("SELECT MIN(due_at) AS at FROM mention_outbox")
      .one().at;
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }

  /** Sends a queued mention notification (`id`, see `queueMentions`) to the notification room. */
  async notifyMentions(id: string, {sender, toUserIds, text}: MentionOutbox) {
    // The puzzle's name and workspace now (it may have been renamed or moved since); the team
    // chat knows its workspace.
    const puzzle = sender.puzzleId
      ? await db
          .select({name: schema.puzzle.name, workspaceId: schema.round.workspaceId})
          .from(schema.puzzle)
          .innerJoin(schema.round, eq(schema.puzzle.roundId, schema.round.id))
          .where(eq(schema.puzzle.id, sender.puzzleId))
          .get()
      : null;
    const workspaceId = puzzle?.workspaceId ?? sender.workspaceId;
    if (!workspaceId) return;
    await this.env.NOTIFICATION_ROOMS.getByName(workspaceId, {locationHint: "enam"}).broadcast(
      workspaceId,
      {
        type: "mention",
        toUserIds,
        from: {id: sender.userId, name: sender.name},
        puzzleId: puzzle ? sender.puzzleId : null,
        puzzleName: puzzle?.name ?? null,
        text,
      },
      {key: id}
    );
  }

  broadcast(data: ChatRoomReceivedMessage) {
    for (const ws of openSockets(this.ctx)) send(ws, data);
  }

  /** Cuts off someone no longer in the workspace (see disconnectFromWorkspace). */
  async disconnectUser(userId: string) {
    closeRemoved(openSockets(this.ctx).filter(ws => getAttachment(ws).userId === userId));
  }

  /**
   * Makes the open connections read-only, or writable again, when the workspace is archived or
   * unarchived (see setRoomsReadOnly). New ones learn it from the route as they connect.
   */
  async setReadOnly(readOnly: boolean) {
    for (const ws of this.ctx.getWebSockets()) putAttachment(ws, {...getAttachment(ws), readOnly});
  }

  /** Deletes the chat and its images (when the puzzle is deleted). */
  async clear(puzzleId: string) {
    for (const ws of this.ctx.getWebSockets()) ws.close(1000, "Puzzle deleted");
    await deletePuzzleFiles(this.env.R2, puzzleFilesPrefix("chats", puzzleId));
    // Mentions not yet delivered go too (the alarm would find nothing to deliver them from).
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
