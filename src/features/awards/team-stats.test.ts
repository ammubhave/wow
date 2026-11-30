import {describe, expect, it} from "vite-plus/test";

import {computeTeamStats, formatDuration, HOUR, median, solveTimes} from "./team-stats";

const MIN = 60_000;
const T0 = Date.UTC(2027, 0, 15, 17); // hunt start

const rounds = [
  {id: "r1", name: "Round 1"},
  {id: "r2", name: "Round 2"},
];
const puzzles = [
  {id: "a", name: "Alpha", status: "solved", isMetaPuzzle: false, roundId: "r1"},
  {id: "b", name: "Bravo", status: "backsolved", isMetaPuzzle: false, roundId: "r1"},
  {id: "c", name: "Charlie", status: "stuck", isMetaPuzzle: false, roundId: "r2"},
  {id: "m", name: "Meta", status: "solved", isMetaPuzzle: true, roundId: "r1"},
];
const events = [
  {at: T0, type: "create", puzzleId: "a", field: null},
  {at: T0, type: "create", puzzleId: "b", field: null},
  {at: T0 + 10 * MIN, type: "create", puzzleId: "m", field: null},
  {at: T0 + 30 * MIN, type: "updateStatus", puzzleId: "a", field: "solved"},
  {at: T0 + HOUR, type: "create", puzzleId: "c", field: null},
  {at: T0 + 2 * HOUR, type: "updateStatus", puzzleId: "m", field: "solved"},
  {at: T0 + 2 * HOUR + 5 * MIN, type: "updateStatus", puzzleId: "b", field: "backsolved"},
  // A deleted puzzle's events are ignored.
  {at: T0 + 3 * HOUR, type: "create", puzzleId: "gone", field: null},
];

describe("computeTeamStats", () => {
  const stats = computeTeamStats({
    events,
    puzzles,
    rounds,
    huntStartsAt: T0,
    huntEndsAt: T0 + 48 * HOUR,
    now: T0 + 4 * HOUR,
  });

  it("counts solves, backsolves and open puzzles", () => {
    expect(stats).toMatchObject({
      puzzles: 4,
      solved: 3,
      backsolved: 1,
      forward: 2,
      open: 1,
      metasSolved: 1,
    });
  });

  it("works out rates over the hunt so far and recently", () => {
    expect(stats.perHour).toBeCloseTo(3 / 4);
    // Last 3 hours (after T0+1h): the meta and the backsolve.
    expect(stats.recentPerHour).toBeCloseTo(2 / 3);
  });

  it("times each solve from unlock, leaving backsolves out of the median", () => {
    expect(stats.timed.map(s => [s.puzzleId, s.took])).toEqual([
      ["a", 30 * MIN],
      ["m", 110 * MIN],
      ["b", 125 * MIN],
    ]);
    expect(stats.medianTook).toBe(70 * MIN);
    expect(stats.metas.map(s => s.puzzleId)).toEqual(["m"]);
  });

  it("breaks the board down by round", () => {
    expect(stats.rounds).toEqual([
      {id: "r1", name: "Round 1", solved: 3, total: 3, medianTook: 70 * MIN},
      {id: "r2", name: "Round 2", solved: 0, total: 1, medianTook: null},
    ]);
  });

  it("draws unlocks and solves over time, on to now", () => {
    expect(stats.pace[0]).toEqual({time: T0, unlocked: 2, solved: 0});
    expect(stats.pace.at(-1)).toEqual({time: T0 + 4 * HOUR, unlocked: 4, solved: 3});
  });

  it("lays out a timeline bar per puzzle, open ones running on to now", () => {
    expect(stats.timeline?.start).toBe(T0);
    expect(stats.timeline?.end).toBe(T0 + 4 * HOUR);
    expect(stats.timeline?.bars.map(b => [b.puzzleId, b.unlockedAt - T0, b.solvedAt])).toEqual([
      ["a", 0, T0 + 30 * MIN],
      ["b", 0, T0 + 2 * HOUR + 5 * MIN],
      ["m", 10 * MIN, T0 + 2 * HOUR],
      ["c", HOUR, null],
    ]);
  });

  it("has no recent rate once the hunt is over", () => {
    const over = computeTeamStats({
      events,
      puzzles,
      rounds,
      huntStartsAt: T0,
      huntEndsAt: T0 + 3 * HOUR,
      now: T0 + 10 * HOUR,
    });
    expect(over.recentPerHour).toBeNull();
    expect(over.perHour).toBeCloseTo(3 / 3);
  });

  it("gives no rate until enough time has passed", () => {
    const early = computeTeamStats({
      events: events.slice(0, 4),
      puzzles,
      rounds,
      huntStartsAt: null,
      huntEndsAt: null,
      now: T0 + 5 * MIN,
    });
    expect(early.perHour).toBeNull();
  });
});

describe("setup before the hunt", () => {
  // A round and a test puzzle added the day before; the hunt starts at T0.
  const withSetup = [
    {at: T0 - 24 * HOUR, type: "create", puzzleId: "c", field: null},
    ...events.filter(e => e.puzzleId !== "c"),
  ];

  it("counts the rate from the hunt's start, not from setting up", () => {
    const stats = computeTeamStats({
      events: withSetup,
      puzzles,
      rounds,
      huntStartsAt: T0,
      huntEndsAt: T0 + 48 * HOUR,
      now: T0 + 4 * HOUR,
    });
    expect(stats.perHour).toBeCloseTo(3 / 4);
  });
});

describe("solve times", () => {
  it("keeps the solve time when Solved becomes Backsolved", () => {
    const stats = computeTeamStats({
      events: [
        ...events,
        {at: T0 + 3 * HOUR, type: "updateStatus", puzzleId: "a", field: "backsolved"},
      ],
      puzzles: puzzles.map(p => (p.id === "a" ? {...p, status: "backsolved"} : p)),
      rounds,
      huntStartsAt: T0,
      huntEndsAt: T0 + 48 * HOUR,
      now: T0 + 4 * HOUR,
    });
    expect(stats.timed.find(s => s.puzzleId === "a")?.solvedAt).toBe(T0 + 30 * MIN);
  });

  it("takes the latest solve after an un-solve", () => {
    const solved = solveTimes([
      {at: 1, type: "updateStatus", puzzleId: "a", field: "solved"},
      {at: 2, type: "updateStatus", puzzleId: "a", field: "backsolved"},
      {at: 3, type: "updateStatus", puzzleId: "a", field: "stuck"},
      {at: 4, type: "updateStatus", puzzleId: "a", field: "backsolved"},
      {at: 5, type: "updateStatus", puzzleId: "a", field: "solved"},
      {at: 6, type: "create", puzzleId: "b", field: "solved"},
    ]);
    expect([...solved]).toEqual([["a", 4]]);
  });
});

describe("helpers", () => {
  it("median", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
  it("formatDuration", () => {
    expect(formatDuration(20_000)).toBe("<1m");
    expect(formatDuration(45 * MIN)).toBe("45m");
    expect(formatDuration(200 * MIN)).toBe("3h 20m");
    expect(formatDuration(28 * HOUR)).toBe("1d 4h");
  });
});
