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
