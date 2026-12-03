import {
  DurableObject,
  env,
  WorkflowEntrypoint,
  WorkflowEvent,
  WorkflowStep,
} from "cloudflare:workers";
import {eq} from "drizzle-orm";
import {z} from "zod";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";

import {readVoiceStates} from "../discord-gateway";
import {
  CATEGORY,
  type DiscordSyncError,
  desiredRounds,
  discordErrorKind,
  planRetry,
  planSync,
  retryAfterSeconds,
  type SyncRetry,
  type SyncRound,
  VOICE,
} from "../discord-sync-plan";
import {discordBoard} from "../router/services/discord";

/** Attempts per request when Discord rate-limits it (429), and the longest wait we'll sit out. */
const MAX_ATTEMPTS = 5;
const MAX_RETRY_WAIT_SECONDS = 60;

/**
 * The most a request someone is waiting on (an announcement, the channel list) sits out Discord's
 * rate limits, all told: past that, it gets the 429 and says Discord is busy, rather than hanging
 * for minutes.
 */
export const REQUEST_MAX_WAIT_SECONDS = 3;

/**
 * A Discord API request. Rate-limited requests (429) are retried after the wait Discord asks for,
 * up to MAX_ATTEMPTS; after that, or once the waits would add up to more than `maxWaitSeconds`
 * (in the background, a single wait of up to MAX_RETRY_WAIT_SECONDS), the 429 response is
 * returned.
 */
export async function fetchDiscord(
  url: string,
  init?: Omit<RequestInit<RequestInitCfProperties>, "body"> & {body?: any},
  {maxWaitSeconds = Infinity}: {maxWaitSeconds?: number} = {}
) {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData)) {
    headers.set("content-type", "application/json");
  }
  headers.set("authorization", `Bot ${env.DISCORD_BOT_TOKEN}`);
  const body = init?.body
    ? init.body instanceof FormData
      ? init.body
      : JSON.stringify(init.body)
    : undefined;
  let waited = 0;
  for (let attempt = 1; ; attempt++) {
    // Retries are sequential by nature.
    // oxlint-disable-next-line no-await-in-loop
    const response = await fetch(`https://discord.com/api/v10${url}`, {...init, headers, body});
    if (response.status !== 429 || attempt >= MAX_ATTEMPTS) return response;
    // oxlint-disable-next-line no-await-in-loop
    const json: unknown = await response
      .clone()
      .json()
      .catch(() => undefined);
    const seconds = retryAfterSeconds(json, response.headers.get("retry-after"));
    if (seconds > MAX_RETRY_WAIT_SECONDS || waited + seconds > maxWaitSeconds) return response;
    waited += seconds;
    // oxlint-disable-next-line no-await-in-loop
    await new Promise(resolve => setTimeout(resolve, seconds * 1000 + 100));
  }
}

/** Discord's limit on a message's length. */
export const DISCORD_MESSAGE_MAX = 2000;

/**
 * Posts a plain message to a channel. The text often comes from people outside the team (an email
 * to the contact address) or from any member (an announcement), so it never pings anyone: without
 * `allowed_mentions`, an "@everyone" in an email's subject would ping the whole server. Text past
 * Discord's limit is cut off rather than having the whole post refused.
 */
export function postDiscordMessage(
  channelId: string,
  content: string,
  options?: Parameters<typeof fetchDiscord>[2]
) {
  return fetchDiscord(
    `/channels/${channelId}/messages`,
    {
      method: "POST",
      body: {
        content:
          content.length > DISCORD_MESSAGE_MAX
            ? `${content.slice(0, DISCORD_MESSAGE_MAX - 1)}…`
            : content,
        allowed_mentions: {parse: []},
      },
    },
    options
  );
}

const discordErrorSchema = z.object({
  code: z.number().optional(),
  message: z.string().optional(),
  global: z.boolean().optional(),
});

