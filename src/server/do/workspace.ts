/**
 * Durable Object managing a workspace room.
 * Sends updates to connected clients when the workspace data changes.
 * Any procedure that modifies workspace data should call the `invalidate` method
 * to re-broadcast the updated data.
 */

import {DurableObject, env, waitUntil} from "cloudflare:workers";
import {and, desc, eq, gte, inArray, lt, lte, or, sql as sqlExpression} from "drizzle-orm";
import {z} from "zod";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {HEARTBEAT_PING, HEARTBEAT_PONG} from "@/lib/socket-heartbeat";
import {diffState, type Json, type Patch} from "@/lib/state-patch";
import {parseTheme} from "@/lib/workspace-theme";
import {closeRemoved, openSockets} from "@/server/do/sockets";
import {
  type VoiceParticipant,
  type VoiceState,
  type VoiceHello,
  type VoiceMute,
  type VoiceError,
  type VoiceDisconnected,
  type VoiceModerated,
  type VoiceModeration,
  type VoiceMoved,
  type VoiceRoomCounts,
  type VoiceUpdate,
  type VoiceUsageSample,
  type VoiceUser,
  voiceClientMessageSchema,
  voiceSessionIds,
  voiceUsageSince,
} from "@/server/voice";

import {setRoomsReadOnly} from "../archived-rooms";
import {meter} from "../usage";

/// Who's on each websocket, and their call state (kept as the socket's attachment, so it survives
/// the room hibernating).
type SocketAttachment = {
  connectionId: string;
  user: VoiceUser;
  voice?: VoiceUpdate;
  /** Takes patches (`WorkspacePatchMessage`); older clients only understand the bare full state. */
  patches?: boolean;
};

/// Query parameter a client adds to the socket URL to receive patches instead of full states.
/// (Clients of the first patch format, which sent `?patches`, get full states.)
export const WORKSPACE_PATCHES_PARAM = "diffs";

// How a socket stays in sync, given that the room handles one event at a time and a WebSocket
// delivers every message, in order, or closes:
//  - A socket is accepted and sent the current state in one synchronous step, so from then on it
//    holds exactly `#parsed`.
//  - Each reload diffs against `#parsed` and, in one synchronous step, updates `#parsed` and sends
//    the patch to every socket. So every socket goes from `#parsed` to the new `#parsed`.
//  - When the room has no previous state (first load, or woken from hibernation, which clears
//    memory but keeps sockets), the reload sends everyone the full state instead.
//  - A reconnect is a new socket, so it starts over with the full state.

/// The full state, for clients that take patches: on connect, when the room has no previous state
/// to diff against, and when a patch would be bigger.
export type WorkspaceFullMessage = {type: "workspace"; state: WorkspaceRoomWireState};
/// What changed since the previous message on this socket.
export type WorkspacePatchMessage = {type: "workspacePatch"; patch: Patch};

/// Header the API route uses to tell the room who is connecting (set server-side only).
export const WORKSPACE_USER_HEADER = "x-wow-user";

// Voice access control. The SFU itself has no permissions (anyone holding the app secret can pull
// any track), so the voice proxy asks this room before letting anyone create sessions or pull.
/// Which user created each SFU session, and when it was last in use (a column added later, so
/// null on older rows: see `migrateVoiceSessions`).
const VOICE_SESSION_SCHEMA = `
CREATE TABLE IF NOT EXISTS voice_session (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS voice_session_created_at ON voice_session (created_at);
`;
/// Session records are pruned once unused this long. By last use, not age: someone can stay in a
/// call for days.
const VOICE_SESSION_TTL_MS = 1000 * 60 * 60 * 48;
/// New SFU sessions allowed per user per minute (joining, reconnects, and each tab's talk
/// connection, see TALK_CHANNEL), well under Cloudflare's per-app limit, so one misbehaving client
/// can't exhaust it for the team.
const VOICE_SESSIONS_PER_MINUTE = 20;
type VoiceSessionRecord = {userId: string; createdAt: number};
/// How many of someone's SFU sessions are closed when they're cut off (see disconnectUser): each
/// takes a few SFU API calls.
const VOICE_SESSIONS_CLOSED_ON_REMOVAL = 50;
/// A socket in a call whose browser hasn't pinged for this long is taken to be gone (closed
/// laptop, lost network): it's cut off and leaves the call. Generous, as background tabs ping late.
const VOICE_STALE_SOCKET_MS = 1000 * 60 * 3;
/// The close code for a socket cut off as stale, or replaced by the same tab's new one.
const STALE_CLOSE_CODE = 4408;

/// Who a moderator muted (or deafened) in calls, until one lifts it (see VoiceModeration). Stored,
/// not kept in memory: it has to outlast the room hibernating and the person reconnecting. Per
/// person rather than per call room, as in Discord: leaving and joining again (or another room)
/// mustn't be a way out of it.
const VOICE_MODERATION_SCHEMA = `
CREATE TABLE IF NOT EXISTS voice_moderation (
  user_id TEXT PRIMARY KEY,
  deafened INTEGER NOT NULL,
  by_name TEXT NOT NULL,
  at INTEGER NOT NULL
);
`;

/// Adds `last_used_at` to rooms created before it existed (DO SQLite has no migrations of its own;
/// this only ever adds a column).
export function migrateVoiceSessions(sql: SqlStorage) {
  const columns = sql.exec<{name: string}>("PRAGMA table_info(voice_session)").toArray();
  if (!columns.some(column => column.name === "last_used_at")) {
    sql.exec("ALTER TABLE voice_session ADD COLUMN last_used_at INTEGER");
  }
}

