import {call} from "@orpc/server";
import {runInDurableObject} from "cloudflare:test";
import {env} from "cloudflare:workers";
import {eq} from "drizzle-orm";
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {fetchDiscord} from "@/server/do/discord-client";
import type {NotificationRoom} from "@/server/do/notification";
import {workspacesRouter} from "@/server/router/workspaces";

import {migrate} from "./db";

beforeAll(migrate);
afterEach(() => vi.restoreAllMocks());

const id = () => crypto.randomUUID();

// Who's calling, from a test-only header (as in members.test.ts).
vi.mock("@/server/request-session", () => ({
  getHeadersSession: async (headers: Headers) => {
    const userId = headers.get("x-test-user");
    if (!userId) return null;
    const user = await db.select().from(schema.user).where(eq(schema.user.id, userId)).get();
    return user ? {user, session: {id: userId, userId, token: userId}} : null;
  },
}));

/** A workspace (with a Discord server, if given) and its owner's request context. */
async function setup(discordGuildId: string | null = null) {
  const userId = id();
  await db.insert(schema.user).values({id: userId, name: "Ada", email: `${userId}@wow.test`});
  const workspaceId = id();
  await db
    .insert(schema.organization)
    .values({
      id: workspaceId,
      name: "Waffles",
      slug: workspaceId,
      createdAt: new Date(),
      discordGuildId,
      ...(discordGuildId && {voiceTool: "discord" as const}),
    });
  await db
    .insert(schema.member)
    .values({id: id(), organizationId: workspaceId, userId, role: "owner", createdAt: new Date()});
  return {workspaceId, context: {context: {headers: new Headers({"x-test-user": userId})}}};
}

const announcements = (workspaceId: string) =>
  runInDurableObject(
    env.NOTIFICATION_ROOMS.getByName(workspaceId),
    async (room: NotificationRoom) =>
      room.sql.exec<{n: number}>(`SELECT count(*) AS n FROM notification`).one().n
  );

/** Discord answering 429s, asking for `seconds` each time. */
const rateLimited = (seconds: number) =>
  vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () =>
      Response.json({message: "You are being rate limited.", retry_after: seconds}, {status: 429})
    );

describe("announcing", () => {
  it("notifies everyone once per announcement, however often it's sent", async () => {
    const {workspaceId, context} = await setup();
    const input = {workspaceSlug: workspaceId, message: "Lunch!", channelId: null};
    const requestId = id();
    const first = await call(workspacesRouter.announce, {...input, requestId}, context);
    const retry = await call(workspacesRouter.announce, {...input, requestId}, context);
    expect(first).toEqual({discord: "none"});
    expect(retry).toEqual({discord: "none"});
    expect(await announcements(workspaceId)).toBe(1);
    // A new announcement (a new id) goes out.
    await call(workspacesRouter.announce, {...input, requestId: id()}, context);
    expect(await announcements(workspaceId)).toBe(2);
  });

  it("doesn't wait out Discord's rate limits for long", async () => {
    const {workspaceId, context} = await setup("123");
    rateLimited(30);
    const started = Date.now();
    const result = await call(
      workspacesRouter.announce,
      {workspaceSlug: workspaceId, message: "Lunch!", channelId: "456", requestId: id()},
      context
    );
    // Announced in WOW, not to Discord, without sitting out the 30 seconds.
    expect(result).toEqual({discord: "failed"});
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await announcements(workspaceId)).toBe(1);
  });
});

describe("fetchDiscord", () => {
  it("retries 429s only while the waits add up to no more than allowed", async () => {
    const fetch = rateLimited(0.4);
    const response = await fetchDiscord("/channels/1", undefined, {maxWaitSeconds: 1});
    expect(response.status).toBe(429);
    // Two waits of 0.4 seconds fit in one second; a third doesn't.
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe("listing a Discord server's text channels", () => {
  it("says clearly when Discord doesn't list them", async () => {
    const {workspaceId, context} = await setup("123");
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({message: "Missing Access", code: 50001}, {status: 403})
    );
    await expect(
      call(workspacesRouter.discord.listTextChannels, {workspaceSlug: workspaceId}, context)
    ).rejects.toMatchObject({code: "SERVICE_UNAVAILABLE", message: expect.stringContaining("bot")});
  });

  it("lists only text channels", async () => {
    const {workspaceId, context} = await setup("123");
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json([
        {id: "1", type: 0, name: "general"},
        {id: "2", type: 2, name: "voice"},
      ])
    );
    await expect(
      call(workspacesRouter.discord.listTextChannels, {workspaceSlug: workspaceId}, context)
    ).resolves.toEqual([{id: "1", type: 0, name: "general"}]);
  });
});
