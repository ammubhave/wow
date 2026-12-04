import {call} from "@orpc/server";
import {eq} from "drizzle-orm";
import {beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {auth} from "@/lib/auth";
import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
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