export class DiscordApiError extends Error {
  /** Discord's JSON error code (50013 is Missing Permissions, say), or 0. */
  readonly code: number;
  /** Discord's words, short: "50013: Missing Permissions". */
  readonly short: string;
  /** For a 429: the seconds Discord asked us to wait. */
  readonly retryAfter: number | undefined;
  /** For a 429: the bot's limit across all of Discord, not just this request's. */
  readonly global: boolean;

  constructor(
    readonly status: number,
    method: string,
    url: string,
    readonly body: string,
    retryAfterHeader: string | null = null
  ) {
    super(`Discord ${method} ${url} failed with ${status}: ${body.slice(0, 500)}`);
    this.name = "DiscordApiError";
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      // Not JSON: the raw text stands in for Discord's message.
    }
    const parsed = discordErrorSchema.safeParse(json).data;
    this.code = parsed?.code ?? 0;
    this.short = parsed?.message
      ? `${parsed.code ? `${parsed.code}: ` : ""}${parsed.message}`
      : `${status}: ${body.slice(0, 200)}`;
    this.global = parsed?.global ?? false;
    this.retryAfter = status === 429 ? retryAfterSeconds(json, retryAfterHeader) : undefined;
  }
}

/** What went wrong, for the owners (DiscordClient.syncError). */
function syncError(error: unknown): DiscordSyncError {
  if (error instanceof DiscordApiError) {
    return {
      kind: discordErrorKind(error.status, error.code, error.body),
      detail: error.short,
      at: Date.now(),
    };
  }
  return {
    kind: discordErrorKind(undefined, 0, ""),
    detail: (error instanceof Error ? error.message : String(error)).slice(0, 200),
    at: Date.now(),
  };
}

/**
 * Discord refusing to rename a channel for now: it allows only a couple of renames per channel
 * every ten minutes, and answers more with a long wait. Not the bot's global limit.
 */
const isRenameRateLimit = (error: unknown): error is DiscordApiError =>
  error instanceof DiscordApiError && error.status === 429 && !error.global;

/** A Discord API request that throws a DiscordApiError unless it succeeds; returns the JSON body. */
async function discordRequest(
  url: string,
  init?: Parameters<typeof fetchDiscord>[1]
): Promise<unknown> {
  const response = await fetchDiscord(url, init);
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new DiscordApiError(
      response.status,
      init?.method ?? "GET",
      url,
      detail,
      response.headers.get("retry-after")
    );
  }
  if (response.status === 204) return undefined;
  return await response.json();
}

type SyncWorkspace = {discordGuildId: string; rounds: SyncRound[]};

/** Storage key for the puzzle id → voice channel id mapping. */
const PUZZLE_CHANNELS_KEY = "puzzleChannels";

/** Storage key for a failed sync waiting on its retry (the alarm): a SyncRetry. */
const RETRY_KEY = "syncRetry";

/** Storage key for what went wrong in the last sync, if anything: a DiscordSyncError. */
const SYNC_ERROR_KEY = "syncError";

/** What a sync that didn't throw still left undone. */
type SyncOutcome = {
  /** Something Discord refused (one puzzle's channel, say): the first, for the owners. */
  problem?: DiscordSyncError;
  /** Seconds until Discord allows the renames it put off. */
  renameRetryAfter?: number;
};

/**
 * Whether trying again later could help: Discord being down or rate-limiting us, or the network.
 * Not Discord refusing (the bot removed from the server, say), which a retry won't change.
 */
const isRetryable = (error: unknown) =>
  !(error instanceof DiscordApiError) || error.status === 429 || error.status >= 500;

export class DiscordClient extends DurableObject<Env> {
  /** The running sync, if any: there is never more than one at a time. */
  private running: Promise<void> | undefined;
  /** The latest board received while a sync ran: synced once that run finishes. */
  private pending: SyncWorkspace | undefined;

