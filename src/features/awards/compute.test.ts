import {describe, expect, it} from "vite-plus/test";

import {DELETED_USER_ID} from "@/lib/deleted-user";

import {computeRecap, HOUR, type Recap} from "./compute";

type EventType = Recap["events"][number]["type"];

const MIN = 60_000;
const T0 = Date.UTC(2027, 0, 15, 17); // hunt start

const user = (id: string) => ({id, name: id, email: `${id}@example.com`, image: null});
const event = (
  at: number,
  userId: string,
  type: EventType,
  puzzleId: string,
  field: string | null
) => ({at, userId, type, puzzleId, puzzleName: puzzleId, field});

const recap: Recap = {
  users: [user("ann"), user("bob"), user(DELETED_USER_ID)],
  events: [
    // Setting up the day before the hunt.
    event(T0 - 24 * HOUR, "ann", "create", "a", null),
    event(T0 + 10 * MIN, DELETED_USER_ID, "create", "b", null),
    event(T0 + HOUR, "ann", "updateStatus", "a", "solved"),
    event(T0 + 2 * HOUR, DELETED_USER_ID, "updateStatus", "b", "solved"),
    // Solved → Backsolved doesn't move when it was solved.
    event(T0 + 5 * HOUR, DELETED_USER_ID, "updateStatus", "b", "backsolved"),
  ],
  roundsCreated: [{userId: DELETED_USER_ID, count: 5}],
  activeTime: [
    {userId: "ann", localHour: 14, seconds: 3600},
    {userId: DELETED_USER_ID, localHour: 2, seconds: 7200},
  ],
  contributions: [
    {puzzleId: "a", userId: "ann"},
    {puzzleId: "b", userId: "bob"},
    {puzzleId: "b", userId: DELETED_USER_ID},
  ],
};

describe("computeRecap", () => {
  const solved = new Set(["a", "b"]);
  const result = computeRecap(recap, solved, new Set(), T0);

  it("counts hours of hunting from the hunt's start, not from setting up", () => {
    expect(result.solves).toBe(2);
    expect(result.span).toBe(2 * HOUR);
  });

  it("counts from the first thing added without a start", () => {
    expect(computeRecap(recap, solved, new Set()).span).toBe(26 * HOUR);
  });

  it("leaves the deleted-user stand-in out of the awards, standings and solvers", () => {
    expect(result.solvers).toBe(2);
    for (const standing of result.standings) {
      expect(standing.ranked.map(r => r.user.id)).not.toContain(DELETED_USER_ID);
    }
    expect(result.awards.map(a => a.user.id)).not.toContain(DELETED_USER_ID);
    // Its night-time hours would have won the Night Owl.
    expect(result.awards.map(a => a.emoji)).not.toContain("🦉");
  });
});
