import {eq} from "drizzle-orm";
import {beforeAll, describe, expect, it} from "vite-plus/test";

import {auth, reassignHistory, workspacesOnlyOwnedBy} from "@/lib/auth";
import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {DELETED_USER_ID} from "@/lib/deleted-user";

import {migrate} from "./db";

beforeAll(migrate);

const id = () => crypto.randomUUID();

async function user(name: string) {
  const userId = id();
  await db.insert(schema.user).values({id: userId, name, email: `${userId}@wow.test`});
  return userId;
}

/** A workspace with these people in it, each an owner or a member. */
async function workspace(name: string, people: Record<string, "owner" | "member">) {
  const workspaceId = id();
  await db
    .insert(schema.organization)
    .values({id: workspaceId, name, slug: workspaceId, createdAt: new Date()});
  for (const [userId, role] of Object.entries(people)) {
    // oxlint-disable-next-line no-await-in-loop
    await db
      .insert(schema.member)
      .values({id: id(), organizationId: workspaceId, userId, role, createdAt: new Date()});
  }
  return workspaceId;
}

describe("deleting an account", () => {
  it("is refused while it's the only owner of a workspace others are in", async () => {
    const ada = await user("Ada");
    const bob = await user("Bob");
    await workspace("Stranded", {[ada]: "owner", [bob]: "member"});
    await workspace("Shared", {[ada]: "owner", [bob]: "owner"});
    await workspace("Alone", {[ada]: "owner"});
    await workspace("Bob's", {[bob]: "owner", [ada]: "member"});

    expect((await workspacesOnlyOwnedBy(ada)).map(w => w.name)).toEqual(["Stranded"]);
    expect((await workspacesOnlyOwnedBy(bob)).map(w => w.name)).toEqual(["Bob's"]);
    const beforeDelete = auth.options.user.deleteUser.beforeDelete;
    await expect(
      beforeDelete({id: ada, name: "Ada", email: `${ada}@wow.test`} as never)
    ).rejects.toThrow(/only owner of Stranded/);
  });

  it("keeps their guesses, “I helped” and time on puzzles, as the deleted user's", async () => {
    await db
      .insert(schema.user)
      .values({id: DELETED_USER_ID, name: "Deleted user", email: "deleted@wow.test"})
      .onConflictDoNothing();
    const ada = await user("Ada");
    const zed = await user("Zed");
    const workspaceId = await workspace("Team", {[ada]: "member", [zed]: "member"});
    const roundId = id();
    await db.insert(schema.round).values({id: roundId, workspaceId, name: "Round"});
    const puzzleId = id();
    await db.insert(schema.puzzle).values({id: puzzleId, roundId, name: "Lighthouse"});
    await db
      .insert(schema.puzzleGuess)
      .values({workspaceId, puzzleId, answer: "BEACON", createdBy: ada, updatedBy: ada});
    for (const userId of [ada, zed]) {
      // oxlint-disable-next-line no-await-in-loop
      await db.insert(schema.puzzleContributor).values({puzzleId, userId});
      // oxlint-disable-next-line no-await-in-loop
      await db
        .insert(schema.puzzleTime)
        .values({userId, puzzleId, workspaceId, hour: 1, localHour: 9, seconds: 60});
    }

    // Zed was deleted before; Ada now. Their rows for the same puzzle and hour come together.
    await reassignHistory(zed, DELETED_USER_ID);
    await db.delete(schema.user).where(eq(schema.user.id, zed));
    await reassignHistory(ada, DELETED_USER_ID);
    await db.delete(schema.user).where(eq(schema.user.id, ada));

    const guesses = await db
      .select()
      .from(schema.puzzleGuess)
      .where(eq(schema.puzzleGuess.puzzleId, puzzleId));
    expect(guesses).toMatchObject([{createdBy: DELETED_USER_ID, updatedBy: DELETED_USER_ID}]);
    expect(
      await db
        .select({userId: schema.puzzleContributor.userId})
        .from(schema.puzzleContributor)
        .where(eq(schema.puzzleContributor.puzzleId, puzzleId))
    ).toEqual([{userId: DELETED_USER_ID}]);
    expect(
      await db
        .select({userId: schema.puzzleTime.userId, seconds: schema.puzzleTime.seconds})
        .from(schema.puzzleTime)
        .where(eq(schema.puzzleTime.puzzleId, puzzleId))
    ).toEqual([{userId: DELETED_USER_ID, seconds: 120}]);
  });
});
