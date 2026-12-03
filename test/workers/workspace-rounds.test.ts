import {beforeAll, describe, expect, it} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {getWorkspaceRounds} from "@/server/do/workspace";
import {RICH_TEXT_MAX} from "@/server/router/base";

import {migrate} from "./db";

beforeAll(migrate);

const id = () => crypto.randomUUID();

async function workspace() {
  const workspaceId = id();
  await db
    .insert(schema.organization)
    .values({id: workspaceId, name: "Waffles", slug: workspaceId, createdAt: new Date()});
  return workspaceId;
}

/** What the board was read with before: one relational query, puzzles nested in each round. */
async function relational(workspaceId: string) {
  const rounds = await db.query.round.findMany({
    where: {workspaceId},
    with: {puzzles: {with: {contributors: {columns: {userId: true}}}}},
  });
  // oxlint-disable-next-line oxc/no-map-spread -- the shape the board was sent.
  return rounds.map(round => ({
    ...round,
    // oxlint-disable-next-line oxc/no-map-spread -- as above.
    puzzles: round.puzzles.map(({contributors, ...puzzle}) => ({
      ...puzzle,
      contributorIds: contributors.map(c => c.userId),
    })),
  }));
}

describe("the rounds sent to browsers", () => {
  it("are what the relational query read, key for key and in the same order", async () => {
    const workspaceId = await workspace();
    const other = await workspace();
    const users = ["c", "a", "b"].map(name => ({id: `${name}-${id()}`, name}));
    await db.insert(schema.user).values(users.map(u => ({...u, email: `${u.id}@wow.test`})));
    // Ids out of order with when they were added, to tell the two apart.
    const [r1, r2, r3, empty] = ["z", "m", "a", "e"].map(prefix => `${prefix}-${id()}`);
    await db.insert(schema.round).values([
      {id: r1!, workspaceId, name: "First", position: "a1"},
      {id: r2!, workspaceId, name: "Second", status: "solved"},
      {id: other, workspaceId: other, name: "Not ours"},
      {id: r3!, workspaceId, name: "Third"},
      {id: empty!, workspaceId, name: "Empty"},
    ]);
    const meta = `y-${id()}`;
    const puzzles: (typeof schema.puzzle.$inferInsert)[] = [
      {id: meta, roundId: r2!, name: "Meta", isMetaPuzzle: true, answer: "A\nB", answerCount: 2},
      {id: `b-${id()}`, roundId: r1!, name: "Plain"},
      {
        id: `x-${id()}`,
        roundId: r2!,
        name: "Fed",
        parentPuzzleId: meta,
        tags: ["word", "logic"],
        comment: "<p>notes</p>",
        commentUpdatedAt: new Date(Date.UTC(2026, 0, 2)),
        commentUpdatedBy: "Ada",
        googleFileJob: {status: "creating"},
        status: "solved",
        importance: "high",
        link: "https://hunt.test/fed",
        position: "a0",
      },
      {id: `c-${id()}`, roundId: r3!, name: 'Unicode ✨ «quotes» "and" \\ slashes'},
      {id: `d-${id()}`, roundId: r2!, name: "Last"},
      {id: `e-${id()}`, roundId: other, name: "Theirs"},
    ];
    for (const puzzle of puzzles) {
      // oxlint-disable-next-line no-await-in-loop -- added one at a time, in this order.
      await db.insert(schema.puzzle).values(puzzle);
    }
    const contributed = puzzles[2]!.id!;
    await db.insert(schema.puzzleContributor).values([
      {puzzleId: contributed, userId: users[0]!.id},
      {puzzleId: contributed, userId: users[1]!.id},
      {puzzleId: meta, userId: users[2]!.id},
    ]);

    const rounds = await getWorkspaceRounds(workspaceId);
    expect(JSON.stringify(rounds)).toBe(JSON.stringify(await relational(workspaceId)));
    expect(rounds.map(r => r.name)).toEqual(["First", "Second", "Third", "Empty"]);
    expect(rounds[1]?.puzzles.map(p => p.name)).toEqual(["Meta", "Fed", "Last"]);
    expect(rounds[1]?.puzzles[1]?.contributorIds).toHaveLength(2);
  });

  // Local D1 doesn't hold strings to production's 2,000,000-byte limit, so this can't show the
  // relational query failing; it checks that a round past that limit comes through whole.
  it("load a round whose notes add up to more than D1 allows in one string", async () => {
    const workspaceId = await workspace();
    const roundId = id();
    await db.insert(schema.round).values({id: roundId, workspaceId, name: "Wordy"});
    const comment = `<p>${"x".repeat(RICH_TEXT_MAX - 7)}</p>`;
    // 25 full comments: 2.5 MB.
    for (let i = 0; i < 25; i++) {
      // oxlint-disable-next-line no-await-in-loop -- D1 caps how big one statement can be.
      await db.insert(schema.puzzle).values({id: id(), roundId, name: `P${i}`, comment});
    }
    const [round] = await getWorkspaceRounds(workspaceId);
    expect(round?.puzzles).toHaveLength(25);
    expect(round?.puzzles.every(p => p.comment === comment)).toBe(true);
  });
});
