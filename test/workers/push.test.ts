import {eq} from "drizzle-orm";
import {beforeAll, describe, expect, it} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {workspaceSubscriptions} from "@/server/push";

import {migrate} from "./db";

beforeAll(migrate);

const id = () => crypto.randomUUID();
const HOUR_MS = 60 * 60 * 1000;

async function user(name: string) {
  const userId = id();
  await db.insert(schema.user).values({id: userId, name, email: `${userId}@wow.test`});
  return userId;
}

async function workspace(memberIds: string[]) {
  const workspaceId = id();
  await db
    .insert(schema.organization)
    .values({id: workspaceId, name: "Team", slug: workspaceId, createdAt: new Date()});
  for (const userId of memberIds) {
    // oxlint-disable-next-line no-await-in-loop
    await db
      .insert(schema.member)
      .values({
        id: id(),
        organizationId: workspaceId,
        userId,
        role: "member",
        createdAt: new Date(),
      });
  }
  return workspaceId;
}

async function signIn(userId: string, expiresInMs = 24 * HOUR_MS) {
  const sessionId = id();
  await db
    .insert(schema.session)
    .values({
      id: sessionId,
      userId,
      token: id(),
      expiresAt: new Date(Date.now() + expiresInMs),
      updatedAt: new Date(),
    });
  return sessionId;
}

/** A device subscribed to push, in this sign-in (null: from before sign-ins were kept). */
async function subscribe(userId: string, sessionId: string | null) {
  const endpoint = `https://fcm.googleapis.com/fcm/send/${id()}`;
  await db
    .insert(schema.pushSubscription)
    .values({userId, sessionId, endpoint, p256dh: "key", auth: "auth", kinds: ["mention"]});
  return endpoint;
}

const remaining = async (endpoints: string[]) =>
  (await db.select({endpoint: schema.pushSubscription.endpoint}).from(schema.pushSubscription))
    .map(row => row.endpoint)
    .filter(endpoint => endpoints.includes(endpoint));

describe("push subscriptions", () => {
  it("are used only while the sign-in they were turned on in lasts", async () => {
    const ada = await user("Ada");
    const workspaceId = await workspace([ada]);
    const live = await subscribe(ada, await signIn(ada));
    const legacy = await subscribe(ada, null);
    const expired = await subscribe(ada, await signIn(ada, -HOUR_MS));

    const targets = await workspaceSubscriptions(workspaceId, null);
    expect(targets.map(target => target.endpoint).toSorted()).toEqual([live, legacy].toSorted());
    // The expired sign-in's is forgotten.
    expect((await remaining([live, legacy, expired])).toSorted()).toEqual(
      [live, legacy].toSorted()
    );
  });

  it("go when their sign-in is revoked", async () => {
    const bob = await user("Bob");
    const workspaceId = await workspace([bob]);
    const thisDevice = await signIn(bob);
    const otherDevice = await signIn(bob);
    const kept = await subscribe(bob, thisDevice);
    const revoked = await subscribe(bob, otherDevice);

    // "Sign out other devices" deletes the other sign-ins' rows.
    await db.delete(schema.session).where(eq(schema.session.id, otherDevice));

    expect(await remaining([kept, revoked])).toEqual([kept]);
    const targets = await workspaceSubscriptions(workspaceId, [bob]);
    expect(targets.map(target => target.endpoint)).toEqual([kept]);
  });
});