  /**
   * Mirror the board into the guild. Never runs two syncs at once: a call during a sync queues the
   * board it was given, and any number of such calls coalesce into one follow-up sync of the latest.
   * Resolves when the guild has caught up with this call's board (or a newer one).
   *
   * Not inside blockConcurrencyWhile: a first sync of a big board, or one waiting out Discord's
   * rate limits, can take well over the 30 seconds after which that resets the object.
   */
  public async sync(workspace: SyncWorkspace) {
    this.pending = workspace;
    this.running ??= this.drain().finally(() => {
      this.running = undefined;
    });
    await this.running;
  }

  private async drain() {
    let workspace: SyncWorkspace | undefined;
    let failure: unknown;
    let outcome: SyncOutcome = {};
    while (this.pending) {
      workspace = this.pending;
      this.pending = undefined;
      failure = undefined;
      outcome = {};
      try {
        // Sequential on purpose: each run must finish before the next starts.
        // oxlint-disable-next-line no-await-in-loop
        outcome = await this.syncOnce(workspace);
      } catch (error) {
        console.error("Discord sync failed", error);
        failure = error;
      }
    }
    // Only the last run counts: it synced the latest board, so it covers any that failed before.
    if (workspace) await this.settle(workspace.discordGuildId, failure, outcome);
  }

  /**
   * After a sync: if it failed for a reason that may pass, or Discord put off some renames, tries
   * again later (an alarm, so it happens even if nobody touches the board, and survives this
   * object being restarted). The sync is idempotent, so a retry just syncs the board as it is then.
   * Also notes what went wrong, for the owners, or that nothing did.
   */
  private async settle(guildId: string, failure: unknown, outcome: SyncOutcome) {
    const problem = failure === undefined ? outcome.problem : syncError(failure);
    if (problem) await this.ctx.storage.put(SYNC_ERROR_KEY, problem);
    else await this.ctx.storage.delete(SYNC_ERROR_KEY);

    const current = await this.ctx.storage.get<SyncRetry>(RETRY_KEY);
    const deferred = failure === undefined ? outcome.renameRetryAfter : undefined;
    const step = planRetry(
      current,
      guildId,
      failure === undefined
        ? deferred === undefined
          ? "none"
          : "passing"
        : isRetryable(failure)
          ? "passing"
          : "lasting"
    );
    if (step.kind === "retry") {
      await this.ctx.storage.put(RETRY_KEY, step.retry);
      // Not before Discord allows the renames again.
      const seconds = Math.max(step.delaySeconds, (deferred ?? 0) + 1);
      await this.ctx.storage.setAlarm(Date.now() + seconds * 1000);
      return;
    }
    if (step.kind === "giveUp") {
      console.error(`Discord sync of ${guildId}: giving up after ${step.attempts} retries`);
    }
    if (current) {
      await this.ctx.storage.delete(RETRY_KEY);
      await this.ctx.storage.deleteAlarm();
    }
  }

  /** Retrying a failed sync: with the board as it is now, if the server still mirrors one. */
  async alarm() {
    const retry = await this.ctx.storage.get<SyncRetry>(RETRY_KEY);
    if (!retry) return;
    const board = await discordBoard({discordGuildId: retry.guildId});
    if (!board) {
      // Disconnected, or switched to WOW calls, since: nothing to sync.
      await this.ctx.storage.delete(RETRY_KEY);
      return;
    }
    await this.sync(board);
  }

  /** What went wrong in the last sync, or null if it went through (for the Discord settings). */
  public async syncError() {
    return (await this.ctx.storage.get<DiscordSyncError>(SYNC_ERROR_KEY)) ?? null;
  }

