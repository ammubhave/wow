import {WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep} from "cloudflare:workers";
import {env} from "cloudflare:workers";
import {and, eq, inArray, isNull, lte, sql} from "drizzle-orm";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {isRetryableGoogleError, readError} from "@/server/drive-share";
import {GoogleService} from "@/server/router/services/google";

/**
 * Removing a deleted puzzle's stored data: its chat, whiteboard and built-in sheet (each a Durable
 * Object, with its images in R2) and its Google file. The puzzle's own rows go with it in D1 (they
 * cascade); this is everything that lives elsewhere.
 *
 * Every path that deletes puzzles records them in `deleted_puzzle` in the same batch as the delete
 * (`recordDeletedPuzzle`, `recordDeletedRoundPuzzles`), then starts one workflow per puzzle. Each
 * step is retried on its own and is safe to repeat, and the hourly cron restarts any cleanup that
 * hasn't finished (`retryPendingPuzzleCleanups`), so a failed start or a bad hour doesn't leave
 * data behind.
 */
export type PuzzleCleanupParams = {puzzleId: string};

const ROOM_OPTIONS = {locationHint: "enam"} as const;

export class PuzzleCleanupWorkflow extends WorkflowEntrypoint<Env, PuzzleCleanupParams> {
  async run(event: WorkflowEvent<PuzzleCleanupParams>, step: WorkflowStep) {
    const {puzzleId} = event.payload;
    const record = await step.do("look up the deleted puzzle", async () => {
      const row = await db
        .select({
          workspaceId: schema.deletedPuzzle.workspaceId,
          googleFileId: schema.deletedPuzzle.googleFileId,
          cleanedAt: schema.deletedPuzzle.cleanedAt,
        })
        .from(schema.deletedPuzzle)
        .where(eq(schema.deletedPuzzle.id, puzzleId))
        .get();
      // Plain values only: step results are stored between steps.
      return row
        ? {workspaceId: row.workspaceId, googleFileId: row.googleFileId, done: !!row.cleanedAt}
        : null;
    });
    // Not recorded (never deleted through the app) or already cleaned up by an earlier run.
    if (!record || record.done) return;

    // Each room closes its connections, deletes its images from R2, then its own storage.
    await step.do("clear the chat", () =>
      env.CHAT_ROOMS.getByName(puzzleId, ROOM_OPTIONS).clear(puzzleId)
    );
    await step.do("clear the whiteboard", () =>
      env.WHITEBOARD_ROOMS.getByName(puzzleId, ROOM_OPTIONS).clear(puzzleId)
    );
    await step.do("clear the sheet", () =>
      env.SHEET_ROOMS.getByName(puzzleId, ROOM_OPTIONS).clear(puzzleId)
    );
    const {googleFileId} = record;
    if (googleFileId) {
      await step.do(
        "bin the Google file",
        {retries: {limit: 5, delay: "1 minute", backoff: "exponential"}, timeout: "1 minute"},
        () => trashGoogleFile(record.workspaceId, googleFileId)
      );
    }
    await step.do("mark it cleaned up", async () => {
      await db
        .update(schema.deletedPuzzle)
        .set({cleanedAt: new Date()})
        .where(eq(schema.deletedPuzzle.id, puzzleId));
    });
  }
}

/**
 * Moves the puzzle's Google file to the bin (not deleted for good: the team can still get it back
 * from Drive for a while). Throws (so the step retries, and past its retries the hourly cron starts
 * the cleanup again) only when Google might succeed later; a file that's gone, or a Drive that's
 * disconnected or no longer allows it, is left as it is.
 */
export async function trashGoogleFile(workspaceId: string, fileId: string) {
  // Throws when Google can't refresh the token just now; null when Drive is disconnected.
  const token = await new GoogleService().getAccessToken(workspaceId);
  if (!token) {
    console.error(`Puzzle cleanup: Drive is disconnected for ${workspaceId}`);
    return;
  }
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    {
      method: "PATCH",
      headers: {Authorization: `Bearer ${token}`, "Content-Type": "application/json"},
      body: JSON.stringify({trashed: true}),
    }
  );
  if (response.ok || response.status === 404) return;
  const error = await readError(response);
  if (isRetryableGoogleError(response.status, error.reason)) {
    throw new Error(`Google Drive answered ${response.status} binning ${fileId}: ${error.message}`);
  }
  console.error(
    `Puzzle cleanup: couldn't bin Google file ${fileId}: ${response.status}: ${error.message}`
  );
}

/** The puzzle's Google Sheet (an empty id counts as none). */
const googleFileIdSql = sql<string | null>`nullif(${schema.puzzle.googleSpreadsheetId}, '')`;

/** Records one puzzle for cleanup. Put it in the same `db.batch` as the puzzle's delete. */
export const recordDeletedPuzzle = (puzzle: {
  id: string;
  workspaceId: string;
  googleSpreadsheetId: string | null;
}) =>
  db
    .insert(schema.deletedPuzzle)
    .values({
      id: puzzle.id,
      workspaceId: puzzle.workspaceId,
      googleFileId: puzzle.googleSpreadsheetId || null,
    });