// Invitation emails go out from our own address, to anyone an owner names, so they're capped: per
// workspace, and per address (sends and resends both count). Plenty for a team inviting everyone
// before a hunt; not enough to use WOW to mail-bomb someone.
/// When each invitation email went out, and to whom.
const INVITATION_EMAIL_SCHEMA = `
CREATE TABLE IF NOT EXISTS invitation_email (
  email TEXT NOT NULL,
  sent_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS invitation_email_sent_at ON invitation_email (sent_at);
`;
const INVITATION_EMAIL_WINDOW_MS = 1000 * 60 * 60 * 24;
export const INVITATION_EMAILS_PER_DAY = 200;
export const INVITATION_EMAILS_PER_ADDRESS_PER_DAY = 3;
/// Why an invitation email can't go out now (see `takeInvitationEmails`).
export type InvitationEmailRefusal = "workspace" | "address";

/// Drive: every address the workspace's folder was shared with for each member (see
/// drive-access.ts). Someone can change their email after joining, so taking their access away by
/// their current address alone would leave the old one in the folder.
const DRIVE_SHARE_SCHEMA = `
CREATE TABLE IF NOT EXISTS drive_share (
  folder_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  PRIMARY KEY (folder_id, user_id, email)
);
`;
/// Closes a socket the room considers gone (see STALE_CLOSE_CODE); if its browser is in fact still
/// there, it reconnects.
function closeStale(ws: WebSocket, reason: string) {
  try {
    ws.close(STALE_CLOSE_CODE, reason);
  } catch {
    // Already closed.
  }
}

/// The `voiceModerated` message for someone's browsers.
const moderatedMessage = (moderation: VoiceModeration) =>
  JSON.stringify({type: "voiceModerated", ...moderation} satisfies VoiceModerated);

/// The tracks others may hear of a call state: not the mic of someone a moderator muted, so even a
/// browser that goes on sending isn't pulled (and those already pulling it let it go).
function heardTracks(voice: VoiceUpdate, moderation: VoiceModeration | undefined) {
  if (!moderation?.muted) return voice.tracks;
  const {mic: _, ...rest} = voice.tracks;
  return rest;
}

/// Counts per call room in a voice state.
const roomCounts = ({rooms}: VoiceState): Record<string, VoiceRoomCounts> =>
  Object.fromEntries(
    Object.entries(rooms).map(([room, people]) => [
      room,
      {
        people: people.length,
        cameras: people.filter(p => p.camera).length,
        screens: people.filter(p => p.screen).length,
      },
    ])
  );

/// Storage key for voice usage accounting (see `#recordVoiceUsage`).
const VOICE_USAGE_KEY = "voiceUsage";

/// Whether two sets of call room counts are the same.
const sameRooms = (a: Record<string, VoiceRoomCounts>, b: Record<string, VoiceRoomCounts>) =>
  JSON.stringify(a) === JSON.stringify(b);

// Overlap window when re-reading the activity log incrementally, so entries committed slightly out
// of `createdAt` order are not missed (results are de-duplicated by id).
const ACTIVITY_LOG_OVERLAP_MS = 10_000;
// The room state carries only the newest activity entries (the footer shows the latest); the
// activity page pages through older ones (`workspaces.activityLog`).
const RECENT_ACTIVITY_LOG_ENTRIES = 50;
/**
 * Guesses sent with the room state besides the queue (all of it): each puzzle's newest ones (older
 * ones aren't needed). Per puzzle, so a busy puzzle doesn't push every other puzzle's out.
 */
const RECENT_GUESSES_PER_PUZZLE = 50;

/**
 * The guess queue (every guess queued or submitted) and each puzzle's recent history, newest
 * first, with who queued each.
 */
export function getWorkspaceGuesses(workspaceId: string) {
  const ranked = db.$with("ranked").as(
    db
      .select({
        id: schema.puzzleGuess.id,
        rank: sqlExpression<number>`row_number() over (partition by ${schema.puzzleGuess.puzzleId} order by ${schema.puzzleGuess.createdAt} desc, ${schema.puzzleGuess.id} desc)`.as(
          "rank"
        ),
      })
      .from(schema.puzzleGuess)
      .where(eq(schema.puzzleGuess.workspaceId, workspaceId))
  );
  return db
    .with(ranked)
    .select({
      id: schema.puzzleGuess.id,
      puzzleId: schema.puzzleGuess.puzzleId,
      answer: schema.puzzleGuess.answer,
      status: schema.puzzleGuess.status,
      response: schema.puzzleGuess.response,
      retryAt: schema.puzzleGuess.retryAt,
      createdAt: schema.puzzleGuess.createdAt,
      updatedAt: schema.puzzleGuess.updatedAt,
      createdBy: schema.puzzleGuess.createdBy,
      createdByName: schema.user.name,
    })
    .from(schema.puzzleGuess)
    .innerJoin(ranked, eq(ranked.id, schema.puzzleGuess.id))
    .innerJoin(schema.user, eq(schema.user.id, schema.puzzleGuess.createdBy))
    .where(
      or(
        inArray(schema.puzzleGuess.status, ["queued", "submitted"]),
        lte(ranked.rank, RECENT_GUESSES_PER_PUZZLE)
      )
    )
    .orderBy(desc(schema.puzzleGuess.createdAt), desc(schema.puzzleGuess.id));
}

/// Position in the activity log, newest first: an entry's createdAt and id (ties broken by id).
export type ActivityLogCursor = {createdAt: number; id: string};

