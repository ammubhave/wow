import {DurableObject} from "cloudflare:workers";
import {Hono} from "hono";
import {v7 as uuidv7} from "uuid";
import {z} from "zod";

import {chunks} from "@/lib/chunks";
import {HEARTBEAT_PING, HEARTBEAT_PONG} from "@/lib/socket-heartbeat";
import {isNewerElement, mergeNewest} from "@/lib/whiteboard-elements";
import {authMiddleware} from "@/server/auth";
import {type HonoEnv} from "@/server/context";
import {closeRemoved, openSockets} from "@/server/do/sockets";
import {deletePuzzleFiles, puzzleFilesPrefix} from "@/server/puzzle-files";
import {isReadOnlyRequest} from "@/server/workspace-access";

/**
 * A puzzle's shared whiteboard (Excalidraw scene). Each element is stored under its own key, so a
 * drawing has no size limit. Concurrent edits merge the way Excalidraw's own collaboration does:
 * per element, the higher `version` wins, ties broken by the lower `versionNonce`. Deleted
 * elements are kept as tombstones (`isDeleted`) so a late, older edit can't resurrect them.
 * Cursor positions are relayed but never stored.
 */

// Elements are Excalidraw's own JSON; only the fields used to merge are checked here.
const elementSchema = z
  .object({id: z.string().min(1).max(64), version: z.number(), versionNonce: z.number()})
  .passthrough();
type StoredElement = z.infer<typeof elementSchema>;

const pointerSchema = z.object({x: z.number(), y: z.number(), tool: z.enum(["pointer", "laser"])});

const sentMessageSchema = z.union([
  z.object({type: z.literal("elements"), elements: elementSchema.array().max(5000)}),
  z.object({
    type: z.literal("pointer"),
    pointer: pointerSchema,
    button: z.enum(["up", "down"]),
    selectedElementIds: z.record(z.string(), z.literal(true)).optional(),
  }),
]);
export type WhiteboardSentMessage = z.infer<typeof sentMessageSchema>;

export type WhiteboardReceivedMessage =
  | {type: "snapshot"; elements: StoredElement[]; you: string; peers: number}
  // How many people have the whiteboard open; clients only send cursor updates when it's > 1.
  | {type: "peers"; peers: number}
  | {type: "elements"; elements: StoredElement[]}
  | {
      type: "pointer";
      id: string;
      name: string;
      pointer: z.infer<typeof pointerSchema>;
      button: "up" | "down";
      selectedElementIds?: Record<string, true>;
    }
  | {type: "leave"; id: string};

/**
 * `readOnly`: in an archived workspace, where the whiteboard can't change. `userId` is missing on
 * sockets from before it was kept.
 */
type Attachment = {id: string; userId?: string; name: string; readOnly?: boolean};

const ELEMENT_PREFIX = "el:";
// Whiteboards are kept for good (for write-ups and old hunts), until their puzzle is deleted.

const STORAGE_BATCH = 128;