  private async syncOnce(workspace: SyncWorkspace): Promise<SyncOutcome> {
    const guildId = workspace.discordGuildId;
    const existing = await this.channels(guildId);

    const rounds = desiredRounds(workspace.rounds);
    const stored = (await this.ctx.storage.get<Record<string, string>>(PUZZLE_CHANNELS_KEY)) ?? {};
    const plan = planSync(
      rounds,
      existing.map(channel => ({
        id: channel.id,
        name: channel.name,
        type: channel.type,
        parentId: channel.parent_id,
      })),
      stored
    );

    // Puzzle id → channel id, for puzzles whose channel this run settled; saved even if it fails
    // partway, keeping earlier entries for puzzles it didn't reach.
    const puzzleIds = new Set(rounds.flatMap(round => round.puzzles.flatMap(p => p.id ?? [])));
    const settled = new Map<string, string>();
    const outcome: SyncOutcome = {};
    // A rename Discord won't do yet: the channel keeps its name, and the retry renames it.
    const deferRename = (error: DiscordApiError) => {
      console.warn("Discord sync: putting off a rename", error);
      const seconds = error.retryAfter ?? 0;
      outcome.renameRetryAfter = Math.max(outcome.renameRetryAfter ?? 0, seconds);
    };

    // Discord API calls below are intentionally sequential: channel creation order determines
    // channel position, and Discord rate-limits channel create/update/delete per guild.
    /* oxlint-disable no-await-in-loop */
    try {
      const categories = new Map(plan.categories);
      for (const round of plan.createCategories) {
        const category = await this.createChannel({guildId, name: round, type: CATEGORY});
        categories.set(round, category.id);
      }

      for (const action of plan.voices) {
        try {
          if (action.kind === "create") {
            const channel = await this.createChannel({
              guildId,
              name: action.name,
              type: VOICE,
              parentId: categories.get(action.round),
            });
            if (action.puzzleId) settled.set(action.puzzleId, channel.id);
            continue;
          }
          if (action.kind === "update") {
            const parentId =
              action.round !== undefined ? (categories.get(action.round) ?? null) : undefined;
            try {
              await this.updateChannel(action.channelId, {
                ...(action.name !== undefined && {name: `🧩 ${action.name}`}),
                ...(parentId !== undefined && {parentId}),
              });
            } catch (error) {
              if (action.name === undefined || !isRenameRateLimit(error)) throw error;
              deferRename(error);
              // Still moved to its round now; only the name waits.
              if (parentId !== undefined) await this.updateChannel(action.channelId, {parentId});
            }
          }
          if (action.puzzleId) settled.set(action.puzzleId, action.channelId);
        } catch (error) {
          // One puzzle Discord rejects (say, a name it won't take) shouldn't hold up the rest.
          if (!(error instanceof DiscordApiError) || error.status === 429) throw error;
          console.error("Discord sync: skipping a puzzle's channel", error);
          outcome.problem ??= syncError(error);
        }
      }

      for (const channel of plan.retireVoices) {
        // Its deletion is scheduled before the rename: once renamed, a channel is no longer WOW's
        // to sync (no 🧩), so if scheduling failed after the rename it would be left forever.
        // This way a failure throws while the channel is still unclaimed, and the sync's retry
        // retires it again. The workflow only deletes it once it's renamed and empty, so one
        // scheduled before a rename Discord puts off waits for it (and a duplicate from a retried
        // rename finds the channel gone).
        await env.DELETE_CHANNEL_AFTER_DELAY_WORKFLOW.create({
          id: crypto.randomUUID(),
          params: {channelId: channel.id, workspaceId: this.ctx.id.name!},
        });
        try {
          await this.updateChannel(channel.id, {
            name: `${RETIRED_PREFIX}${channel.name}`,
            parentId: channel.parentId,
          });
        } catch (error) {
          if (!isRenameRateLimit(error)) throw error;
          // Left as it is: the retry renames it.
          deferRename(error);
        }
      }
      for (const channelId of plan.deleteVoices) {
        await this.deleteChannel(channelId);
      }
      for (const channelId of plan.deleteCategories) {
        await this.deleteChannel(channelId);
      }
    } finally {
      if (puzzleIds.size > 0 || Object.keys(stored).length > 0) {
        const next: Record<string, string> = {};
        for (const id of puzzleIds) {
          const channelId = settled.get(id) ?? stored[id];
          if (channelId) next[id] = channelId;
        }
        await this.ctx.storage.put(PUZZLE_CHANNELS_KEY, next);
      }
    }
    /* oxlint-enable no-await-in-loop */
    return outcome;
  }