/// Fetches activity log entries for the workspace, newest first, served by the
/// (workspaceId, createdAt) index: entries at or after `since`, or (for paging) up to `limit`
/// entries older than `before`.
export function getActivityLogEntries(
  workspaceId: string,
  {since, before, limit}: {since?: Date; before?: ActivityLogCursor; limit?: number} = {}
) {
  return db
    .select({
      activity_log_entry: schema.activityLogEntry,
      // Only what the activity feed renders; not the full user row.
      user: {
        id: schema.user.id,
        name: schema.user.name,
        email: schema.user.email,
        image: schema.user.image,
      },
      round_activity_log_entry: schema.roundActivityLogEntry,
      puzzle_activity_log_entry: schema.puzzleActivityLogEntry,
      workspace_activity_log_entry: schema.workspaceActivityLogEntry,
    })
    .from(schema.activityLogEntry)
    .leftJoin(schema.user, eq(schema.activityLogEntry.userId, schema.user.id))
    .leftJoin(
      schema.roundActivityLogEntry,
      eq(schema.activityLogEntry.id, schema.roundActivityLogEntry.activityLogEntryId)
    )
    .leftJoin(
      schema.puzzleActivityLogEntry,
      eq(schema.activityLogEntry.id, schema.puzzleActivityLogEntry.activityLogEntryId)
    )
    .leftJoin(
      schema.workspaceActivityLogEntry,
      eq(schema.activityLogEntry.id, schema.workspaceActivityLogEntry.activityLogEntryId)
    )
    .where(
      and(
        eq(schema.activityLogEntry.workspaceId, workspaceId),
        since && gte(schema.activityLogEntry.createdAt, since),
        before &&
          or(
            lt(schema.activityLogEntry.createdAt, new Date(before.createdAt)),
            and(
              eq(schema.activityLogEntry.createdAt, new Date(before.createdAt)),
              lt(schema.activityLogEntry.id, before.id)
            )
          )
      )
    )
    .orderBy(desc(schema.activityLogEntry.createdAt), desc(schema.activityLogEntry.id))
    .limit(limit ?? -1);
}
type ActivityLogEntries = Awaited<ReturnType<typeof getActivityLogEntries>>;

/// Fetches the workspace data along with its rounds and puzzles. When `previousActivityLog` is
/// given, only newer activity log entries are read and merged into it.
async function getWorkspace(workspaceId: string, previousActivityLog?: ActivityLogEntries) {
  const newest = previousActivityLog?.[0]?.activity_log_entry.createdAt;
  const since = newest ? new Date(newest.getTime() - ACTIVITY_LOG_OVERLAP_MS) : undefined;
  const [workspace, rounds, newActivityLogEntries, guesses] = await Promise.all([
    db.select().from(schema.organization).where(eq(schema.organization.id, workspaceId)).get(),
    db.query.round.findMany({
      where: {workspaceId},
      with: {puzzles: {with: {contributors: {columns: {userId: true}}}}},
    }),
    // Cold: just the newest entries. Warm: only what's new since the newest cached one.
    getActivityLogEntries(workspaceId, since ? {since} : {limit: RECENT_ACTIVITY_LOG_ENTRIES}),
    getWorkspaceGuesses(workspaceId),
  ]);
  if (!workspace) throw new Error(`Workspace ${workspaceId} not found`);

  let activityLogEntries = newActivityLogEntries;
  if (since && previousActivityLog) {
    // Entries can only be removed by cascade (workspace/user deletion), so merging is safe.
    const seen = new Set(newActivityLogEntries.map(e => e.activity_log_entry.id));
    activityLogEntries = [
      ...newActivityLogEntries,
      ...previousActivityLog.filter(e => !seen.has(e.activity_log_entry.id)),
    ].slice(0, RECENT_ACTIVITY_LOG_ENTRIES);
  }

  // Broadcast to every member's browser: never include the Google OAuth credentials.
  const {
    googleAccessToken,
    googleRefreshToken: _,
    googleTokenExpiresAt: __,
    ...publicWorkspace
  } = workspace;
  return {
    ...publicWorkspace,
    /** New puzzles get a Google file: Drive is connected and the team chose Google Sheets. */
    googleConnected: googleAccessToken !== null && publicWorkspace.sheetsTool === "google",
    activityLogEntries,
    guesses,
    // Flat: each puzzle is sent once; clients derive children/metas (see expandWorkspaceState).
    // oxlint-disable-next-line oxc/no-map-spread -- a new shape (contributors → contributorIds).
    rounds: rounds.map(round => ({
      ...round,
      // oxlint-disable-next-line oxc/no-map-spread -- as above.
      puzzles: round.puzzles.map(({contributors, ...puzzle}) => ({
        ...puzzle,
        /** Who says they helped solve it. */
        contributorIds: contributors.map(c => c.userId),
      })),
    })),
    // JSON columns (typed `unknown`): validate rather than cast.
    tags: z
      .array(z.string())
      .catch([])
      .parse(workspace.tags ?? []),
    links: z
      .array(z.object({name: z.string(), url: z.string()}))
      .catch([])
      .parse(workspace.links ?? []),
    theme: parseTheme(workspace.theme),
  };
}

/// The data sent over the WebSocket (puzzles flat, without derived views).
export type WorkspaceRoomWireState = Awaited<ReturnType<typeof getWorkspace>>;
/// The expanded state clients work with.
export type {WorkspaceRoomState} from "@/lib/workspace-state";

/// Fetches the Durable Object stub for the given workspace ID.
export function getWorkspaceRoom(workspaceId: string) {
  return env.WORKSPACE_ROOMS.getByName(workspaceId);
}

