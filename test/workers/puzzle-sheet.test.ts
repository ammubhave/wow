import {call} from "@orpc/server";
import {eq} from "drizzle-orm";
import {beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {encodeSheetFailure} from "@/lib/sheet-failure-reason";
import {saveSheetOutcome} from "@/server/puzzle-worksheet";
import {puzzlesRouter} from "@/server/router/puzzles";

import {migrate} from "./db";

beforeAll(migrate);

const id = () => crypto.randomUUID();

// Who's calling, from a test-only header (as in puzzles.test.ts).
vi.mock("@/server/request-session", () => ({
  getHeadersSession: async (headers: Headers) => {
    const userId = headers.get("x-test-user");
    if (!userId) return null;
    const user = await db.select().from(schema.user).where(eq(schema.user.id, userId)).get();
    return user ? {user, session: {id: userId, userId, token: userId}} : null;
  },
}));

// No real workflow (it would talk to Google): these tests drive its outcomes by hand.
vi.mock("@/server/puzzle-worksheet", async importOriginal => ({
  ...(await importOriginal<typeof import("@/server/puzzle-worksheet")>()),
  startPuzzleSheet: vi.fn(async () => {}),
}));

async function setup(job: schema.GoogleFileJob | null) {
  const userId = id();
  await db.insert(schema.user).values({id: userId, name: "Ada", email: `${userId}@wow.test`});
  const workspaceId = id();
  await db
    .insert(schema.organization)
    .values({id: workspaceId, name: "Waffles", slug: workspaceId, createdAt: new Date()});
  await db
    .insert(schema.member)
    .values({id: id(), organizationId: workspaceId, userId, role: "owner", createdAt: new Date()});
  const roundId = id();
  await db.insert(schema.round).values({id: roundId, workspaceId, name: "Round"});
  const puzzleId = id();
  await db
    .insert(schema.puzzle)
    .values({id: puzzleId, roundId, name: "Lighthouse", googleFileJob: job});
  const context = {context: {headers: new Headers({"x-test-user": userId})}};
  return {workspaceId, puzzleId, context};
}

const get = (puzzleId: string) =>
  db.select().from(schema.puzzle).where(eq(schema.puzzle.id, puzzleId)).get();

describe("a puzzle's Google Sheet failing", () => {
  it("marks the built-in sheet as taking over", async () => {
    const {puzzleId} = await setup({status: "creating"});
    const failed = encodeSheetFailure({code: "disconnected"});
    await saveSheetOutcome(puzzleId, {failed});
    expect((await get(puzzleId))?.googleFileJob).toEqual({
      status: "failed",
      detail: failed,
      builtInFallback: true,
    });
  });

  it("keeps the mark when trying again, even on a job that failed before it existed", async () => {
    const {workspaceId, puzzleId, context} = await setup({status: "failed", detail: "boom"});
    await call(puzzlesRouter.retrySheet, {workspaceSlug: workspaceId, id: puzzleId}, context);
    expect((await get(puzzleId))?.googleFileJob).toEqual({
      status: "creating",
      builtInFallback: true,
    });
  });

  it("keeps both sheets when a retry makes the Google one", async () => {
    const {puzzleId} = await setup({status: "creating", builtInFallback: true});
    await saveSheetOutcome(puzzleId, {fileId: "google-file"});
    expect(await get(puzzleId)).toMatchObject({
      googleSpreadsheetId: "google-file",
      googleFileJob: {status: "made", builtInFallback: true},
    });
  });

  it("clears the job when the Google Sheet is made first time", async () => {
    const {puzzleId} = await setup({status: "creating"});
    await saveSheetOutcome(puzzleId, {fileId: "google-file"});
    expect(await get(puzzleId)).toMatchObject({
      googleSpreadsheetId: "google-file",
      googleFileJob: null,
    });
  });
});
