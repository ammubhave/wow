import {runDurableObjectAlarm, runInDurableObject} from "cloudflare:test";
import {env} from "cloudflare:workers";
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";

import type {SyncRetry} from "@/server/discord-sync-plan";
import type {DiscordClient} from "@/server/do/discord-client";

import {migrate} from "./db";

beforeAll(migrate);
afterEach(() => vi.restoreAllMocks());

/** A workspace mirrored to its own Discord server (a new one per test), with no rounds yet. */
async function connectedWorkspace() {
  const guildId = String(Math.floor(Math.random() * 1e15));
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO organization (id, name, slug, created_at, discord_guild_id, voice_tool)
     VALUES (?, 'Team', ?, ?, ?, 'discord')`
  )
    .bind(id, `team-${id.slice(0, 8)}`, Date.now(), guildId)
    .run();
  return {id, guildId, stub: env.DISCORD_CLIENT.getByName(guildId)};
}

/** Discord answering every request with `status` (its channel list is empty when it's up). */
function discordAnswers(status: number) {
  // A fresh spy each time (spying again would return the same one, calls and all).
  vi.restoreAllMocks();
  return vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://discord.com/")) throw new Error(`Unexpected fetch: ${url}`);
    return status === 200
      ? Response.json([])
      : new Response(JSON.stringify({message: "nope"}), {status});
  });
}

const retryState = (stub: DurableObjectStub<DiscordClient>) =>
  runInDurableObject(stub, async (_client: DiscordClient, state) => ({
    retry: await state.storage.get<SyncRetry>("syncRetry"),
    alarm: await state.storage.getAlarm(),
  }));

describe("Discord sync retries", () => {
  it("retries a sync that failed while Discord was down, from an alarm", async () => {
    const {guildId, stub} = await connectedWorkspace();
    discordAnswers(503);
    const before = Date.now();
    await stub.sync({discordGuildId: guildId, rounds: []});

    const failed = await retryState(stub);
    expect(failed.retry).toEqual({guildId, attempts: 1});
    // The first retry is 30 seconds out.
    expect(failed.alarm! - before).toBeGreaterThanOrEqual(29_000);
    expect(failed.alarm! - before).toBeLessThan(40_000);

    // Discord is back: the alarm syncs the board as it is now, and nothing is left scheduled.
    const fetch = discordAnswers(200);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      `https://discord.com/api/v10/guilds/${guildId}/channels`,
      expect.anything()
    );
    expect(await retryState(stub)).toEqual({retry: undefined, alarm: null});
  });

  it("backs off when the retry fails too", async () => {
    const {guildId, stub} = await connectedWorkspace();
    discordAnswers(500);
    await stub.sync({discordGuildId: guildId, rounds: []});
    const before = Date.now();
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const state = await retryState(stub);
    expect(state.retry).toEqual({guildId, attempts: 2});
    expect(state.alarm! - before).toBeGreaterThanOrEqual(59_000);
  });

  it("doesn't retry when Discord refuses (the bot was removed, say)", async () => {
    const {guildId, stub} = await connectedWorkspace();
    discordAnswers(403);
    await stub.sync({discordGuildId: guildId, rounds: []});
    expect(await retryState(stub)).toEqual({retry: undefined, alarm: null});
  });

  it("drops the retry if the server was disconnected meanwhile", async () => {
    const {id, guildId, stub} = await connectedWorkspace();
    discordAnswers(503);
    await stub.sync({discordGuildId: guildId, rounds: []});
    await env.DB.prepare("UPDATE organization SET discord_guild_id = NULL WHERE id = ?")
      .bind(id)
      .run();

    const fetch = discordAnswers(200);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect((await retryState(stub)).retry).toBeUndefined();
  });
});

const puzzle = (id: string, name: string) => ({
  id,
  name,
  status: null,
  importance: null,
  isMetaPuzzle: false,
});

/** Discord with one round's category and one puzzle's channel; `answer` handles the rest. */
function discordWith(answer: (method: string, url: string) => Response | undefined) {
  vi.restoreAllMocks();
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = init?.method ?? "GET";
    const answered = answer(method, url);
    if (answered) return answered;
    if (method === "GET" && url.endsWith("/channels")) {
      return Response.json([
        {id: "c", name: "🧩 R", type: 4, parent_id: null},
        {id: "v", name: "🧩 Old", type: 2, parent_id: "c"},
      ]);
    }
    return Response.json({id: "new"});
  });
}

