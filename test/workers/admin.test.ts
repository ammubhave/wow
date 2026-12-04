import {call} from "@orpc/server";
import {eq} from "drizzle-orm";
import {beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {auth} from "@/lib/auth";
import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import type {RouterInputs} from "@/server/router";
import {adminRouter} from "@/server/router/admin";
import {exchangeRouter} from "@/server/router/exchange";

import {migrate} from "./db";

beforeAll(migrate);

// Who's calling, from a test-only header (as in members.test.ts).
vi.mock("@/server/request-session", () => ({
  getHeadersSession: async (headers: Headers) => {
    const userId = headers.get("x-test-user");
    if (!userId) return null;
    const user = await db.select().from(schema.user).where(eq(schema.user.id, userId)).get();
    return user ? {user, session: {id: userId, userId, token: userId}} : null;
  },
}));

async function person(userId: string, fields: Partial<typeof schema.user.$inferInsert> = {}) {
  await db
    .insert(schema.user)
    .values({id: userId, name: userId, email: `${userId}@wow.test`, ...fields})
    .onConflictDoNothing();
  return new Headers({"x-test-user": userId});
}

const isAdmin = (headers: Headers) => call(exchangeRouter.isAdmin, undefined, {context: {headers}});

describe("WOW admins (Better Auth's admin plugin)", () => {
  it("are the accounts in ADMIN_USER_IDS", async () => {
    expect(await isAdmin(await person("test-admin"))).toBe(true);
    expect(await isAdmin(await person(crypto.randomUUID()))).toBe(false);
    expect(await isAdmin(new Headers())).toBe(false);
  });

  it("aren't whoever has an admin's email address", async () => {
    // The exchange used to go by (verified) email address; ADMIN_USER_IDS is all that counts now.
    const id = crypto.randomUUID();
    expect(
      await isAdmin(await person(id, {email: "operator@example.com", emailVerified: true}))
    ).toBe(false);
  });

  it("include someone an admin gave the admin role", async () => {
    expect(await isAdmin(await person(crypto.randomUUID(), {role: "admin"}))).toBe(true);
  });

  it("keep everyone else out of the exchange's admin actions", async () => {
    const headers = await person(crypto.randomUUID());
    await expect(
      call(exchangeRouter.hunts.create, {name: "Nope"}, {context: {headers}})
    ).rejects.toMatchObject({code: "FORBIDDEN"});
  });

  it("can log in as someone, and nobody else can", async () => {
    const target = crypto.randomUUID();
    await person(target);
    const ctx = await auth.$context;
    expect(ctx.options.plugins?.some(plugin => plugin.id === "admin")).toBe(true);
    const refusal = await auth.api
      .impersonateUser({body: {userId: target}, headers: new Headers()})
      .catch((error: {statusCode?: number}) => error.statusCode);
    expect(refusal).toBe(401);
  });
});

describe("the admin users table", () => {
  const users = (headers: Headers, input: RouterInputs["admin"]["users"] = {}) =>
    call(adminRouter.users, input, {context: {headers}});

  it("is only for admins", async () => {
    const headers = await person(crypto.randomUUID());
    await expect(users(headers)).rejects.toMatchObject({code: "FORBIDDEN"});
    await expect(
      call(adminRouter.workspaces, undefined, {context: {headers}})
    ).rejects.toMatchObject({code: "FORBIDDEN"});
    await expect(users(new Headers())).rejects.toMatchObject({code: "UNAUTHORIZED"});
  });

  it("finds people by name or email, filters by workspace, and pages", async () => {
    const admin = await person("test-admin");
    const tag = crypto.randomUUID().slice(0, 8);
    const ids = await Promise.all(
      ["Ada", "Bea", "Cy"].map(async name => {
        const id = crypto.randomUUID();
        await person(id, {name: `${name} ${tag}`, email: `${name.toLowerCase()}-${tag}@wow.test`});
        return id;
      })
    );
    const orgId = crypto.randomUUID();
    await db
      .insert(schema.organization)
      .values({
        id: orgId,
        name: `team-${tag}`,
        slug: `team-${tag}`,
        teamName: `Team ${tag}`,
        createdAt: new Date(),
      });
    await db
      .insert(schema.member)
      .values(
        ids
          .slice(0, 2)
          .map(userId => ({
            id: crypto.randomUUID(),
            organizationId: orgId,
            userId,
            role: "member",
            createdAt: new Date(),
          }))
      );

    const byName = await users(admin, {search: tag, sortBy: "name", sortDirection: "ascending"});
    expect(byName.total).toBe(3);
    expect(byName.users.map(user => user.name)).toEqual([`Ada ${tag}`, `Bea ${tag}`, `Cy ${tag}`]);
    expect(byName.users[0]?.workspaces).toMatchObject([{id: orgId, teamName: `Team ${tag}`}]);
    expect(byName.users[2]?.workspaces).toEqual([]);

    // Last active: their newest session, not counting an admin's logged in as them.
    const now = Date.now();
    await db.insert(schema.session).values([
      {
        id: crypto.randomUUID(),
        token: crypto.randomUUID(),
        userId: ids[0]!,
        expiresAt: new Date(now + 1e7),
        createdAt: new Date(now - 5000),
        updatedAt: new Date(now - 5000),
      },
      {
        id: crypto.randomUUID(),
        token: crypto.randomUUID(),
        userId: ids[0]!,
        expiresAt: new Date(now + 1e7),
        createdAt: new Date(now),
        updatedAt: new Date(now),
        impersonatedBy: "test-admin",
      },
    ]);
    const active = await users(admin, {
      search: tag,
      sortBy: "lastActiveAt",
      sortDirection: "descending",
    });
    expect(active.users[0]).toMatchObject({id: ids[0], workspaceCount: 1});
    expect(active.users[0]?.lastActiveAt?.getTime()).toBe(now - 5000);
    expect(active.users.find(user => user.id === ids[2])).toMatchObject({
      lastActiveAt: null,
      workspaceCount: 0,
    });

    const byEmail = await users(admin, {search: `CY-${tag}`});
    expect(byEmail.users.map(user => user.id)).toEqual([ids[2]]);

    const inTeam = await users(admin, {
      workspaceId: orgId,
      sortBy: "name",
      sortDirection: "descending",
    });
    expect(inTeam.users.map(user => user.name)).toEqual([`Bea ${tag}`, `Ada ${tag}`]);

    const page2 = await users(admin, {
      search: tag,
      sortBy: "name",
      sortDirection: "ascending",
      page: 1,
      pageSize: 5,
    });
    expect(page2).toMatchObject({total: 3, users: []});

    // "%" and "_" are just characters to search for.
    expect((await users(admin, {search: `%${tag}`})).total).toBe(0);

    const team = (await call(adminRouter.workspaces, undefined, {context: {headers: admin}})).find(
      workspace => workspace.id === orgId
    );
    expect(team).toMatchObject({members: 2, archived: false});
  });

  it("marks admins, whom nobody can log in as", async () => {
    const admin = await person("test-admin");
    const result = await users(admin, {search: "test-admin@wow.test"});
    expect(result.users).toMatchObject([{id: "test-admin", isAdmin: true}]);
  });
});
