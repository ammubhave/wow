import {env} from "cloudflare:workers";
import {inArray} from "drizzle-orm";
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {MAX_CLEANUP_RESTARTS, retryPendingPuzzleCleanups} from "@/server/puzzle-cleanup";

import {migrate} from "./db";

beforeAll(migrate);
afterEach(() => vi.restoreAllMocks());

const HOUR = 60 * 60 * 1000;

/** A pending cleanup of a puzzle deleted `hoursAgo` hours before `now`, restarted `restarts` times. */
async function pending(now: number, hoursAgo: number, restarts: number) {
  const id = crypto.randomUUID();
  await db
    .insert(schema.deletedPuzzle)
    .values({
      id,
      workspaceId: "w",
      deletedAt: new Date(now - hoursAgo * HOUR),
      cleanupRestarts: restarts,
    });
  return id;
}

const restarts = async (ids: string[]) =>
  Object.fromEntries(
    (
      await db
        .select({id: schema.deletedPuzzle.id, n: schema.deletedPuzzle.cleanupRestarts})
        .from(schema.deletedPuzzle)
        .where(inArray(schema.deletedPuzzle.id, ids))
    ).map(row => [row.id, row.n])
  );

describe("restarting pending puzzle cleanups", () => {
  it("restarts less and less often, then gives up and says so once", async () => {
    // Far in the future, so other tests' rows (deleted "now") aren't due.
    const now = Date.now() + 1000 * 24 * HOUR;
    const create = vi
      .spyOn(env.PUZZLE_CLEANUP_WORKFLOW, "createBatch")
      .mockResolvedValue([] as WorkflowInstance[]);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});

    const fresh = await pending(now, 0.5, 0); // not due: under an hour
    const first = await pending(now, 1.5, 0); // due: over an hour
    const waiting = await pending(now, 3, 2); // not due: its third restart waits 4 hours
    const third = await pending(now, 5, 2); // due
    const last = await pending(now, 2 ** MAX_CLEANUP_RESTARTS + 1, MAX_CLEANUP_RESTARTS);
    const done = await pending(now, 2 ** MAX_CLEANUP_RESTARTS + 1, MAX_CLEANUP_RESTARTS + 1);

    await retryPendingPuzzleCleanups(now);
    const started = create.mock.calls.flatMap(([batch]) => batch.map(b => b.params?.puzzleId));
    expect(started).toHaveLength(2);
    expect(new Set(started)).toEqual(new Set([first, third]));
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).toContain(last);
    expect(await restarts([fresh, first, waiting, third, last, done])).toEqual({
      [fresh]: 0,
      [first]: 1,
      [waiting]: 2,
      [third]: 3,
      [last]: MAX_CLEANUP_RESTARTS + 1,
      [done]: MAX_CLEANUP_RESTARTS + 1,
    });

    // Given up: not restarted, nor reported, again.
    create.mockClear();
    error.mockClear();
    await retryPendingPuzzleCleanups(now + 10_000 * HOUR);
    const again = create.mock.calls.flatMap(([batch]) => batch.map(b => b.params?.puzzleId));
    expect(again).not.toContain(last);
    expect(error.mock.calls.flat().join(" ")).not.toContain(last);
  });
});