/**
 * Records every puzzle in a round for cleanup, returning their ids. Put it in the same `db.batch`
 * as the round's delete: read in that batch, so a puzzle added a moment before isn't missed.
 */
export const recordDeletedRoundPuzzles = (round: {id: string; workspaceId: string}) =>
  db
    .insert(schema.deletedPuzzle)
    .select(
      db
        .select({
          id: schema.puzzle.id,
          workspaceId: sql<string>`${round.workspaceId}`.as("workspaceId"),
          googleFileId: googleFileIdSql.as("googleFileId"),
          deletedAt: sql<number>`cast(unixepoch('subsecond') * 1000 as integer)`.as("deletedAt"),
          cleanedAt: sql<null>`null`.as("cleanedAt"),
        })
        .from(schema.puzzle)
        .where(eq(schema.puzzle.roundId, round.id))
    )
    .returning({id: schema.deletedPuzzle.id});

/** Whether `id` belonged to a deleted puzzle (a new puzzle must not take it over). */
export async function isDeletedPuzzleId(id: string) {
  const row = await db
    .select({id: schema.deletedPuzzle.id})
    .from(schema.deletedPuzzle)
    .where(eq(schema.deletedPuzzle.id, id))
    .get();
  return row !== undefined;
}

/** createBatch takes at most 100 instances per call. */
const BATCH_SIZE = 100;

/**
 * Starts a cleanup for each recorded puzzle. Failing to start one is logged, not thrown: the
 * puzzles are already deleted, and the hourly cron starts any cleanup left pending.
 */
export async function startPuzzleCleanup(puzzleIds: string[]) {
  for (let i = 0; i < puzzleIds.length; i += BATCH_SIZE) {
    const batch = puzzleIds.slice(i, i + BATCH_SIZE);
    try {
      // oxlint-disable-next-line no-await-in-loop
      await env.PUZZLE_CLEANUP_WORKFLOW.createBatch(
        batch.map(puzzleId => ({params: {puzzleId} satisfies PuzzleCleanupParams}))
      );
    } catch (error) {
      console.error(`Puzzle cleanup: couldn't start ${batch.length} cleanups`, error);
    }
  }
}

/** A cleanup normally finishes in seconds; one still pending after this is restarted. */
const RETRY_AFTER_MS = 60 * 60 * 1000;
/**
 * How many times a cleanup is restarted, each wait twice the last: an hour after the delete, then
 * two, four... the last about five days after. One still failing then won't be fixed by trying
 * again: when the next restart would have been due, it's logged, once, and left (a count past
 * this marks it given up).
 */
export const MAX_CLEANUP_RESTARTS = 8;

/**
 * Hourly (src/index.ts): restarts cleanups that didn't start or didn't finish, less and less often
 * (see MAX_CLEANUP_RESTARTS), and gives up on those that kept failing.
 */
export async function retryPendingPuzzleCleanups(now = Date.now()) {
  const d = schema.deletedPuzzle;
  // Due once deleted at least RETRY_AFTER_MS × 2^restarts ago.
  const due = sql`${d.deletedAt} < ${now} - ${RETRY_AFTER_MS} * (1 << ${d.cleanupRestarts})`;
  const pending = await db
    .select({id: d.id, restarts: d.cleanupRestarts})
    .from(d)
    .where(and(isNull(d.cleanedAt), lte(d.cleanupRestarts, MAX_CLEANUP_RESTARTS), due))
    .limit(1000);
  const restart = pending.filter(row => row.restarts < MAX_CLEANUP_RESTARTS).map(row => row.id);
  const givenUp = pending.filter(row => row.restarts === MAX_CLEANUP_RESTARTS).map(row => row.id);
  // Counted before starting, so a start that fails still counts (the next one waits longer).
  for (const ids of chunks([...restart, ...givenUp])) {
    // oxlint-disable-next-line no-await-in-loop -- a few batches at most.
    await db
      .update(d)
      .set({cleanupRestarts: sql`${d.cleanupRestarts} + 1`})
      .where(inArray(d.id, ids));
  }
  if (givenUp.length > 0) {
    console.error(
      `Puzzle cleanup: giving up on ${givenUp.length} cleanups after ${MAX_CLEANUP_RESTARTS} restarts: ${givenUp.join(", ")}`
    );
  }
  if (restart.length > 0) {
    console.log(`Puzzle cleanup: restarting ${restart.length} pending cleanups`);
    await startPuzzleCleanup(restart);
  }
}

/** `ids` in chunks small enough for one D1 statement's parameters. */
function chunks(ids: string[]) {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += BATCH_SIZE) out.push(ids.slice(i, i + BATCH_SIZE));
  return out;
}
