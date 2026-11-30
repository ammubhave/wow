import {call} from "@orpc/server";
import {and, eq} from "drizzle-orm";
import {beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {workspacesRouter} from "@/server/router/workspaces";

import {migrate} from "./db";

beforeAll(migrate);

const id = () => crypto.randomUUID();

// Who's calling, from a test-only header: better-auth's own session check would load TanStack
// Start (for its cookies), which these tests don't run.
vi.mock("@/server/request-session", () => ({
  getHeadersSession: async (headers: Headers) => {
    const userId = headers.get("x-test-user");
    if (!userId) return null;
    const user = await db.select().from(schema.user).where(eq(schema.user.id, userId)).get();
    return user ? {user, session: {id: userId, userId, token: userId}} : null;
  },
}));

/** Someone, and the headers that sign them in. */
async function person(name: string) {
  const userId = id();
  await db.insert(schema.user).values({id: userId, name, email: `${userId}@wow.test`});
  return {userId, headers: new Headers({"x-test-user": userId})};
}

/** A workspace with these people in it, each an owner or a member. */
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
  return workspaceId;
}

const owners = async (workspaceId: string) =>
  db
    .select({userId: schema.member.userId})
    .from(schema.member)
    .where(and(eq(schema.member.organizationId, workspaceId), eq(schema.member.role, "owner")));

const remove = (by: {headers: Headers}, workspaceSlug: string, userId: string) =>
  call(workspacesRouter.members.remove, {workspaceSlug, userId}, {context: {headers: by.headers}});

describe("removing a member", () => {
  it("removes a member", async () => {
    const ada = await person("Ada");
    const bob = await person("Bob");
    const slug = await workspace({[ada.userId]: "owner", [bob.userId]: "member"});
    await remove(ada, slug, bob.userId);
    expect(await owners(slug)).toEqual([{userId: ada.userId}]);
    const left = await db
      .select()
      .from(schema.member)
      .where(eq(schema.member.organizationId, slug));
    expect(left).toHaveLength(1);
  });

  it("says who isn't a member isn't found", async () => {
    const ada = await person("Ada");
    const bob = await person("Bob");
    const slug = await workspace({[ada.userId]: "owner"});
    await expect(remove(ada, slug, bob.userId)).rejects.toMatchObject({code: "NOT_FOUND"});
  });

  it("can't leave the workspace with no owner when two owners remove each other at once", async () => {
    const ada = await person("Ada");
    const bob = await person("Bob");
    const slug = await workspace({[ada.userId]: "owner", [bob.userId]: "owner"});
    const results = await Promise.allSettled([
      remove(ada, slug, bob.userId),
      remove(bob, slug, ada.userId),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(await owners(slug)).toHaveLength(1);
  });
});
