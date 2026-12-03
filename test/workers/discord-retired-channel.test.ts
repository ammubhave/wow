import {introspectWorkflowInstance, runInDurableObject} from "cloudflare:test";
import {env} from "cloudflare:workers";
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {
  type DiscordClient,
  retiredChannelState,
  VOICE_STATES_OBJECT,
} from "@/server/do/discord-client";

import {migrate} from "./db";

beforeAll(migrate);
afterEach(() => vi.restoreAllMocks());

const guildId = () => String(Math.floor(Math.random() * 1e15));

/** Discord answering GET /channels/:id with this channel name (and /gateway/bot as given). */
function discord({name, sessionStartsLeft = 1000}: {name: string; sessionStartsLeft?: number}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/gateway/bot")) {
      return Response.json({
        url: "wss://gateway.discord.gg",
        session_start_limit: {remaining: sessionStartsLeft, reset_after: 1000, total: 1000},
      });
    }
    if (url.includes("/channels/")) return Response.json({id: "c", name});
    throw new Error(`Unexpected fetch: ${url}`);
  });
}

/** The shared voice state snapshot, as if just taken from the gateway. */
const snapshot = (guilds: Record<string, string[]>) =>
  runInDurableObject(
    env.DISCORD_CLIENT.getByName(VOICE_STATES_OBJECT),
    async (client: DiscordClient) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- setting its private cache.
      (client as unknown as {voiceSnapshot: unknown}).voiceSnapshot = {
        at: Date.now(),
        guilds: new Map(Object.entries(guilds).map(([id, ids]) => [id, new Set(ids)])),
      };
    }
  );

const clearSnapshot = () =>
  runInDurableObject(
    env.DISCORD_CLIENT.getByName(VOICE_STATES_OBJECT),
    async (client: DiscordClient) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- clearing its private cache.
      (client as unknown as {voiceSnapshot: unknown}).voiceSnapshot = undefined;
    }
  );

describe("a retired puzzle channel's state", () => {
  it("is occupied while someone is connected, and empty after", async () => {
    const guild = guildId();
    discord({name: "✅ Lighthouse"});
    await snapshot({[guild]: ["c1", "other"]});
    await expect(retiredChannelState(guild, "c1")).resolves.toBe("occupied");
    await snapshot({[guild]: ["other"]});
    await expect(retiredChannelState(guild, "c1")).resolves.toBe("empty");
  });

  it("isn't retired until it's renamed (or once taken back for a puzzle)", async () => {
    const fetch = discord({name: "🧩 Lighthouse"});
    await expect(retiredChannelState(guildId(), "c1")).resolves.toBe("notRetired");
    // No need to ask who's in it.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("is unknown when the server isn't in the snapshot", async () => {
    discord({name: "✅ Lighthouse"});
    await snapshot({});
    // The cached snapshot is fresh, so it isn't taken again: the server just isn't known.
    await expect(retiredChannelState(guildId(), "c1")).resolves.toBe("unknown");
  });

  it("is unknown, without opening a gateway session, when few session starts are left", async () => {
    await clearSnapshot();
    const fetch = discord({name: "✅ Lighthouse", sessionStartsLeft: 10});
    await expect(retiredChannelState(guildId(), "c1")).resolves.toBe("unknown");
    const urls = fetch.mock.calls.map(([input]) =>
      String(input instanceof Request ? input.url : input)
    );
    expect(urls.some(url => url.includes("gateway.discord.gg"))).toBe(false);
  });

  it("is gone once deleted", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({message: "Unknown Channel"}, {status: 404})
    );
    await expect(retiredChannelState(guildId(), "c1")).resolves.toBe("gone");
  });
});

describe("deleting a retired puzzle channel", () => {
  it("waits while someone is in it, then deletes it", async () => {
    const id = crypto.randomUUID();
    await using instance = await introspectWorkflowInstance(
      env.DELETE_CHANNEL_AFTER_DELAY_WORKFLOW,
      id
    );
    await instance.modify(async m => {
      await m.disableSleeps();
      await m.mockStepResult({name: "check the channel 1"}, "occupied");
      await m.mockStepResult({name: "check the channel 2"}, "unknown");
      await m.mockStepResult({name: "check the channel 3"}, "empty");
      await m.mockStepResult({name: "delete the channel"}, "deleted");
    });
    await env.DELETE_CHANNEL_AFTER_DELAY_WORKFLOW.create({
      id,
      params: {workspaceId: guildId(), channelId: "c1"},
    });
    await expect(instance.waitForStepResult({name: "delete the channel"})).resolves.toBe("deleted");
    await instance.waitForStatus("complete");
  });

  it("stops when the channel is already gone", async () => {
    const id = crypto.randomUUID();
    await using instance = await introspectWorkflowInstance(
      env.DELETE_CHANNEL_AFTER_DELAY_WORKFLOW,
      id
    );
    await instance.modify(async m => {
      await m.disableSleeps();
      await m.mockStepResult({name: "check the channel 1"}, "gone");
      // Would fail the test run if reached.
      await m.mockStepError({name: "delete the channel"}, new Error("deleted a gone channel"));
    });
    await env.DELETE_CHANNEL_AFTER_DELAY_WORKFLOW.create({
      id,
      params: {workspaceId: guildId(), channelId: "c1"},
    });
    await instance.waitForStatus("complete");
  });
});
