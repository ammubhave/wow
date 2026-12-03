import {describe, expect, it} from "vite-plus/test";

import type {WorkspaceRoomWireState} from "@/server/do/workspace";

import {movePuzzle, updatePuzzle} from "./workspace-mutations";

type Wire = WorkspaceRoomWireState;

/** Puzzles as [id, roundId, parentPuzzleId, isMeta]. */
function board(puzzles: [string, string, string | null, boolean][]): Wire {
  const rounds = ["r1", "r2"].map(id => ({
    id,
    name: id,
    puzzles: puzzles
      .filter(([, roundId]) => roundId === id)
      .map(([puzzleId, roundId, parentPuzzleId, isMetaPuzzle]) => ({
        id: puzzleId,
        name: puzzleId,
        roundId,
        parentPuzzleId,
        isMetaPuzzle,
        position: null,
      })),
  }));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only the fields these recipes read.
  return {rounds} as unknown as Wire;
}

/** Each puzzle's round and meta, by id. */
const where = (wire: Wire) =>
  Object.fromEntries(
    wire.rounds.flatMap(round =>
      round.puzzles.map(p => [p.id, `${round.id}/${p.roundId}/${p.parentPuzzleId}`])
    )
  );

// A meta with a feeder, and a sub-meta with a feeder of its own; and one unrelated puzzle.
const wire = board([
  ["meta", "r1", null, true],
  ["feeder", "r1", "meta", false],
  ["submeta", "r1", "meta", true],
  ["subfeeder", "r1", "submeta", false],
  ["other", "r1", null, false],
]);

describe("moving a meta to another round", () => {
  it("takes its feeders, and theirs, along (drag and drop)", () => {
    const move = {workspaceSlug: "w", id: "meta", to: {roundId: "r2"}, place: {end: true}} as const;
    const moved = movePuzzle(wire, move);
    expect(where(moved)).toEqual({
      other: "r1/r1/null",
      meta: "r2/r2/null",
      feeder: "r2/r2/meta",
      submeta: "r2/r2/meta",
      subfeeder: "r2/r2/submeta",
    });
    // Once the server agrees, applying it again changes nothing.
    expect(movePuzzle(moved, move)).toEqual(moved);
  });

  it("takes its feeders along (edit dialog)", () => {
    const moved = updatePuzzle(wire, {workspaceSlug: "w", id: "meta", parentPuzzleId: "r2"});
    expect(where(moved)).toEqual({
      other: "r1/r1/null",
      meta: "r2/r2/null",
      feeder: "r2/r2/meta",
      submeta: "r2/r2/meta",
      subfeeder: "r2/r2/submeta",
    });
  });

  it("leaves them where they were when it also stops being a meta", () => {
    const moved = updatePuzzle(wire, {
      workspaceSlug: "w",
      id: "meta",
      parentPuzzleId: "r2",
      isMetaPuzzle: false,
    });
    expect(where(moved)).toMatchObject({meta: "r2/r2/null", feeder: "r1/r1/null"});
  });
});

describe("moving a puzzle with the edit or move dialog", () => {
  it("puts it last among its new siblings, as the server does", () => {
    const placed = board([
      ["a", "r2", null, false],
      ["b", "r2", null, false],
      ["moving", "r1", null, false],
    ]);
    placed.rounds[0]!.puzzles[0]!.position = "Zz";
    placed.rounds[1]!.puzzles[0]!.position = "a0";
    placed.rounds[1]!.puzzles[1]!.position = "a1";
    const input = {workspaceSlug: "w", id: "moving", parentPuzzleId: "r2"};
    const moved = updatePuzzle(placed, input);
    expect(moved.rounds[1]!.puzzles.map(p => [p.id, p.position])).toEqual([
      ["a", "a0"],
      ["b", "a1"],
      ["moving", "a2"],
    ]);
    // Once the server agrees, applying it again changes nothing.
    expect(updatePuzzle(moved, input)).toEqual(moved);
  });
});

describe("a correct guess", () => {
  it("joins the answers as they are, and solves the puzzle once all are in", () => {
    const one = board([["p", "r1", null, false]]);
    Object.assign(one.rounds[0]!.puzzles[0]!, {answer: "TEAMMATE", answerCount: 2, status: null});
    const input = {workspaceSlug: "w", id: "p", addAnswer: "mine"};
    const added = updatePuzzle(one, input);
    expect(added.rounds[0]!.puzzles[0]).toMatchObject({answer: "TEAMMATE\nMINE", status: "solved"});
    expect(updatePuzzle(added, input)).toEqual(added);
  });
});

describe("a typed answer", () => {
  it("is kept as the server keeps it: trimmed, and nothing but spaces is no answer", () => {
    const one = board([["p", "r1", null, false]]);
    const typed = (answer: string) =>
      updatePuzzle(one, {workspaceSlug: "w", id: "p", answer}).rounds[0]!.puzzles[0]!.answer;
    expect(typed("  beacon ")).toBe("BEACON");
    expect(typed(" lamp \n beacon")).toBe("LAMP\nBEACON");
    expect(typed("   ")).toBeNull();
  });
});