  public async createChannel({
    guildId,
    name,
    type,
    parentId,
  }: {
    guildId: string;
    name: string;
    type: number;
    parentId?: string;
  }) {
    const response = await discordRequest(`/guilds/${guildId}/channels`, {
      method: "POST",
      body: {name: `🧩 ${name}`, type, parent_id: parentId ?? null},
    });
    return z.object({id: z.string()}).parse(response);
  }

  /** `name` is the full channel name, prefix included. */
  public async updateChannel(channelId: string, data: {parentId?: string | null; name?: string}) {
    return await discordRequest(`/channels/${channelId}`, {
      method: "PATCH",
      body: {parent_id: data.parentId, name: data.name},
    });
  }

  /** Deletes a channel; one that's already gone counts as deleted. */
  public async deleteChannel(channelId: string) {
    try {
      await discordRequest(`/channels/${channelId}`, {method: "DELETE"});
    } catch (error) {
      if (error instanceof DiscordApiError && error.status === 404) return;
      throw error;
    }
  }

  /** WOW's channels in the server, or undefined if Discord didn't list them. */
  public async listChannels(guildId: string) {
    return await this.channels(guildId).catch((error: unknown) => {
      console.error("Couldn't list Discord channels", error);
      return undefined;
    });
  }

  /** WOW's channels in the server (names without the 🧩); throws a DiscordApiError if it can't. */
  private async channels(guildId: string) {
    const response = await discordRequest(`/guilds/${guildId}/channels`);
    const channelSchema = z.object({
      id: z.string(),
      name: z.string(),
      type: z.number(),
      parent_id: z.string().nullable(),
    });
    return z
      .array(z.any())
      .transform(as =>
        as.flatMap(a => {
          const parsed = channelSchema.safeParse(a);
          if (parsed.success) {
            return [parsed.data];
          }
          return [];
        })
      )
      .parse(response)
      .filter(channel => channel.name.startsWith("🧩 "))
      .map(channel => {
        // Freshly parsed objects, so mutating in place is safe.
        channel.name = channel.name.replace("🧩 ", "");
        return channel;
      });
  }

  /** Forgets which channel is whose (when the server is disconnected from its workspace). */
  public async forgetChannels() {
    await this.ctx.storage.delete(PUZZLE_CHANNELS_KEY);
  }

  /** The last gateway snapshot of who's in voice (VOICE_STATES_OBJECT only), and when it was taken. */
  private voiceSnapshot: {at: number; guilds: Map<string, Set<string>>} | undefined;
  /** The snapshot being taken, which concurrent callers share. */
  private snapshotting: Promise<Map<string, Set<string>> | undefined> | undefined;

  /**
   * The voice channels in a server with someone connected, or null when that can't be told just
   * now (Discord's gateway failing, or too few session starts left today). Called on the one
   * object named VOICE_STATES_OBJECT: session starts are counted per bot, so one place takes the
   * snapshots, and shares each (it covers every server) for VOICE_SNAPSHOT_TTL_MS.
   */
  public async occupiedVoiceChannels(guildId: string): Promise<string[] | null> {
    const fresh =
      this.voiceSnapshot && Date.now() - this.voiceSnapshot.at < VOICE_SNAPSHOT_TTL_MS
        ? this.voiceSnapshot.guilds
        : undefined;
    const guilds =
      fresh ??
      (await (this.snapshotting ??= this.takeVoiceSnapshot().finally(() => {
        this.snapshotting = undefined;
      })));
    const channels = guilds?.get(guildId);
    return channels ? [...channels] : null;
  }

