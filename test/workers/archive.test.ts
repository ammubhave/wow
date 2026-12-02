import {call} from "@orpc/server";
import {eq} from "drizzle-orm";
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

/** What the workspace's rooms were last told, per workspace, and how many tellings finished. */
const rooms = vi.hoisted(() => ({readOnly: new Map<string, boolean>(), told: 0}));

// Telling every room takes a while in a big workspace (hundreds of rooms, 50 at a time): here an
// archive's takes longer than an unarchive's, as when the unarchive comes while the archive is
// still going through its batches.
vi.mock("@/server/archived-rooms", async importOriginal => ({
  ...(await importOriginal<typeof import("@/server/archived-rooms")>()),
  setRoomsReadOnly: async (workspaceId: string, readOnly: boolean) => {
    await new Promise(resolve => setTimeout(resolve, readOnly ? 200 : 10));
    rooms.readOnly.set(workspaceId, readOnly);
    rooms.told++;
  },
}));

describe("archiving", () => {
  it("leaves the rooms writable when unarchived right after archiving", async () => {
    const userId = id();
    await db.insert(schema.user).values({id: userId, name: "Ada", email: `${userId}@wow.test`});
    const workspaceId = id();
    await db
      .insert(schema.organization)
      .values({id: workspaceId, name: "Waffles", slug: workspaceId, createdAt: new Date()});
    await db
      .insert(schema.member)
      .values({
        id: id(),
        organizationId: workspaceId,
        userId,
        role: "owner",
        createdAt: new Date(),
      });
    // Its full path: an archived workspace refuses everything but a few procedures, by path.
    const options = {
      context: {headers: new Headers({"x-test-user": userId})},
      path: ["workspaces", "setArchived"],
    };
    const setArchived = (archived: boolean) =>
      call(workspacesRouter.setArchived, {workspaceSlug: workspaceId, archived}, options);

    const toldBefore = rooms.told;
    // Each responds before its rooms are told, so the second starts while the first's are.
    await setArchived(true);
    await setArchived(false);
    await vi.waitFor(() => expect(rooms.told - toldBefore).toBeGreaterThanOrEqual(2), {
      timeout: 2000,
    });
    // Anything still on its way would land by now.
    await new Promise(resolve => setTimeout(resolve, 300));

    const workspace = await db
      .select({archivedAt: schema.organization.archivedAt})
      .from(schema.organization)
      .where(eq(schema.organization.id, workspaceId))
      .get();
    expect(workspace?.archivedAt).toBeNull();
    expect(rooms.readOnly.get(workspaceId)).toBe(false);
  });
});
