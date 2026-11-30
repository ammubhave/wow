import {runInDurableObject} from "cloudflare:test";
import {env} from "cloudflare:workers";
import {eq} from "drizzle-orm";
import {beforeAll, describe, expect, it} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {REMOVED_CLOSE_CODE} from "@/lib/socket-close";
import {NOTIFICATION_USER_HEADER, type NotificationRoom} from "@/server/do/notification";
import {
  WORKSPACE_PATCHES_PARAM,
  WORKSPACE_USER_HEADER,
  type WorkspaceRoom,
} from "@/server/do/workspace";
import type {NotificationMessage} from "@/server/notifications";

import {migrate} from "./db";
import {openSocket} from "./socket";

beforeAll(migrate);

type History = Extract<NotificationMessage, {type: "history"}>;

const solved = {
  type: "solved",
  message: "Lighthouse was solved!",
  puzzleId: "p1",
  puzzleName: "Lighthouse",
  answer: "BEACON",
  isMeta: false,
  by: null,
} as const;

describe("cutting off someone no longer in the workspace", () => {
  it("closes their notification sockets, and everyone else's keep working", async () => {
    const workspaceId = crypto.randomUUID();
    const stub = env.NOTIFICATION_ROOMS.getByName(workspaceId);
    const connect = (userId: string) =>
      openSocket(stub, "https://wow.test/", {[NOTIFICATION_USER_HEADER]: userId});
    const ada = await connect("ada");
    const adaAgain = await connect("ada");
    const bob = await connect("bob");
    await bob.next<History>(m => m.type === "history");

    // Straight away, before Ada's browser has answered the close: a closed socket still in the
    // room mustn't stop the broadcast reaching Bob.
    await runInDurableObject(stub, async (room: NotificationRoom) => {
      await room.disconnectUser("ada");
      await room.broadcast(workspaceId, solved);
    });

    expect((await ada.closed).code).toBe(REMOVED_CLOSE_CODE);
    expect((await adaAgain.closed).code).toBe(REMOVED_CLOSE_CODE);
    expect(await bob.next(m => m.type === "solved")).toMatchObject({puzzleName: "Lighthouse"});
  });

  it("stops the board's updates (password and all) reaching them", async () => {
    const workspaceId = crypto.randomUUID();
    await db
      .insert(schema.organization)
      .values({
        id: workspaceId,
        name: "Waffles",
        slug: `waffles-${workspaceId}`,
        createdAt: new Date(),
        password: "old-password",
      });
    const stub = env.WORKSPACE_ROOMS.getByName(workspaceId);
    await stub.initialize(workspaceId);
    const connect = (id: string) =>
      openSocket(stub, `https://wow.test/?${WORKSPACE_PATCHES_PARAM}`, {
        [WORKSPACE_USER_HEADER]: JSON.stringify({id, name: id, email: null, image: null}),
      });
    const ada = await connect("ada");
    const bob = await connect("bob");
    await ada.next(m => m.type === "workspace");
    await bob.next(m => m.type === "workspace");

    await runInDurableObject(stub, async (room: WorkspaceRoom) => {
      await room.disconnectUser("ada");
      // The board changes right after (as when a removed member's password is changed).
      await db
        .update(schema.organization)
        .set({password: "new-password"})
        .where(eq(schema.organization.id, workspaceId));
      await room.invalidate(workspaceId);
    });

    expect((await ada.closed).code).toBe(REMOVED_CLOSE_CODE);
    const patch = await bob.next<{patch: unknown}>(m => m.type === "workspacePatch");
    expect(JSON.stringify(patch)).toContain("new-password");
    await expect(ada.next(m => m.type === "workspacePatch", 200)).rejects.toThrow();
  });
});
