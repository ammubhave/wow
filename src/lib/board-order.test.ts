import {describe, expect, it, test} from "vite-plus/test";

import {
  compareBoardOrder,
  isWithin,
  newest,
  placeAmong,
  roundPuzzlesInBoardOrder,
} from "./board-order";
import {expandWorkspaceState} from "./workspace-state";

const item = (id: string, position: string | null, createdAt = 0) => ({id, position, createdAt});
const order = (items: ReturnType<typeof item>[]) =>
  items.toSorted(compareBoardOrder).map(i => i.id);
const apply = (items: ReturnType<typeof item>[], updates: Map<string, string>) =>
  items.map(i => ({...i, position: updates.get(i.id) ?? i.position}));

test("unplaced items keep their age order, after placed ones", () => {
  expect(
    order([item("c", null, 3), item("a", null, 1), item("x", "a0"), item("b", null, 2)])
  ).toEqual(["x", "a", "b", "c"]);
});

test("placing among unplaced siblings keeps their order and changes only what's needed", () => {
  const items = [item("a", null, 1), item("b", null, 2), item("c", null, 3)];
  const updates = placeAmong(items, "c", {before: "a"});
  expect(order(apply(items, updates))).toEqual(["c", "a", "b"]);
  // Once placed, a second move only rewrites the moved item.
  const placed = apply(items, updates);
  const next = placeAmong(placed, "a", {after: "b"});
  expect([...next.keys()]).toEqual(["a"]);
  expect(order(apply(placed, next))).toEqual(["c", "b", "a"]);
});

test("moving into a new list, first, last, and after a missing sibling (goes last)", () => {
  const items = [item("a", "a0"), item("b", "a1")];
  const moved = item("z", null, 9);
  expect(order(apply([...items, moved], placeAmong(items, "z", {before: "a"})))).toEqual([
    "z",
    "a",
    "b",
  ]);
  expect(order(apply([...items, moved], placeAmong(items, "z", {end: true})))).toEqual([
    "a",
    "b",
    "z",
  ]);
  expect(order(apply([...items, moved], placeAmong(items, "z", {after: "gone"})))).toEqual([
    "a",
    "b",
    "z",
  ]);
});

test("is the same when applied again (optimistic recipes rely on this)", () => {
  const items = [item("a", "a0"), item("b", "a1"), item("c", "a2")];
  const once = apply(items, placeAmong(items, "c", {after: "a"}));
  expect(apply(once, placeAmong(once, "c", {after: "a"}))).toEqual(once);
});

test("renumbers siblings that share a position", () => {
  const items = [item("a", "a0"), item("b", "a0"), item("c", "a1")];
  const result = apply(items, placeAmong(items, "c", {after: "a"}));
  expect(order(result)).toEqual(["a", "c", "b"]);
  expect(new Set(result.map(i => i.position)).size).toBe(3);
});

describe("isWithin", () => {
  const parentsOf = (parents: Record<string, string | null>) => (id: string) => parents[id];

  it("finds an ancestor through other metas", () => {
    const parentOf = parentsOf({a: null, b: "a", c: "b"});
    expect(isWithin(parentOf, "c", "a")).toBe(true);
    expect(isWithin(parentOf, "a", "a")).toBe(true);
    expect(isWithin(parentOf, "a", "c")).toBe(false);
  });

  it("stops on a loop instead of walking it forever", () => {
    const parentOf = parentsOf({a: "b", b: "a", c: null});
    expect(isWithin(parentOf, "a", "c")).toBe(false);
    expect(isWithin(parentOf, "a", "b")).toBe(true);
  });
});

type Wire = Parameters<typeof expandWorkspaceState>[0];
const puzzle = (
  id: string,
  roundId: string,
  position: string,
  {meta = false, parent = null as string | null} = {}
) => ({id, roundId, position, createdAt: 0, isMetaPuzzle: meta, parentPuzzleId: parent});
/** Two rounds holding `puzzles`, expanded as the board gets them. */
const state = (...puzzles: ReturnType<typeof puzzle>[]) =>
  expandWorkspaceState(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only the fields the board order reads.
    {
      rounds: ["r1", "r2"].map((id, i) => ({
        id,
        position: `a${i}`,
        createdAt: 0,
        puzzles: puzzles.filter(p => p.roundId === id),
      })),
    } as unknown as Wire
  );
const ids = (round: ReturnType<typeof state>["rounds"][number]) =>
  roundPuzzlesInBoardOrder(round).map(p => p.id);

describe("roundPuzzlesInBoardOrder", () => {
  it("lists each meta then its feeders, then the unassigned ones, as the board does", () => {
    // Positions only order siblings: sorted together they'd interleave metas and feeders.
    const {rounds} = state(
      puzzle("unassigned", "r1", "a0"),
      puzzle("meta1", "r1", "a1", {meta: true}),
      puzzle("feeder1b", "r1", "a1", {parent: "meta1"}),
      puzzle("feeder1a", "r1", "a0", {parent: "meta1"}),
      puzzle("meta2", "r1", "a2", {meta: true}),
      puzzle("submeta", "r1", "a0", {meta: true, parent: "meta2"}),
      puzzle("deep", "r1", "a0", {parent: "submeta"})
    );
    expect(ids(rounds[0]!)).toEqual([
      "meta1",
      "feeder1a",
      "feeder1b",
      "meta2",
      "submeta",
      "deep",
      "unassigned",
    ]);
  });

  it("keeps a round's puzzles that feed another round's meta, and only its own", () => {
    const {rounds} = state(
      puzzle("own", "r1", "a0"),
      puzzle("away", "r1", "a1", {parent: "meta"}),
      puzzle("meta", "r2", "a0", {meta: true}),
      puzzle("home", "r2", "a1", {parent: "meta"})
    );
    expect(ids(rounds[0]!)).toEqual(["own", "away"]);
    expect(ids(rounds[1]!)).toEqual(["meta", "home"]);
  });

  it("counts every puzzle once, even with metas feeding each other in a loop", () => {
    const {rounds} = state(
      puzzle("a", "r1", "a0", {meta: true, parent: "b"}),
      puzzle("b", "r1", "a1", {meta: true, parent: "a"}),
      puzzle("c", "r1", "a2")
    );
    expect(ids(rounds[0]!).toSorted()).toEqual(["a", "b", "c"]);
  });
});

describe("newest", () => {
  it("picks the most recently created, wherever it sits on the board", () => {
    const rounds = [
      {id: "r3", position: "a0", createdAt: "2026-11-20T12:00:00Z"},
      {id: "r1", position: "a1", createdAt: "2026-11-18T12:00:00Z"},
      {id: "r2", position: "a2", createdAt: "2026-11-19T12:00:00Z"},
    ];
    expect(newest(rounds)?.id).toBe("r3");
    expect(newest([])).toBeUndefined();
  });
});
