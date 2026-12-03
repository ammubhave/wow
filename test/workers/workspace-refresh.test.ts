import {runDurableObjectAlarm} from "cloudflare:test";
import {env} from "cloudflare:workers";
import {eq} from "drizzle-orm";
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {
  invalidateWorkspace,
  WORKSPACE_PATCHES_PARAM,
  WORKSPACE_USER_HEADER,
  type WorkspaceFullMessage,
} from "@/server/do/workspace";

import {migrate} from "./db";
import {openSocket} from "./socket";

beforeAll(migrate);
afterEach(() => vi.restoreAllMocks());

/** A room for a real workspace, and a way to open sockets to it. */
async function workspaceRoom() {
  const workspaceId = crypto.randomUUID();
  await db
    .insert(schema.organization)
    .values({
      id: workspaceId,
      name: "Waffles",
      slug: `waffles-${workspaceId}`,
      createdAt: new Date(),
    });
  const stub = env.WORKSPACE_ROOMS.getByName(workspaceId);
  await stub.initialize(workspaceId);
  const connect = () =>
    openSocket(stub, `https://wow.test/?${WORKSPACE_PATCHES_PARAM}`, {
      [WORKSPACE_USER_HEADER]: JSON.stringify({id: "ada", name: "Ada", email: null, image: null}),
    });
  const rename = (name: string) =>
    db.update(schema.organization).set({name}).where(eq(schema.organization.id, workspaceId));
  return {workspaceId, stub, connect, rename};
}

/** Makes the room's next read of the board from D1 fail. */
// (Its rounds and puzzles are read in one batch: see getWorkspaceRounds.)
const failNextLoad = () =>
  vi.spyOn(db, "batch").mockRejectedValueOnce(new Error("D1 is having a moment"));

/** What a call failed with. */
const failure = (call: Promise<unknown>) =>
  call.then(
    () => "",
    (error: unknown) => String(error)
  );

describe("workspace room refresh", () => {
  it("reads the board again after a failed reload, rather than handing out the old one", async () => {
    const {workspaceId, stub, connect, rename} = await workspaceRoom();
    const ada = await connect();
    await ada.next<WorkspaceFullMessage>(m => m.type === "workspace");

    await rename("Pancakes");
    failNextLoad();
    expect(await failure(stub.invalidate(workspaceId))).toMatch("D1 is having a moment");

    // A new connection, or a server render, gets the edit.
    const bob = await connect();
    const full = await bob.next<WorkspaceFullMessage>(m => m.type === "workspace");
    expect(full.state.name).toBe("Pancakes");
    expect(JSON.parse(await stub.getState(workspaceId)).name).toBe("Pancakes");
    for (const socket of [ada, bob]) socket.close();
  });

  it("retries a failed reload, so the browsers already connected get the edit", async () => {
    const {workspaceId, stub, connect, rename} = await workspaceRoom();
    const ada = await connect();
    const first = await ada.next<WorkspaceFullMessage>(m => m.type === "workspace");
    expect(first.state.name).toBe("Waffles");

    await rename("Pancakes");
    failNextLoad();
    expect(await failure(stub.invalidate(workspaceId))).toMatch("D1 is having a moment");
    await expect(ada.next(m => m.type === "workspacePatch", 200)).rejects.toThrow();

    expect(await runDurableObjectAlarm(stub)).toBe(true);
    // The whole board, under a new id: the room has nothing left to diff against.
    const full = await ada.next<WorkspaceFullMessage>(m => m.type === "workspace");
    expect(full.state.name).toBe("Pancakes");
    expect(full.id).not.toBe(first.id);
    ada.close();
  });

  it("keeps retrying while the reload keeps failing", async () => {
    const {workspaceId, stub, connect, rename} = await workspaceRoom();
    const ada = await connect();
    await ada.next<WorkspaceFullMessage>(m => m.type === "workspace");

    await rename("Pancakes");
    failNextLoad();
    expect(await failure(stub.invalidate(workspaceId))).toMatch("D1 is having a moment");
    failNextLoad();
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const full = await ada.next<WorkspaceFullMessage>(m => m.type === "workspace");
    expect(full.state.name).toBe("Pancakes");
    // Done: nothing more is scheduled.
    expect(await runDurableObjectAlarm(stub)).toBe(false);
    ada.close();
  });

  it("calls the room again when the call fails", async () => {
    const {workspaceId, connect, rename} = await workspaceRoom();
    const ada = await connect();
    await ada.next<WorkspaceFullMessage>(m => m.type === "workspace");
    await rename("Pancakes");

    // The first call doesn't reach the room.
    let calls = 0;
    const getByName = env.WORKSPACE_ROOMS.getByName.bind(env.WORKSPACE_ROOMS);
    vi.spyOn(env.WORKSPACE_ROOMS, "getByName").mockImplementation(name => {
      calls++;
      if (calls === 1) {
        // A stand-in for the one call the test needs.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        return {
          invalidate: () => Promise.reject(new Error("Couldn't reach the room")),
        } as unknown as ReturnType<typeof getByName>;
      }
      return getByName(name);
    });
    await invalidateWorkspace(workspaceId);
    const patch = await ada.next(m => m.type === "workspacePatch");
    expect(JSON.stringify(patch)).toContain("Pancakes");
    expect(calls).toBe(2);
    ada.close();
  });
});
