import {call} from "@orpc/server";
import {eq} from "drizzle-orm";
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {getWorkspaceGuesses} from "@/server/do/workspace";
import {puzzlesRouter} from "@/server/router/puzzles";
import {NotificationService} from "@/server/router/services/notification";

import {migrate} from "./db";

beforeAll(migrate);
afterEach(() => {
  vi.restoreAllMocks();
  between.run = () => Promise.resolve();
});

/** Runs just before `create` adds its puzzle: a teammate's edit landing after it read the board. */
const between = vi.hoisted(() => ({run: (): Promise<unknown> => Promise.resolve()}));
vi.mock("@/server/puzzle-cleanup", async importOriginal => {
  const original = await importOriginal<typeof import("@/server/puzzle-cleanup")>();
  return {
    ...original,
    isDeletedPuzzleId: async (id: string) => {
      await between.run();
      return original.isDeletedPuzzleId(id);
    },
  };
});

/**
 * Runs `teammate` just before the next batch write: their edit lands after this request read the
 * puzzle, and before its write.
 */
function beforeNextWrite(teammate: () => Promise<unknown>) {
  const batch = db.batch.bind(db);
  vi.spyOn(db, "batch").mockImplementationOnce(async queries => {
    await teammate();
    return batch(queries);
  });
}

/** The solve notices sent (the notification room itself is notification.test.ts's). */
const broadcasts = () =>
  vi.spyOn(NotificationService.prototype, "broadcast").mockResolvedValue(undefined);

/** The workspace's puzzle activity log: [subType, field]. */
async function logEntries(workspaceId: string) {
  const rows = await db
    .select()
    .from(schema.puzzleActivityLogEntry)
    .innerJoin(
      schema.activityLogEntry,
      eq(schema.activityLogEntry.id, schema.puzzleActivityLogEntry.activityLogEntryId)
    )
    .where(eq(schema.activityLogEntry.workspaceId, workspaceId));
  return rows.map(r => [r.puzzle_activity_log_entry.subType, r.puzzle_activity_log_entry.field]);
}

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

/** A workspace with one member, a round, and how to call the puzzles router as them. */
async function setup() {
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
  const context = {context: {headers: new Headers({"x-test-user": userId})}};
  return {userId, workspaceId, roundId, context};
}

async function puzzle(roundId: string, values: Partial<typeof schema.puzzle.$inferInsert> = {}) {
  const puzzleId = id();
  await db.insert(schema.puzzle).values({id: puzzleId, roundId, name: "Lighthouse", ...values});
  return puzzleId;
}

const get = (puzzleId: string) =>
  db.select().from(schema.puzzle).where(eq(schema.puzzle.id, puzzleId)).get();

describe("puzzles.update", () => {
  it("keeps both of two correct answers called in at once", async () => {
    const {workspaceId, roundId, context} = await setup();
    const puzzleId = await puzzle(roundId, {answerCount: 2});
    const add = (answer: string) =>
      call(
        puzzlesRouter.update,
        {workspaceSlug: workspaceId, id: puzzleId, addAnswer: answer},
        context
      );
    await Promise.all([add("beacon"), add("lamp")]);
    const after = await get(puzzleId);
    expect(after?.answer?.split("\n").toSorted()).toEqual(["BEACON", "LAMP"]);
    expect(after?.status).toBe("solved");
    // Again: already in, nothing changes.
    await add("Beacon");
    expect((await get(puzzleId))?.answer?.split("\n")).toHaveLength(2);
  });

  it("replaces a single answer, and solves it", async () => {
    const {workspaceId, roundId, context} = await setup();
    const puzzleId = await puzzle(roundId, {answer: "WRONG"});
    await call(
      puzzlesRouter.update,
      {workspaceSlug: workspaceId, id: puzzleId, addAnswer: "right"},
      context
    );
    expect(await get(puzzleId)).toMatchObject({answer: "RIGHT", status: "solved"});
  });

  it("puts a puzzle moved to another round last there", async () => {
    const {workspaceId, roundId, context} = await setup();
    const otherRound = id();
    await db.insert(schema.round).values({id: otherRound, workspaceId, name: "Other"});
    const first = await puzzle(otherRound, {position: "a0"});
    const second = await puzzle(otherRound, {position: "a1"});
    const moving = await puzzle(roundId, {position: "Zz"});
    await call(
      puzzlesRouter.update,
      {workspaceSlug: workspaceId, id: moving, parentPuzzleId: otherRound},
      context
    );
    const [a, b, c] = await Promise.all([get(first), get(second), get(moving)]);
    expect(c?.roundId).toBe(otherRound);
    expect(a!.position! < b!.position!).toBe(true);
    expect(b!.position! < c!.position!).toBe(true);
  });
});