/// Re-broadcasts the workspace's data to its connected clients. Call after modifying workspace data.
///
/// Runs after the response rather than delaying it: the room re-reads the board from D1 and sends
/// the change to everyone, which the caller doesn't need to wait for. The edit is already
/// committed, so the reload sees it (reloads requested during one run once more afterwards). The
/// editor's own browser keeps showing its change until the broadcast arrives (see
/// workspace-mutations.ts), so nothing flickers.
export async function invalidateWorkspace(workspaceId: string) {
  waitUntil(
    getWorkspaceRoom(workspaceId)
      .invalidate(workspaceId)
      .catch((error: unknown) => {
        console.error("Couldn't refresh the workspace room", error);
      })
  );
}

export class WorkspaceRoom extends DurableObject<Env> {
  /// Recent SFU session creations per user, for rate limiting (in memory; resetting on hibernation
  /// only makes the limit briefly more lenient).
  #voiceSessionsCreated = new Map<string, number[]>();
  /// Cache of the current workspace data (undefined until loaded, or after being dropped while no
  /// client was connected).
  workspace: WorkspaceRoomWireState | undefined;
  /// Recent activity log, kept across cache drops so reloads only read new entries.
  activityLog: ActivityLogEntries | undefined;
  /// The reload currently running, and a single follow-up reload queued behind it.
  #running: Promise<void> | undefined;
  #queued: Promise<void> | undefined;
  /// The same for telling the puzzle rooms whether the workspace is archived (see `syncArchived`).
  #archiveRunning: Promise<void> | undefined;
  #archiveQueued: Promise<void> | undefined;
  #workspaceId: string | undefined;
  /// `workspace` as sent to clients (recent activity only), serialized once per reload.
  #message: string | undefined;
  /// The same, parsed back: exactly what every connected client holds, to diff the next reload
  /// against.
  #parsed: Json | undefined;
  /// Who has been in each call room since when, for voice metering (also in storage, so a long call
  /// is still counted when the room hibernates mid-call).
  #voiceUsage: VoiceUsageSample | undefined;

  constructor(ctx: DurableObjectState, workerEnv: Env) {
    super(ctx, workerEnv);
    ctx.storage.sql.exec(VOICE_SESSION_SCHEMA);
    migrateVoiceSessions(ctx.storage.sql);
    ctx.storage.sql.exec(VOICE_MODERATION_SCHEMA);
    ctx.storage.sql.exec(INVITATION_EMAIL_SCHEMA);
    ctx.storage.sql.exec(DRIVE_SHARE_SCHEMA);
    // Clients ping to keep their socket alive (see HEARTBEAT_PING); answered without waking the
    // room, which checks when each socket last pinged whenever it wakes anyway (see `#dropStale`).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG));
    void ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<VoiceUsageSample>(VOICE_USAGE_KEY);
      if (!saved) return;
      // Waking from hibernation, the calls are still there. After a restart (a deploy), sockets
      // dropped without a goodbye: when a call ended is unknown, so that tail isn't counted, rather
      // than billing every hour until the room woke up again.
      if (sameRooms(saved.rooms, this.#voiceRoomCounts())) this.#voiceUsage = saved;
      else await ctx.storage.delete(VOICE_USAGE_KEY);
    });
  }

  /// Loads the workspace data and broadcasts it to all connected clients.
  async #load(workspaceId: string) {
    const workspace = await getWorkspace(workspaceId, this.activityLog);
    const message = JSON.stringify(workspace);
    // Exactly what a client holds after JSON.parse (dates as strings, its key order).
    const parsed: Json = JSON.parse(message);
    const previous = this.#parsed;
    const patch = previous === undefined ? undefined : diffState(previous, parsed);
    this.workspace = workspace;
    this.activityLog = workspace.activityLogEntries;
    // Nothing changed (say, a no-op edit): everyone already has this state.
    if (previous !== undefined && patch === undefined) return;
    this.#message = message;
    this.#parsed = parsed;

    const full = this.#fullMessage();
    let patchMessage: string | undefined;
    if (patch) {
      patchMessage = JSON.stringify({
        type: "workspacePatch",
        patch,
      } satisfies WorkspacePatchMessage);
      // A patch only helps when it's smaller (a bulk change can touch nearly everything).
      if (patchMessage.length >= full.length) patchMessage = undefined;
    }
    for (const ws of openSockets(this.ctx)) {
      if (this.#attachment(ws)?.patches) ws.send(patchMessage ?? full);
      else ws.send(message);
    }
  }