  private async takeVoiceSnapshot() {
    // Until the next snapshot, a failed one stands as "nothing known": a failing gateway isn't
    // asked again (spending a session start each time) by every caller in the meantime.
    const unknown = () => {
      this.voiceSnapshot = {at: Date.now(), guilds: new Map()};
      return undefined;
    };
    try {
      const gateway = gatewayBotSchema.parse(await discordRequest("/gateway/bot"));
      const {remaining, reset_after: resetAfter} = gateway.session_start_limit;
      if (remaining <= MIN_SESSION_STARTS_LEFT) {
        console.warn(
          `Discord voice states: only ${remaining} session starts left (reset in ${Math.round(resetAfter / 1000)}s), not taking a snapshot`
        );
        return unknown();
      }
      const response = await fetch(
        `${gateway.url.replace(/^wss:/, "https:")}/?v=10&encoding=json`,
        {headers: {Upgrade: "websocket"}}
      );
      const socket = response.webSocket;
      if (!socket)
        throw new Error(`The gateway didn't upgrade the connection (${response.status})`);
      socket.accept();
      const guilds = await readVoiceStates(socket, env.DISCORD_BOT_TOKEN);
      this.voiceSnapshot = {at: Date.now(), guilds};
      return guilds;
    } catch (error) {
      console.error("Couldn't read Discord voice states", error);
      return unknown();
    }
  }
}

/** Retired channels are renamed with this: no longer 🧩, so no longer synced. */
const RETIRED_PREFIX = "✅ ";

/** The DiscordClient that takes gateway snapshots of who's in voice (not a server id). */
export const VOICE_STATES_OBJECT = "voice-states";
/** How long a snapshot of who's in voice is good for. */
const VOICE_SNAPSHOT_TTL_MS = 60_000;
/**
 * Session starts (of 1000 a day) left for anything else: running out terminates the bot's
 * sessions and resets its token, so snapshots stop well before that (channels just wait).
 */
const MIN_SESSION_STARTS_LEFT = 300;

const gatewayBotSchema = z.object({
  url: z.string(),
  session_start_limit: z.object({remaining: z.number(), reset_after: z.number()}),
});

/**
 * Where a retired puzzle's voice channel stands: gone (deleted, or out of the bot's reach), not
 * retired (its rename is still to come, or it was taken back for a puzzle), someone still in it,
 * empty, or unknown (who's in voice can't be told just now).
 */
export async function retiredChannelState(
  guildId: string,
  channelId: string
): Promise<"gone" | "notRetired" | "occupied" | "empty" | "unknown"> {
  const response = await fetchDiscord(`/channels/${channelId}`);
  if (response.status === 404 || response.status === 403) return "gone";
  if (!response.ok) throw new Error(`Discord didn't return the channel (${response.status})`);
  const channel = z.object({name: z.string()}).parse(await response.json());
  if (!channel.name.startsWith(RETIRED_PREFIX)) return "notRetired";
  const occupied =
    await env.DISCORD_CLIENT.getByName(VOICE_STATES_OBJECT).occupiedVoiceChannels(guildId);
  if (occupied === null) return "unknown";
  return occupied.includes(channelId) ? "occupied" : "empty";
}

type DeleteChannelAfterDelayWorkflowParams = {workspaceId: string; channelId: string};

/** How often a retired channel that can't be deleted yet is looked at again, and how many times. */
const RECHECK_EVERY = "10 minutes";
export const MAX_DELETE_CHECKS = 72;

/**
 * Deletes a done puzzle's voice channel ten minutes after it's retired (renamed `✅ name`), so
 * whoever is in it can finish up. Never while someone is still connected: an occupied channel, or
 * one whose occupants can't be told just now, is looked at again every ten minutes; after
 * MAX_DELETE_CHECKS (12 hours) it's left in place, and logged.
 */
export class DeleteChannelAfterDelayWorkflow extends WorkflowEntrypoint<
  Env,
  DeleteChannelAfterDelayWorkflowParams
