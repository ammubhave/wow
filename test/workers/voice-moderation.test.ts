import {call} from "@orpc/server";
import {eq} from "drizzle-orm";
import {beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {voiceModerationRouter} from "@/server/router/voice-moderation";

import {migrate} from "./db";

beforeAll(migrate);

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

async function person(name: string) {
  const userId = id();
  await db.insert(schema.user).values({id: userId, name, email: `${userId}@wow.test`});
  return {userId, headers: new Headers({"x-test-user": userId})};
}

/** A workspace (its slug is its id) with these people in it, and a puzzle. */
async function workspace(people: Record<string, "owner" | "member">) {
  const workspaceId = id();
  await db
    .insert(schema.organization)
    .values({id: workspaceId, name: "Waffles", slug: workspaceId, createdAt: new Date()});
  for (const [userId, role] of Object.entries(people)) {
    // oxlint-disable-next-line no-await-in-loop
    await db
      .insert(schema.member)
      .values({id: id(), organizationId: workspaceId, userId, role, createdAt: new Date()});
  }
  const roundId = id();
  await db.insert(schema.round).values({id: roundId, workspaceId, name: "Round"});
  const puzzleId = id();
  await db.insert(schema.puzzle).values({id: puzzleId, roundId, name: "Puzzle"});
  return {slug: workspaceId, puzzleId};
}

const as = (by: {headers: Headers}) => ({context: {headers: by.headers}});

describe("moderating calls", () => {
  it("is for owners only", async () => {
    const ada = await person("Ada");
    const bob = await person("Bob");
    const {slug, puzzleId} = await workspace({[ada.userId]: "owner", [bob.userId]: "member"});
    const target = {workspaceSlug: slug, userId: ada.userId};
    await expect(
      call(voiceModerationRouter.setMuted, {...target, muted: true}, as(bob))
    ).rejects.toMatchObject({code: "FORBIDDEN"});
    await expect(
      call(voiceModerationRouter.move, {...target, room: puzzleId}, as(bob))
    ).rejects.toMatchObject({code: "FORBIDDEN"});
    await expect(call(voiceModerationRouter.disconnect, target, as(bob))).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("refuses outsiders, yourself, and rooms of other workspaces", async () => {
    const ada = await person("Ada");
    const bob = await person("Bob");
    const cy = await person("Cy");
    const {slug} = await workspace({[ada.userId]: "owner", [bob.userId]: "member"});
    const {puzzleId: elsewhere} = await workspace({[cy.userId]: "owner"});
    await expect(
      call(
        voiceModerationRouter.setMuted,
        {workspaceSlug: slug, userId: ada.userId, muted: true},
        as(ada)
      )
    ).rejects.toMatchObject({code: "BAD_REQUEST"});
    await expect(
      call(
        voiceModerationRouter.setMuted,
        {workspaceSlug: slug, userId: cy.userId, muted: true},
        as(ada)
      )
    ).rejects.toMatchObject({code: "NOT_FOUND"});
    await expect(
      call(
        voiceModerationRouter.move,
        {workspaceSlug: slug, userId: bob.userId, room: elsewhere},
        as(ada)
      )
    ).rejects.toMatchObject({code: "NOT_FOUND"});
  });

  it("lets an owner mute, move and disconnect a member, and another owner", async () => {
    const ada = await person("Ada");
    const bob = await person("Bob");
    const dee = await person("Dee");
    const {slug, puzzleId} = await workspace({
      [ada.userId]: "owner",
      [bob.userId]: "member",
      [dee.userId]: "owner",
    });
    for (const target of [bob, dee]) {
      const input = {workspaceSlug: slug, userId: target.userId};
      // oxlint-disable-next-line no-await-in-loop
      await call(voiceModerationRouter.setMuted, {...input, muted: true}, as(ada));
      // Not in a call: nothing to move or disconnect, but allowed.
      // oxlint-disable-next-line no-await-in-loop
      expect(await call(voiceModerationRouter.move, {...input, room: puzzleId}, as(ada))).toEqual({
        moved: false,
      });
      // oxlint-disable-next-line no-await-in-loop
      expect(await call(voiceModerationRouter.disconnect, input, as(ada))).toEqual({
        disconnected: false,
      });
    }
    // The lobby is a room too.
    expect(
      await call(
        voiceModerationRouter.move,
        {workspaceSlug: slug, userId: bob.userId, room: "lobby"},
        as(ada)
      )
    ).toEqual({moved: false});
  });
});