describe("changing metas at the same time as someone else", () => {
  // Each check below reads the board, then writes: two people at once both read the board as it
  // was before either wrote.

  it("can't make two metas feed each other", async () => {
    const {workspaceId, roundId, context} = await setup();
    const first = await puzzle(roundId, {isMetaPuzzle: true});
    const second = await puzzle(roundId, {isMetaPuzzle: true});
    const feed = (puzzleId: string, metaId: string) =>
      call(
        puzzlesRouter.update,
        {workspaceSlug: workspaceId, id: puzzleId, parentPuzzleId: metaId},
        context
      );
    const results = await Promise.allSettled([feed(first, second), feed(second, first)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(r => r.status === "rejected");
    expect(rejected?.reason).toMatchObject({code: "BAD_REQUEST"});
    // One feeds the other, not both (a loop that hides them both from the board).
    const [a, b] = await Promise.all([get(first), get(second)]);
    expect([a?.parentPuzzleId, b?.parentPuzzleId].filter(Boolean)).toHaveLength(1);
  });

  it("doesn't leave a puzzle feeding a puzzle that just stopped being a meta", async () => {
    const {workspaceId, roundId, context} = await setup();
    const meta = await puzzle(roundId, {isMetaPuzzle: true});
    const feeder = await puzzle(roundId);
    await Promise.allSettled([
      call(
        puzzlesRouter.update,
        {workspaceSlug: workspaceId, id: meta, isMetaPuzzle: false},
        context
      ),
      call(
        puzzlesRouter.move,
        {workspaceSlug: workspaceId, id: feeder, to: {metaId: meta}, place: {end: true}},
        context
      ),
    ]);
    expect((await get(meta))?.isMetaPuzzle).toBe(false);
    expect((await get(feeder))?.parentPuzzleId).toBeNull();
  });

  it("keeps a new feeder in its meta's round when the meta moves round meanwhile", async () => {
    const {workspaceId, roundId, context} = await setup();
    const otherRound = id();
    await db.insert(schema.round).values({id: otherRound, workspaceId, name: "Other"});
    const meta = await puzzle(roundId, {isMetaPuzzle: true});
    const feeder = await puzzle(roundId);
    await Promise.all([
      call(
        puzzlesRouter.move,
        {workspaceSlug: workspaceId, id: meta, to: {roundId: otherRound}, place: {end: true}},
        context
      ),
      call(
        puzzlesRouter.update,
        {workspaceSlug: workspaceId, id: feeder, parentPuzzleId: meta},
        context
      ),
    ]);
    const [m, f] = await Promise.all([get(meta), get(feeder)]);
    expect(m?.roundId).toBe(otherRound);
    expect(f).toMatchObject({parentPuzzleId: meta, roundId: otherRound});
  });

  it("still moves a meta's feeders (and theirs) with it, and lets them go when it stops being one", async () => {
    const {workspaceId, roundId, context} = await setup();
    const otherRound = id();
    await db.insert(schema.round).values({id: otherRound, workspaceId, name: "Other"});
    const meta = await puzzle(roundId, {isMetaPuzzle: true});
    const subMeta = await puzzle(roundId, {isMetaPuzzle: true, parentPuzzleId: meta});
    const feeder = await puzzle(roundId, {parentPuzzleId: subMeta});
    await call(
      puzzlesRouter.update,
      {workspaceSlug: workspaceId, id: meta, parentPuzzleId: otherRound},
      context
    );
    for (const puzzleId of [meta, subMeta, feeder]) {
      // oxlint-disable-next-line no-await-in-loop
      expect((await get(puzzleId))?.roundId).toBe(otherRound);
    }
    await call(
      puzzlesRouter.update,
      {workspaceSlug: workspaceId, id: subMeta, isMetaPuzzle: false},
      context
    );
    expect(await get(feeder)).toMatchObject({parentPuzzleId: null, roundId: otherRound});
    expect((await get(subMeta))?.parentPuzzleId).toBe(meta);
  });
});

describe("what an update logs and announces", () => {
  it("is the change its write made: a puzzle two people mark solved is announced once", async () => {
    const {workspaceId, roundId, context} = await setup();
    const puzzleId = await puzzle(roundId);
    const sent = broadcasts();
    const solve = () =>
      call(
        puzzlesRouter.update,
        {workspaceSlug: workspaceId, id: puzzleId, status: "solved"},
        context
      );
    beforeNextWrite(solve);
    await solve();
    expect((await get(puzzleId))?.status).toBe("solved");
    expect(sent.mock.calls.filter(([, n]) => n.type === "solved")).toHaveLength(1);
    expect(await logEntries(workspaceId)).toEqual([["updateStatus", "solved"]]);
  });

  it("is still the change, when it's written over a teammate's", async () => {
    const {workspaceId, roundId, context} = await setup();
    const puzzleId = await puzzle(roundId);
    const sent = broadcasts();
    beforeNextWrite(() =>
      db.update(schema.puzzle).set({status: "stuck"}).where(eq(schema.puzzle.id, puzzleId))
    );
    await call(
      puzzlesRouter.update,
      {workspaceSlug: workspaceId, id: puzzleId, status: "solved"},
      context
    );
    const [notice] = sent.mock.calls.map(([, n]) => n);
    expect(notice).toMatchObject({type: "solved", puzzleId});
    expect(await logEntries(workspaceId)).toEqual([["updateStatus", "solved"]]);
  });

  it("doesn't let a typed answer wipe out a correct guess that just came in", async () => {
    const {workspaceId, roundId, context} = await setup();
    const puzzleId = await puzzle(roundId, {answerCount: 2, answer: "LAMP"});
    const sent = broadcasts();
    beforeNextWrite(() =>
      call(
        puzzlesRouter.update,
        {workspaceSlug: workspaceId, id: puzzleId, addAnswer: "beacon"},
        context
      )
    );
    // Typed with only LAMP there: it'd replace LAMP + BEACON.
    await expect(
      call(
        puzzlesRouter.update,
        {workspaceSlug: workspaceId, id: puzzleId, answer: "LAMP\nTORCH", status: "solved"},
        context
      )
    ).rejects.toMatchObject({code: "CONFLICT"});
    expect(await get(puzzleId)).toMatchObject({answer: "LAMP\nBEACON", status: "solved"});
    // Only the guess's.
    expect(sent.mock.calls).toHaveLength(1);
    expect(await logEntries(workspaceId)).toEqual([
      ["updateAnswer", "LAMP\nBEACON"],
      ["updateStatus", "solved"],
    ]);
  });

  it("is nothing when the meta check refuses the write", async () => {
    const {workspaceId, roundId, context} = await setup();
    const meta = await puzzle(roundId, {isMetaPuzzle: true});
    const puzzleId = await puzzle(roundId);
    const sent = broadcasts();
    beforeNextWrite(() =>
      db.update(schema.puzzle).set({isMetaPuzzle: false}).where(eq(schema.puzzle.id, meta))
    );
    await expect(
      call(
        puzzlesRouter.update,
        {
          workspaceSlug: workspaceId,
          id: puzzleId,
          parentPuzzleId: meta,
          answer: "BEACON",
          status: "solved",
        },
        context
      )
    ).rejects.toMatchObject({code: "BAD_REQUEST"});
    expect(await get(puzzleId)).toMatchObject({answer: null, status: null, parentPuzzleId: null});
    expect(sent).not.toHaveBeenCalled();
    expect(await logEntries(workspaceId)).toEqual([]);
  });

  it("trims answers, and takes one of only spaces, or none, as clearing it (not logged)", async () => {
    const {workspaceId, roundId, context} = await setup();
    const puzzleId = await puzzle(roundId);
    const answer = (value: string | null) =>
      call(
        puzzlesRouter.update,
        {workspaceSlug: workspaceId, id: puzzleId, answer: value},
        context
      );
    await answer("  beacon \n");
    expect((await get(puzzleId))?.answer).toBe("BEACON");
    await answer("   ");
    expect((await get(puzzleId))?.answer).toBeNull();
    await answer("lamp");
    await answer(null);
    expect((await get(puzzleId))?.answer).toBeNull();
    expect(await logEntries(workspaceId)).toEqual([
      ["updateAnswer", "BEACON"],
      ["updateAnswer", "LAMP"],
    ]);
  });
});

/** `create`'s input for a feeder of `parentPuzzleId`. */
const feeder = (workspaceId: string, parentPuzzleId: string) => ({
  workspaceSlug: workspaceId,
  type: "puzzle" as const,
  id: id(),
  parentPuzzleId,
  name: "Feeder",
  tags: [],
  link: "",
});

describe("puzzles.create", () => {
  it("puts a feeder in its meta's round as it is when it's added", async () => {
    const {workspaceId, roundId, context} = await setup();
    const otherRound = id();
    await db.insert(schema.round).values({id: otherRound, workspaceId, name: "Other"});
    const meta = await puzzle(roundId, {isMetaPuzzle: true});
    between.run = () =>
      db.update(schema.puzzle).set({roundId: otherRound}).where(eq(schema.puzzle.id, meta));
    const created = await call(puzzlesRouter.create, feeder(workspaceId, meta), context);
    expect(await get(created.id)).toMatchObject({parentPuzzleId: meta, roundId: otherRound});
  });

  it("doesn't add a feeder to a puzzle that just stopped being a meta", async () => {
    const {workspaceId, roundId, context} = await setup();
    const meta = await puzzle(roundId, {isMetaPuzzle: true});
    between.run = () =>
      db.update(schema.puzzle).set({isMetaPuzzle: false}).where(eq(schema.puzzle.id, meta));
    const input = feeder(workspaceId, meta);
    await expect(call(puzzlesRouter.create, input, context)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(await get(input.id)).toBeUndefined();
    expect(await logEntries(workspaceId)).toEqual([]);
  });
});

describe("puzzles.delete", () => {
  it("deletes once, logged once, when two people delete it at once", async () => {
    const {workspaceId, roundId, context} = await setup();
    const puzzleId = await puzzle(roundId);
    const remove = () =>
      call(puzzlesRouter.delete, {workspaceSlug: workspaceId, id: puzzleId}, context);
    const results = await Promise.allSettled([remove(), remove()]);
    // Each either deleted it or found it gone already: never a server error.
    for (const result of results) {
      if (result.status === "rejected") expect(result.reason).toMatchObject({code: "NOT_FOUND"});
    }
    expect(await get(puzzleId)).toBeUndefined();
    const logged = await db
      .select()
      .from(schema.puzzleActivityLogEntry)
      .innerJoin(
        schema.activityLogEntry,
        eq(schema.activityLogEntry.id, schema.puzzleActivityLogEntry.activityLogEntryId)
      )
      .where(eq(schema.activityLogEntry.workspaceId, workspaceId));
    expect(logged.filter(e => e.puzzle_activity_log_entry.subType === "delete")).toHaveLength(1);
  });
});

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));

describe("the guesses sent to browsers", () => {
  it("are the whole queue, and each puzzle's newest 50", async () => {
    const {userId, workspaceId, roundId} = await setup();
    const busy = await puzzle(roundId);
    const quiet = await puzzle(roundId);
    const guess = (puzzleId: string, minute: number, status = "incorrect") => ({
      workspaceId,
      puzzleId,
      answer: `G${minute}`,
      status,
      createdBy: userId,
      createdAt: at(minute),
    });
    // The quiet puzzle's guess and a queued one are older than 300 of the busy puzzle's.
    await db.insert(schema.puzzleGuess).values([guess(quiet, 0), guess(busy, 1, "queued")]);
    const many = Array.from({length: 300}, (_, i) => guess(busy, 10 + i));
    for (let i = 0; i < many.length; i += 10) {
      // oxlint-disable-next-line no-await-in-loop -- D1 caps the values bound in one statement.
      await db.insert(schema.puzzleGuess).values(many.slice(i, i + 10));
    }
    const guesses = await getWorkspaceGuesses(workspaceId);
    expect(guesses.filter(g => g.puzzleId === quiet)).toHaveLength(1);
    expect(guesses.some(g => g.status === "queued")).toBe(true);
    expect(guesses.filter(g => g.puzzleId === busy && g.status === "incorrect")).toHaveLength(50);
    // Newest first.
    expect(guesses[0]?.answer).toBe("G309");
  });
});
