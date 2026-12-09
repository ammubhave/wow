import {describe, expect, it} from "vite-plus/test";

import type {WorkspaceRoomState} from "@/server/do/workspace";

import {mergeActivity} from "./activity-merge";

type Entry = WorkspaceRoomState["activityLogEntries"][number];

let next = 0;
/** An entry `minutesAgo` before a fixed time, by `userId`, about puzzle `puzzleId`. */
function entry(
  minutesAgo: number,
  subType: string,
  field: string | null,
  {userId = "ann", puzzleId = "p1"}: {userId?: string; puzzleId?: string} = {}
): Entry {
  next += 1;
  return {
    activity_log_entry: {
      id: `e${next}`,
      createdAt: new Date(Date.UTC(2026, 11, 9, 12) - minutesAgo * 60_000),
      updatedAt: new Date(0),
      workspaceId: "ws",
      userId,
    },
    user: {id: userId, name: userId},
    puzzle_activity_log_entry: {
      activityLogEntryId: `e${next}`,
      subType,
      puzzleId,
      puzzleName: puzzleId,
      field,
    },
    round_activity_log_entry: null,
    workspace_activity_log_entry: null,
  } as unknown as Entry;
}

const summary = (entries: ReturnType<typeof mergeActivity>) =>
  entries.map(e => [
    e.puzzle_activity_log_entry?.subType,
    e.puzzle_activity_log_entry?.field,
    e.answer,
  ]);

describe("mergeActivity", () => {
  it("makes an answer and the solve after it one line", () => {
    const merged = mergeActivity([
      entry(0, "updateStatus", "solved"),
      entry(0.1, "updateAnswer", "FOO"),
    ]);
    expect(summary(merged)).toEqual([["updateStatus", "solved", "FOO"]]);
  });

  it("makes a solve and the answer typed after it one line, at the answer's time", () => {
    const answer = entry(0, "updateAnswer", "FOO");
    const merged = mergeActivity([answer, entry(1, "updateStatus", "backsolved")]);
    expect(summary(merged)).toEqual([["updateStatus", "backsolved", "FOO"]]);
    expect(merged[0]!.activity_log_entry).toBe(answer.activity_log_entry);
  });

  it("keeps only the final answer of one typed part by part", () => {
    const merged = mergeActivity([
      entry(0, "updateStatus", "solved"),
      entry(1, "updateAnswer", "ALL\nBLUELINE\nDEER"),
      entry(2, "updateAnswer", "ALL\nBLUELINE"),
      entry(3, "updateAnswer", "ALL"),
    ]);
    expect(summary(merged)).toEqual([["updateStatus", "solved", "ALL\nBLUELINE\nDEER"]]);
  });

  it("merges across other puzzles' entries in between", () => {
    const merged = mergeActivity([
      entry(0, "updateStatus", "solved"),
      entry(0.5, "updateStatus", "stuck", {userId: "bob", puzzleId: "p2"}),
      entry(1, "updateAnswer", "FOO"),
    ]);
    expect(summary(merged)).toEqual([
      ["updateStatus", "solved", "FOO"],
      ["updateStatus", "stuck", undefined],
    ]);
  });

  it("doesn't merge different people, far-apart edits, or past another change to the puzzle", () => {
    expect(
      mergeActivity([
        entry(0, "updateStatus", "solved", {userId: "bob"}),
        entry(1, "updateAnswer", "FOO"),
      ])
    ).toHaveLength(2);
    expect(
      mergeActivity([entry(0, "updateStatus", "solved"), entry(30, "updateAnswer", "FOO")])
    ).toHaveLength(2);
    expect(
      mergeActivity([
        entry(0, "updateStatus", "solved"),
        entry(1, "updateStatus", "extraction"),
        entry(2, "updateAnswer", "FOO"),
      ])
    ).toHaveLength(3);
  });

  it("keeps two solves of the same puzzle apart", () => {
    expect(
      mergeActivity([entry(0, "updateStatus", "solved"), entry(1, "updateStatus", "backsolved")])
    ).toHaveLength(2);
  });
});
