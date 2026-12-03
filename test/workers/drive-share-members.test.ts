import {call} from "@orpc/server";
import {env} from "cloudflare:workers";
import {eq} from "drizzle-orm";
import {beforeAll, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {shareDriveFolder} from "@/server/drive-share";
import {workspacesRouter} from "@/server/router/workspaces";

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

// No Google, and no real workflows: what the procedure asks of them is what's checked.
vi.mock("@/server/router/services/google", async importOriginal => {
  const original = await importOriginal<typeof import("@/server/router/services/google")>();
  class GoogleService extends original.GoogleService {
    override getAccessToken = async () => "token";
  }
  return {...original, GoogleService};
});
vi.mock("@/server/drive-share", async importOriginal => ({
  ...(await importOriginal<typeof import("@/server/drive-share")>()),
  shareDriveFolder: vi.fn(),
}));

/** The workflows the procedure starts (not run: they'd talk to Google). */
let createBatch: ReturnType<typeof spyOnCreateBatch>;
const spyOnCreateBatch = () =>
  vi
    .spyOn(env.DRIVE_ACCESS_WORKFLOW, "createBatch")
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the result isn't read.
    .mockResolvedValue([] as WorkflowInstance[]);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  createBatch = spyOnCreateBatch();
});

/** A workspace with a Drive folder, its owner Ada and `members` more people. */
async function setup(members: number) {
  const workspaceId = id();
  await db
    .insert(schema.organization)
    .values({
      id: workspaceId,
      name: "Waffles",
      slug: workspaceId,
      createdAt: new Date(),
      googleFolderId: "folder",
    });
  const people: string[] = [];
  for (let i = 0; i <= members; i++) {
    const userId = id();
    // oxlint-disable-next-line no-await-in-loop
    await db.insert(schema.user).values({id: userId, name: `P${i}`, email: `${userId}@wow.test`});
    // oxlint-disable-next-line no-await-in-loop
    await db
      .insert(schema.member)
      .values({
        id: id(),
        organizationId: workspaceId,
        userId,
        role: i === 0 ? "owner" : "member",
        createdAt: new Date(),
      });
    people.push(userId);
  }
  const share = () =>
    call(
      workspacesRouter.shareGoogleDriveFolderWithMembers,
      {workspaceSlug: workspaceId},
      {context: {headers: new Headers({"x-test-user": people[0]!})}}
    );
  return {workspaceId, people, share};
}

describe("sharing the Drive folder with every member", () => {
  it("starts a background share for each member and says how many", async () => {
    vi.mocked(shareDriveFolder).mockResolvedValue({ok: true});
    const {workspaceId, people, share} = await setup(3);
    await expect(share()).resolves.toEqual({started: 4, blocked: null});
    // Only one share inline (the check for a blocked folder); the rest are workflows.
    expect(shareDriveFolder).toHaveBeenCalledTimes(1);
    const started = createBatch.mock.calls.flatMap(([batch]) => batch.map(b => b.params!));
    expect(started.map(p => p.userId).toSorted()).toEqual(people.toSorted());
    expect(started.every(p => p.workspaceId === workspaceId)).toBe(true);
  });

  it("still starts them when the first share fails in passing (the workflow retries)", async () => {
    vi.mocked(shareDriveFolder).mockResolvedValue({
      ok: false,
      retryable: true,
      detail: "rate limited",
      reason: {code: "refused", status: 429, message: "rate limited"},
    });
    const {share} = await setup(1);
    await expect(share()).resolves.toEqual({started: 2, blocked: null});
    expect(createBatch).toHaveBeenCalledTimes(1);
  });

  it("reports a blocked folder straight away, without starting anything", async () => {
    const blocked = {
      ok: false,
      blocked: true,
      blockingFileId: "file1234567",
      detail: "A file blocks it",
      reason: {code: "blockedByFile"},
    } as Awaited<ReturnType<typeof shareDriveFolder>>;
    vi.mocked(shareDriveFolder).mockResolvedValue(blocked);
    const {share} = await setup(2);
    await expect(share()).resolves.toEqual({started: 0, blocked});
    expect(createBatch).not.toHaveBeenCalled();
  });
});