const syncState = (stub: DurableObjectStub<DiscordClient>) =>
  runInDurableObject(stub, async (client: DiscordClient, state) => ({
    retry: await state.storage.get<SyncRetry>("syncRetry"),
    alarm: await state.storage.getAlarm(),
    error: await client.syncError(),
  }));

describe("Discord sync problems", () => {
  it("puts off a rename Discord rate-limits, finishes the rest, and retries it then", async () => {
    const {guildId, stub} = await connectedWorkspace();
    await runInDurableObject(stub, (_client: DiscordClient, state) =>
      state.storage.put("puzzleChannels", {p1: "v"})
    );
    const fetch = discordWith((method, url) =>
      method === "PATCH" && url.endsWith("/channels/v")
        ? Response.json(
            {message: "You are being rate limited.", retry_after: 300, global: false},
            {status: 429}
          )
        : undefined
    );
    const before = Date.now();
    await stub.sync({
      discordGuildId: guildId,
      rounds: [{name: "R", puzzles: [puzzle("p1", "New"), puzzle("p2", "Other")]}],
    });

    // The other puzzle still got its channel.
    expect(fetch).toHaveBeenCalledWith(
      `https://discord.com/api/v10/guilds/${guildId}/channels`,
      expect.objectContaining({method: "POST"})
    );
    const state = await syncState(stub);
    expect(state.retry).toEqual({guildId, attempts: 1});
    expect(state.alarm! - before).toBeGreaterThanOrEqual(300_000);
    expect(state.error).toBeNull();
  });

  it("tells the owners when Discord refuses, until a sync goes through", async () => {
    const {guildId, stub} = await connectedWorkspace();
    const board = {discordGuildId: guildId, rounds: [{name: "R", puzzles: [puzzle("p1", "P")]}]};
    discordWith((method, url) =>
      method === "POST" && url.endsWith(`/guilds/${guildId}/channels`)
        ? Response.json({code: 50_013, message: "Missing Permissions"}, {status: 403})
        : undefined
    );
    await stub.sync(board);
    expect((await syncState(stub)).error).toMatchObject({
      kind: "permission",
      detail: "50013: Missing Permissions",
    });

    discordWith(() => undefined);
    await stub.sync(board);
    expect((await syncState(stub)).error).toBeNull();
  });
});

// "Old" is no puzzle's any more: retired (renamed ✅) and scheduled for deletion.
const retiringBoard = (guildId: string) => ({
  discordGuildId: guildId,
  rounds: [{name: "R", puzzles: [puzzle("p2", "Other")]}],
});
const renamed = (fetch: ReturnType<typeof discordWith>) =>
  fetch.mock.calls.some(
    ([input, init]) =>
      String(input instanceof Request ? input.url : input).endsWith("/channels/v") &&
      init?.method === "PATCH"
  );

describe("retiring a done puzzle's channel", () => {
  it("schedules the deletion even when Discord puts off the rename", async () => {
    const {guildId, stub} = await connectedWorkspace();
    const fetch = discordWith((method, url) =>
      method === "PATCH" && url.endsWith("/channels/v")
        ? Response.json({message: "Slow down", retry_after: 300, global: false}, {status: 429})
        : undefined
    );
    const create = vi
      .spyOn(env.DELETE_CHANNEL_AFTER_DELAY_WORKFLOW, "create")
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only its id is read.
      .mockResolvedValue({id: "w"} as WorkflowInstance);
    await stub.sync(retiringBoard(guildId));
    expect(renamed(fetch)).toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({params: {channelId: "v", workspaceId: guildId}})
    );
    expect((await syncState(stub)).retry).toEqual({guildId, attempts: 1});
  });

  it("doesn't rename the channel (orphaning it) when the deletion can't be scheduled", async () => {
    const {guildId, stub} = await connectedWorkspace();
    const fetch = discordWith(() => undefined);
    vi.spyOn(env.DELETE_CHANNEL_AFTER_DELAY_WORKFLOW, "create").mockRejectedValue(
      new Error("Workflows is down")
    );
    await stub.sync(retiringBoard(guildId));
    // Still a 🧩 channel no puzzle claims: the retry retires it.
    expect(renamed(fetch)).toBe(false);
    expect((await syncState(stub)).retry).toEqual({guildId, attempts: 1});
  });
});