// Cost notes: sockets use the hibernation API (no duration billed while nobody's drawing);
// clients batch element updates and only send cursors when someone else is present.
export class WhiteboardRoom extends DurableObject {
  storage: DurableObjectStorage;

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env);
    // Clients ping to keep their socket alive (see HEARTBEAT_PING): answered without waking.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG));
    this.storage = ctx.storage;
  }

  async fetch(request: Request) {
    const app = new Hono<HonoEnv>();
    app.use(authMiddleware);
    app.get("/api/whiteboard/:puzzleId", async c => {
      const {"0": client, "1": server} = new WebSocketPair();
      this.ctx.acceptWebSocket(server);
      const attachment: Attachment = {
        id: uuidv7(),
        userId: c.var.session?.user.id,
        name: c.var.session?.user.name || "User",
        readOnly: isReadOnlyRequest(c.req.raw),
      };
      server.serializeAttachment(attachment);
      const elements = [
        ...(await this.storage.list<StoredElement>({prefix: ELEMENT_PREFIX})).values(),
      ];
      const peers = openSockets(this.ctx).length;
      this.send(server, {type: "snapshot", elements, you: attachment.id, peers});
      this.broadcast({type: "peers", peers}, server);
      return new Response(null, {status: 101, webSocket: client});
    });
    return await app.fetch(request, this.env);
  }

  async webSocketMessage(ws: WebSocket, message: string) {
    let m: WhiteboardSentMessage;
    try {
      m = sentMessageSchema.parse(JSON.parse(message));
    } catch {
      return; // Ignore malformed messages instead of throwing in the DO.
    }
    const sender = this.attachment(ws);

    if (m.type === "pointer") {
      this.broadcast(
        {
          type: "pointer",
          id: sender.id,
          name: sender.name,
          pointer: m.pointer,
          button: m.button,
          selectedElementIds: m.selectedElementIds,
        },
        ws
      );
      return;
    }

    if (sender.readOnly) return;

    // Keep only the elements that are newer than what's stored, then share just those. Storage
    // reads and writes take at most 128 keys at a time. One copy of each element first: two of the
    // same id would each be compared with what's stored, and the later written over the newer.
    const incoming = [...mergeNewest(m.elements).values()];
    const accepted = (
      await Promise.all(
        chunks(incoming, STORAGE_BATCH).map(async batch => {
          const current = await this.storage.get<StoredElement>(
            batch.map(element => ELEMENT_PREFIX + element.id)
          );
          const newer = batch.filter(element =>
            isNewerElement(element, current.get(ELEMENT_PREFIX + element.id))
          );
          if (newer.length > 0) {
            await this.storage.put(
              Object.fromEntries(newer.map(element => [ELEMENT_PREFIX + element.id, element]))
            );
          }
          return newer;
        })
      )
    ).flat();
    if (accepted.length === 0) return;
    this.broadcast({type: "elements", elements: accepted}, ws);
  }

  webSocketClose(ws: WebSocket, code: number, reason: string) {
    this.depart(ws);
    // Complete the closing handshake so the connection doesn't linger half-open.
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  // Dropped connections (network loss) arrive here instead of webSocketClose.
  webSocketError(ws: WebSocket) {
    this.depart(ws);
  }

  /** Tells everyone else this person left: their cursor goes, and the peer count drops. */
  depart(ws: WebSocket) {
    this.broadcast({type: "leave", id: this.attachment(ws).id}, ws);
    const peers = openSockets(this.ctx).filter(socket => socket !== ws).length;
    this.broadcast({type: "peers", peers}, ws);
  }

  attachment(ws: WebSocket): Attachment {
    // deserializeAttachment() is typed `any`; it's only ever written in fetch() above.
    return ws.deserializeAttachment();
  }

  send(ws: WebSocket, data: WhiteboardReceivedMessage) {
    ws.send(JSON.stringify(data));
  }

  /** Sends to everyone except `except` (the sender, who already has the change). */
  broadcast(data: WhiteboardReceivedMessage, except?: WebSocket) {
    const payload = JSON.stringify(data);
    for (const ws of openSockets(this.ctx)) {
      if (ws !== except) ws.send(payload);
    }
  }

  /** Cuts off someone no longer in the workspace (see disconnectFromWorkspace). */
  async disconnectUser(userId: string) {
    const theirs = openSockets(this.ctx).filter(ws => this.attachment(ws).userId === userId);
    closeRemoved(theirs);
    // Their cursor goes from everyone else's whiteboard now, not when (or if) their browser answers.
    for (const ws of theirs) this.depart(ws);
  }

  /**
   * Makes the open connections read-only, or writable again, when the workspace is archived or
   * unarchived (see setRoomsReadOnly). New ones learn it from the route as they connect.
   */
  async setReadOnly(readOnly: boolean) {
    for (const ws of this.ctx.getWebSockets()) {
      ws.serializeAttachment({...this.attachment(ws), readOnly} satisfies Attachment);
    }
  }

  /** Deletes the whiteboard and its images (when the puzzle is deleted). */
  async clear(puzzleId: string) {
    for (const ws of this.ctx.getWebSockets()) ws.close(1000, "Puzzle deleted");
    await deletePuzzleFiles(this.env.R2, puzzleFilesPrefix("whiteboards", puzzleId));
    await this.storage.deleteAlarm();
    await this.storage.deleteAll();
  }

  /**
   * Whiteboards used to be deleted after 30 days untouched, by an alarm; ones created then may
   * still have it set. It no longer deletes anything.
   */
  async alarm() {}
}