  /// The current state for a client that takes patches.
  #fullMessage() {
    // `#message` is already serialized: splice it in rather than serializing the state again.
    return `{"type":"workspace","state":${this.#message}}`;
  }

  /// Coalesces reloads: a reload requested while one is in flight waits for it and then runs once
  /// more (its result must reflect writes made before the request), and any further requests in
  /// that window share the same follow-up. A burst of N invalidations costs at most 2 reloads.
  #reload(workspaceId: string): Promise<void> {
    if (this.#queued) return this.#queued;
    if (this.#running) {
      const queued = this.#running
        .catch(() => {})
        .then(() => {
          this.#queued = undefined;
          return this.#reload(workspaceId);
        });
      this.#queued = queued;
      return queued;
    }
    const running = this.#load(workspaceId).finally(() => {
      this.#running = undefined;
    });
    this.#running = running;
    return running;
  }

  /// Tells the workspace's rooms whether it's archived, as D1 has it now (see `setRoomsReadOnly`).
  /// Called after every archive or unarchive, which used to tell the rooms the value it had just
  /// written: archiving then quickly unarchiving (or two owners at once) ran both fan-outs side by
  /// side, hundreds of rooms each, and a room the archive reached last stayed read-only in a
  /// workspace that wasn't archived. Here, one at a time, each reading the flag when it starts:
  /// the last one starts after the last write, so it's what every room ends up with. Like
  /// `#reload`, one more run queued behind the current one serves every request made meanwhile.
  syncArchived(workspaceId: string): Promise<void> {
    if (this.#archiveQueued) return this.#archiveQueued;
    if (this.#archiveRunning) {
      const queued = this.#archiveRunning
        .catch(() => {})
        .then(() => {
          this.#archiveQueued = undefined;
          return this.syncArchived(workspaceId);
        });
      this.#archiveQueued = queued;
      return queued;
    }
    const running = (async () => {
      const workspace = await db
        .select({archivedAt: schema.organization.archivedAt})
        .from(schema.organization)
        .where(eq(schema.organization.id, workspaceId))
        .get();
      if (workspace) await setRoomsReadOnly(workspaceId, workspace.archivedAt !== null);
    })().finally(() => {
      this.#archiveRunning = undefined;
    });
    this.#archiveRunning = running;
    return running;
  }

  /// Loads the workspace data if it isn't cached. Must be called before `fetch`.
  async initialize(workspaceId: string) {
    this.#workspaceId = workspaceId;
    if (this.workspace) return;
    // A load already under way (another connection, right after a deploy or a wake) is enough:
    // queueing a second one would re-read D1 and re-broadcast the same board to everyone.
    if (this.#running) return await this.#running;
    await this.#reload(workspaceId);
  }

  /// Re-fetches the workspace data and re-broadcasts to all connected clients.
  /// Called by any procedure that modifies workspace data.
  async invalidate(workspaceId: string) {
    this.#dropStale();
    if (openSockets(this.ctx).length === 0 && !this.#running) {
      // Nobody to broadcast to: drop the cache instead of re-reading D1; the next connection
      // (`initialize`) reloads it.
      this.workspace = undefined;
      this.#message = undefined;
      this.#parsed = undefined;
      return;
    }
    await this.#reload(workspaceId);
  }

  /// The current room state as JSON (the same message clients receive), for server rendering.
  async getState(workspaceId: string) {
    this.#workspaceId = workspaceId;
    if (!this.#message) await this.#reload(workspaceId);
    return this.#message!;
  }

  /// Handles incoming WebSocket connections.
  /// Sends the current workspace data (and who's in which voice room) upon connection.
  async fetch(request: Request) {
    // The cache may have been dropped by an `invalidate` between `initialize` and this call.
    if (!this.#message && this.#workspaceId) await this.#reload(this.#workspaceId);
    if (!this.#message) {
      return new Response("Workspace room not initialized", {status: 500});
    }
    const user: VoiceUser | null = JSON.parse(request.headers.get(WORKSPACE_USER_HEADER) ?? "null");
    // Only the authorizing API route reaches the room, and it always says who's connecting.
    if (!user) return new Response("Missing user", {status: 400});
    this.#dropStale();
    const {"0": client, "1": server} = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    const connectionId = crypto.randomUUID();
    const patches = new URL(request.url).searchParams.has(WORKSPACE_PATCHES_PARAM);
    server.serializeAttachment({connectionId, user, patches} satisfies SocketAttachment);
    server.send(patches ? this.#fullMessage() : this.#message);
    server.send(JSON.stringify({type: "voiceHello", connectionId} satisfies VoiceHello));
    // Still muted by a moderator from before (another tab, or before reconnecting): say so first.
    const moderation = this.#voiceModerations().get(user.id);
    if (moderation) server.send(moderatedMessage(moderation));
    server.send(JSON.stringify(this.#voiceState()));
    return new Response(null, {status: 101, webSocket: client});
  }

  /// Clients only ever send their own call state.
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    this.#dropStale();
    if (typeof message !== "string") return;
    let update: VoiceUpdate;
    try {
      update = voiceClientMessageSchema.parse(JSON.parse(message));
    } catch {
      return; // Ignore malformed messages instead of throwing in the DO.
    }
    const attachment = this.#attachment(ws);
    if (!attachment) return;
    // Tracks (and a talk channel) can only be claimed from SFU sessions this person created (no
    // posing as a teammate).
    const sessionIds = voiceSessionIds(update);
    if (sessionIds.length > 0) {
      const ownsAll = sessionIds.every(id => this.voiceSessionOwner(id) === attachment.user.id);
      if (!ownsAll) {
        // Most likely a session the room no longer knows: say so, so the browser starts a new one
        // rather than staying in a call nobody else can hear.
        ws.send(JSON.stringify({type: "voiceError", error: "unknownSession"} satisfies VoiceError));
        return;
      }
      // In use: keeps its record from being pruned (see VOICE_SESSION_TTL_MS).
      this.#touchVoiceSessions(sessionIds);
    }
    // Muted (or deafened) by a moderator: it holds whatever the browser says. One that tries to
    // unmute anyway (from before moderation, or modified) is told to mute again.
    const moderation = this.#voiceModerations().get(attachment.user.id);
    if (moderation && update.room !== null) {
      const deafened = moderation.deafened || update.deafened;
      if (!update.muted || deafened !== update.deafened) {
        ws.send(JSON.stringify({type: "voiceMute"} satisfies VoiceMute));
        ws.send(moderatedMessage(moderation));
      }
      update = {...update, muted: true, ...(deafened ? {deafened} : {})};
    }
    const unmuting = update.room !== null && !update.muted && (attachment.voice?.muted ?? true);
    ws.serializeAttachment({...attachment, voice: update.room ? update : undefined});
    // The same tab back on a new socket (same SFU session) after its old one dropped without the
    // room noticing: the old one is a ghost, so it leaves.
    if (sessionIds.length > 0) {
      for (const socket of openSockets(this.ctx)) {
        if (socket === ws) continue;
        const other = this.#attachment(socket);
        const theirs = other?.voice ? voiceSessionIds(other.voice) : [];
        if (other?.user.id === attachment.user.id && theirs.some(id => sessionIds.includes(id))) {
          closeStale(socket, "Replaced by a newer connection");
        }
      }
    }
    if (unmuting) {
      // You're unmuted in one place at a time: mute your other tabs and devices.
      const mute = JSON.stringify({type: "voiceMute"} satisfies VoiceMute);
      for (const socket of openSockets(this.ctx)) {
        if (socket === ws) continue;
        const other = this.#attachment(socket);
        if (other?.user.id === attachment.user.id && other.voice && !other.voice.muted) {
          socket.send(mute);
        }
      }
    }
    this.#broadcastVoice();
  }

  webSocketClose(ws: WebSocket, code: number, reason: string) {
    this.#leftCall(ws);
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  webSocketError(ws: WebSocket) {
    this.#leftCall(ws);
  }

  /// Cuts off someone no longer in the workspace (see disconnectFromWorkspace): no more board
  /// updates (which include the join password), and out of any call, so they can't pull its
  /// tracks either (see canPullVoiceTracks).
  ///
  /// Returns the SFU sessions they created, now forgotten (so nothing more is accepted for them):
  /// tracks they already pull keep coming from the SFU until those sessions' tracks are closed
  /// there (see closeSfuSessions), whatever their browser does. The most recently used ones only:
  /// a call and a talk connection per tab, so a few, while an old session's record can outlast it
  /// by days (see VOICE_SESSION_TTL_MS).
  async disconnectUser(userId: string): Promise<string[]> {
    const sql = this.ctx.storage.sql;
    const sessionIds = sql
      .exec<{id: string}>(
        `SELECT id FROM voice_session WHERE user_id = ?
          ORDER BY coalesce(last_used_at, created_at) DESC LIMIT ?`,
        userId,
        VOICE_SESSIONS_CLOSED_ON_REMOVAL
      )
      .toArray()
      .map(row => row.id);
    sql.exec("DELETE FROM voice_session WHERE user_id = ?", userId);
    const theirs = openSockets(this.ctx).filter(ws => this.#attachment(ws)?.user.id === userId);
    if (theirs.length === 0) return sessionIds;
    const inCall = theirs.some(ws => this.#attachment(ws)?.voice);
    closeRemoved(theirs);
    if (inCall) this.#broadcastVoice();
    return sessionIds;
  }

  /// Voice moderation: mutes (or deafens, which mutes too) someone in every call until it's lifted
  /// (`muted` false), and tells their browsers. Who may is checked by the caller (an owner's
  /// procedure, see workspaces.voice).
  async setVoiceModeration(userId: string, {muted, deafened, by}: VoiceModeration) {
    const sql = this.ctx.storage.sql;
    const moderation: VoiceModeration = {muted: muted || deafened, deafened, by};
    if (moderation.muted) {
      sql.exec(
        "INSERT OR REPLACE INTO voice_moderation (user_id, deafened, by_name, at) VALUES (?, ?, ?, ?)",
        userId,
        deafened ? 1 : 0,
        by,
        Date.now()
      );
    } else {
      sql.exec("DELETE FROM voice_moderation WHERE user_id = ?", userId);
    }
    const message = moderatedMessage(moderation);
    let inCall = false;
    for (const ws of this.#socketsOf(userId)) {
      ws.send(message);
      const attachment = this.#attachment(ws);
      if (!moderation.muted || !attachment?.voice) continue;
      // Browsers from before moderation understand this one: stop sending at once.
      ws.send(JSON.stringify({type: "voiceMute"} satisfies VoiceMute));
      const voice: VoiceUpdate = {...attachment.voice, muted: true};
      if (deafened) voice.deafened = true;
      ws.serializeAttachment({...attachment, voice});
      inCall = true;
    }
    // Lifting it changes how they show too (no longer server muted), in a call or not.
    if (inCall || !moderation.muted) this.#broadcastVoice();
  }

  /// Voice moderation: tells someone's browsers in a call to move to `room` (they switch as when
  /// joining it, muted). Whether they're in a call at all.
  async moveVoiceUser(userId: string, room: string, by: string) {
    const message = JSON.stringify({type: "voiceMoved", room, by} satisfies VoiceMoved);
    const inCall = this.#socketsOf(userId).filter(ws => this.#attachment(ws)?.voice);
    for (const ws of inCall) ws.send(message);
    return inCall.length > 0;
  }

  /// Voice moderation: takes someone out of their call (not out of the workspace: they can join
  /// again). Their browsers are told to leave, and they're out of it here at once, so they can't
  /// pull its tracks either. Returns the SFU sessions their calls published from, for the caller
  /// to close (see closeSfuSessions), so a browser that ignores this can't go on sending. Only the
  /// calls' sessions: each tab's talk connection also watches who's talking in other calls.
  async disconnectVoiceUser(userId: string, by: string): Promise<string[]> {
    const message = JSON.stringify({type: "voiceDisconnected", by} satisfies VoiceDisconnected);
    const sessionIds = new Set<string>();
    for (const ws of this.#socketsOf(userId)) {
      const attachment = this.#attachment(ws);
      if (!attachment?.voice) continue;
      for (const track of Object.values(attachment.voice.tracks)) sessionIds.add(track.sessionId);
      ws.send(message);
      ws.serializeAttachment({...attachment, voice: undefined});
    }
    if (sessionIds.size > 0) this.#broadcastVoice();
    return [...sessionIds];
  }

  /// Someone's open sockets.
  #socketsOf(userId: string) {
    return openSockets(this.ctx).filter(ws => this.#attachment(ws)?.user.id === userId);
  }

  /// Who's muted (or deafened) by a moderator, by user id.
  #voiceModerations() {
    const rows = this.ctx.storage.sql
      .exec<{user_id: string; deafened: number; by_name: string}>(
        "SELECT user_id, deafened, by_name FROM voice_moderation"
      )
      .toArray();
    return new Map(
      rows.map(row => [
        row.user_id,
        {muted: true, deafened: row.deafened === 1, by: row.by_name} satisfies VoiceModeration,
      ])
    );
  }

  /// A closed socket's person drops out of their call (if they were in one).
  #leftCall(ws: WebSocket) {
    if (this.#attachment(ws)?.voice) this.#broadcastVoice(ws);
  }

  /// Cuts off sockets in a call that stopped pinging (see VOICE_STALE_SOCKET_MS), so they leave it.
  /// A socket that drops without a goodbye otherwise stays in its call until the runtime notices.
  /// Checked only when the room is awake anyway (a connection, a message, a board change), never on
  /// a timer, so it costs nothing extra; in a call someone is nearly always speaking or moving.
  /// Ones that never pinged (a client from before heartbeats) are left alone.
  #dropStale() {
    const now = Date.now();
    let dropped = false;
    for (const ws of openSockets(this.ctx)) {
      if (!this.#attachment(ws)?.voice) continue;
      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws);
      if (pinged && now - pinged.getTime() > VOICE_STALE_SOCKET_MS) {
        closeStale(ws, "No heartbeat");
        dropped = true;
      }
    }
    if (dropped) this.#broadcastVoice();
  }

  /// An alarm set by an earlier version of this room: nothing to do, and none is set again.
  async alarm() {}

  /// Voice: whether `userId` may create another SFU session now (and counts it if so).
  async allowVoiceSession(userId: string) {
    const now = Date.now();
    const recent = (this.#voiceSessionsCreated.get(userId) ?? []).filter(at => now - at < 60_000);
    const allowed = recent.length < VOICE_SESSIONS_PER_MINUTE;
    if (allowed) recent.push(now);
    this.#voiceSessionsCreated.set(userId, recent);
    return allowed;
  }

  /// Voice: records that `userId` created SFU session `sessionId` (before they learn its id).
  async registerVoiceSession(sessionId: string, userId: string) {
    const now = Date.now();
    this.#saveVoiceSession(sessionId, {userId, createdAt: now});
    // Now and then, drop records of sessions unused for too long to still be in a call. Those in
    // someone's call state right now count as used, however quiet the call.
    if (Math.random() < 0.05) {
      const live = openSockets(this.ctx).flatMap(ws => {
        const voice = this.#attachment(ws)?.voice;
        return voice ? voiceSessionIds(voice) : [];
      });
      this.#touchVoiceSessions([...new Set(live)]);
      this.ctx.storage.sql.exec(
        "DELETE FROM voice_session WHERE coalesce(last_used_at, created_at) < ?",
        now - VOICE_SESSION_TTL_MS
      );
    }
  }

  /// Voice: whether `userId` created SFU session `sessionId`, so may change it (the voice proxy
  /// asks before forwarding anything to an existing session). Marks it in use if so: a session
  /// only ever pulling talk channels (see TalkLink) is in nobody's call state to keep it.
  async isVoiceSessionOwner(sessionId: string, userId: string) {
    const owns = this.voiceSessionOwner(sessionId) === userId;
    if (owns) this.#touchVoiceSessions([sessionId]);
    return owns;
  }

  /// Marks SFU sessions as in use now (see VOICE_SESSION_TTL_MS).
  #touchVoiceSessions(sessionIds: string[]) {
    const now = Date.now();
    for (const id of sessionIds) {
      this.ctx.storage.sql.exec("UPDATE voice_session SET last_used_at = ? WHERE id = ?", now, id);
    }
  }

  /// Invitations: counts an email to each address that may get one now, and says why for those
  /// that may not (see INVITATION_EMAILS_PER_DAY). Only what's allowed is counted. One room per
  /// workspace runs one call at a time, so two owners sending at once can't both slip under the cap.
  /// Also counts the emails one person's email changes send (src/lib/auth.ts), in a room of their
  /// own, with a cap of `perDay`.
  async takeInvitationEmails(emails: string[], perDay = INVITATION_EMAILS_PER_DAY) {
    const now = Date.now();
    const since = now - INVITATION_EMAIL_WINDOW_MS;
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM invitation_email WHERE sent_at < ?", since);
    let sent = sql.exec<{n: number}>("SELECT count(*) AS n FROM invitation_email").one().n;
    const refused: Record<string, InvitationEmailRefusal> = {};
    for (const email of emails) {
      const toAddress = sql
        .exec<{n: number}>("SELECT count(*) AS n FROM invitation_email WHERE email = ?", email)
        .one().n;
      if (sent >= perDay) refused[email] = "workspace";
      else if (toAddress >= INVITATION_EMAILS_PER_ADDRESS_PER_DAY) refused[email] = "address";
      else {
        sql.exec("INSERT INTO invitation_email (email, sent_at) VALUES (?, ?)", email, now);
        sent++;
      }
    }
    return refused;
  }

  /// Invitations: uncounts an email `takeInvitationEmails` counted that didn't go out after all
  /// (the address was already invited, say).
  async returnInvitationEmail(email: string) {
    this.ctx.storage.sql.exec(
      `DELETE FROM invitation_email WHERE rowid =
        (SELECT rowid FROM invitation_email WHERE email = ? ORDER BY sent_at DESC LIMIT 1)`,
      email
    );
  }

  /// Drive: notes that the folder was shared with `email` for `userId`.
  async recordDriveShare(folderId: string, userId: string, email: string) {
    this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO drive_share (folder_id, user_id, email) VALUES (?, ?, ?)",
      folderId,
      userId,
      email.toLowerCase()
    );
  }

  /// Drive: the addresses the folder was shared with for `userId`.
  async driveShareEmails(folderId: string, userId: string) {
    return this.ctx.storage.sql
      .exec<{email: string}>(
        "SELECT email FROM drive_share WHERE folder_id = ? AND user_id = ?",
        folderId,
        userId
      )
      .toArray()
      .map(row => row.email);
  }

  /// Drive: forgets addresses whose access to the folder was taken away.
  async forgetDriveShares(folderId: string, userId: string, emails: string[]) {
    for (const email of emails) {
      this.ctx.storage.sql.exec(
        "DELETE FROM drive_share WHERE folder_id = ? AND user_id = ? AND email = ?",
        folderId,
        userId,
        email.toLowerCase()
      );
    }
  }

  /// Who created SFU session `sessionId`, if it's known.
  voiceSessionOwner(sessionId: string): string | undefined {
    return this.ctx.storage.sql
      .exec<{user_id: string}>("SELECT user_id FROM voice_session WHERE id = ?", sessionId)
      .toArray()[0]?.user_id;
  }

  #saveVoiceSession(sessionId: string, {userId, createdAt}: VoiceSessionRecord) {
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO voice_session (id, user_id, created_at, last_used_at) VALUES (?, ?, ?, ?)",
      sessionId,
      userId,
      createdAt,
      createdAt
    );
  }

  /// Voice: whether `userId` may receive these tracks. Only tracks published by someone in a room
  /// where this person visibly is too: no listening in without showing up, and nothing from
  /// another workspace.
  async canPullVoiceTracks(userId: string, tracks: {sessionId: string; trackName: string}[]) {
    const myRooms = new Set<string>();
    const trackRooms = new Map<string, string>();
    const moderations = this.#voiceModerations();
    for (const ws of openSockets(this.ctx)) {
      const attachment = this.#attachment(ws);
      const voice = attachment?.voice;
      if (!attachment || !voice?.room) continue;
      const {room} = voice;
      if (attachment.user.id === userId) myRooms.add(room);
      for (const track of Object.values(heardTracks(voice, moderations.get(attachment.user.id)))) {
        trackRooms.set(`${track.sessionId}/${track.trackName}`, room);
      }
    }
    return tracks.every(track => {
      const room = trackRooms.get(`${track.sessionId}/${track.trackName}`);
      return room !== undefined && myRooms.has(room);
    });
  }

  #attachment(ws: WebSocket): SocketAttachment | null {
    // deserializeAttachment() is typed `any`; it's only ever written in fetch()/webSocketMessage()
    // (null for a socket that has none).
    return ws.deserializeAttachment();
  }

  /// Everyone in a call, grouped by room. `closing` is a socket that's going away.
  #voiceState(closing?: WebSocket): VoiceState {
    const rooms: Record<string, VoiceParticipant[]> = {};
    const moderations = this.#voiceModerations();
    for (const ws of openSockets(this.ctx)) {
      if (ws === closing) continue;
      const attachment = this.#attachment(ws);
      if (!attachment?.voice) continue;
      const {connectionId, user, voice} = attachment;
      const {type: _, room, ...call} = voice;
      if (room === null) continue;
      const moderation = moderations.get(user.id);
      (rooms[room] ??= []).push({
        ...call,
        tracks: heardTracks(voice, moderation),
        connectionId,
        user,
        ...(moderation && {serverMuted: true}),
        ...(moderation?.deafened && {serverDeafened: true}),
      });
    }
    return {type: "voice", rooms};
  }

  /// Counts per call room right now.
  #voiceRoomCounts(closing?: WebSocket) {
    return roomCounts(this.#voiceState(closing));
  }

  /// Meters the streams delivered since the last call change (see `voiceUsageSince`), then starts
  /// a new period with `rooms`.
  #recordVoiceUsage(rooms: Record<string, VoiceRoomCounts>) {
    const now = Date.now();
    const workspaceId = this.ctx.id.name;
    if (workspaceId) {
      for (const period of voiceUsageSince(this.#voiceUsage, now)) {
        meter({
          workspaceId,
          meter: "sfu_stream_seconds",
          quantity: period.streamSeconds,
          detail: period.kind,
        });
      }
    }
    this.#voiceUsage = Object.keys(rooms).length > 0 ? {at: now, rooms} : undefined;
    void (this.#voiceUsage
      ? this.ctx.storage.put(VOICE_USAGE_KEY, this.#voiceUsage)
      : this.ctx.storage.delete(VOICE_USAGE_KEY));
  }

  #broadcastVoice(closing?: WebSocket) {
    const state = this.#voiceState(closing);
    this.#recordVoiceUsage(roomCounts(state));
    const message = JSON.stringify(state);
    for (const ws of openSockets(this.ctx)) {
      if (ws !== closing) ws.send(message);
    }
  }
}