> {
  async run(event: WorkflowEvent<DeleteChannelAfterDelayWorkflowParams>, step: WorkflowStep) {
    // `workspaceId` is the Discord server's id: the DiscordClient's name.
    const {workspaceId: guildId, channelId} = event.payload;
    await step.sleep("sleep for 10 minutes", "10 minutes");
    let state: Awaited<ReturnType<typeof retiredChannelState>> = "unknown";
    for (let check = 1; check <= MAX_DELETE_CHECKS; check++) {
      if (check > 1) {
        // oxlint-disable-next-line no-await-in-loop -- each check waits for the one before.
        await step.sleep(`wait to check again ${check}`, RECHECK_EVERY);
      }
      try {
        // oxlint-disable-next-line no-await-in-loop -- as above.
        state = await step.do(
          `check the channel ${check}`,
          {retries: {limit: 3, delay: "30 seconds", backoff: "exponential"}, timeout: "1 minute"},
          () => retiredChannelState(guildId, channelId)
        );
      } catch (error) {
        // Discord kept failing: as good as not knowing who's in it.
        console.warn(`Couldn't check the channel ${channelId} of ${guildId}`, error);
        state = "unknown";
      }
      if (state === "gone") return;
      if (state === "empty") {
        // A step, so a Discord outage or rate limit just then is retried instead of leaving the
        // channel behind.
        // oxlint-disable-next-line no-await-in-loop -- the last step.
        await step.do(
          "delete the channel",
          {retries: {limit: 6, delay: "30 seconds", backoff: "exponential"}},
          () => env.DISCORD_CLIENT.getByName(guildId).deleteChannel(channelId)
        );
        return;
      }
    }
    console.warn(
      `Leaving the retired channel ${channelId} of ${guildId}: still ${state} after ${MAX_DELETE_CHECKS} checks`
    );
  }
}

type DiscordDisconnectParams = {guildId: string};

/**
 * Removes WOW's channels from a Discord server that was disconnected from its workspace. The
 * workspace is unlinked first (workspaces.discord.disconnect), so it doesn't wait for this; each
 * channel is its own retried step, so Discord's rate limits or an outage can't leave some behind.
 * Stops if the server is linked to a workspace again meanwhile: its channels are wanted again.
 */
export class DiscordDisconnectWorkflow extends WorkflowEntrypoint<Env, DiscordDisconnectParams> {
  async run(event: WorkflowEvent<DiscordDisconnectParams>, step: WorkflowStep) {
    const {guildId} = event.payload;
    const client = () => env.DISCORD_CLIENT.getByName(guildId);
    const channelIds = await step.do("list WOW's channels", RETRIES, async () => {
      const channels = await client().listChannels(guildId);
      // Discord didn't answer (or the bot was removed from the server: then this keeps failing,
      // and there's nothing WOW can delete anyway).
      if (channels === undefined) throw new Error(`Couldn't list the channels of ${guildId}`);
      // Channels inside categories first, so a category is empty when it goes.
      return channels
        .toSorted((a, b) => Number(a.parent_id === null) - Number(b.parent_id === null))
        .map(channel => channel.id);
    });
    for (const channelId of channelIds) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time: Discord rate-limits deletes per server.
      const linked = await step.do(`check ${channelId}`, () => isLinked(guildId));
      if (linked) return;
      // oxlint-disable-next-line no-await-in-loop -- as above.
      await step.do(`delete ${channelId}`, RETRIES, () => client().deleteChannel(channelId));
    }
    await step.do("forget the channels", async () => {
      if (!(await isLinked(guildId))) await client().forgetChannels();
    });
  }
}

const RETRIES = {retries: {limit: 6, delay: "30 seconds", backoff: "exponential"}} as const;

/** Whether a workspace uses this Discord server (again). */
async function isLinked(guildId: string) {
  const workspace = await db
    .select({id: schema.organization.id})
    .from(schema.organization)
    .where(eq(schema.organization.discordGuildId, guildId))
    .get();
  return workspace !== undefined;
}
