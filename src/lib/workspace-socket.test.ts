import {describe, expect, it, vi} from "vite-plus/test";

import type {WorkspaceRoomWireState} from "@/server/do/workspace";

import {diffState, type Json} from "./state-patch";
import {nextBoardState} from "./workspace-socket";

const board = (name: string) => ({name, rounds: []}) as unknown as WorkspaceRoomWireState;
const patch = (from: WorkspaceRoomWireState, to: WorkspaceRoomWireState) =>
  diffState(from as unknown as Json, to as unknown as Json)!;

describe("nextBoardState", () => {
  it("takes a full state, with its id", () => {
    expect(
      nextBoardState(
        {state: undefined, id: undefined},
        {type: "workspace", id: "s1", state: board("a")}
      )
    ).toEqual({state: board("a"), id: "s1"});
  });

  it("applies a patch to the state it was made from", () => {
    const next = nextBoardState(
      {state: board("a"), id: "s1"},
      {type: "workspacePatch", from: "s1", id: "s2", patch: patch(board("a"), board("b"))}
    );
    expect(next).toEqual({state: board("b"), id: "s2"});
  });

  it("refuses a patch made from a state it doesn't hold (a message was missed)", () => {
    expect(
      nextBoardState(
        {state: board("a"), id: "s1"},
        {type: "workspacePatch", from: "s2", id: "s3", patch: patch(board("b"), board("c"))}
      )
    ).toBeNull();
  });

  it("refuses a patch with nothing held", () => {
    expect(
      nextBoardState(
        {state: undefined, id: undefined},
        {type: "workspacePatch", from: undefined, id: "s2", patch: patch(board("a"), board("b"))}
      )
    ).toBeNull();
  });

  it("refuses a patch that doesn't apply", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const from = {settings: {theme: "a"}} as unknown as WorkspaceRoomWireState;
    const to = {settings: {theme: "b"}} as unknown as WorkspaceRoomWireState;
    // Held under the right id, but not the state the patch was made from.
    const held = {settings: null} as unknown as WorkspaceRoomWireState;
    expect(
      nextBoardState(
        {state: held, id: "s1"},
        {type: "workspacePatch", from: "s1", id: "s2", patch: patch(from, to)}
      )
    ).toBeNull();
    vi.restoreAllMocks();
  });

  it("still takes a room mid-deploy that names no states", () => {
    expect(nextBoardState({state: undefined, id: "s1"}, board("a"))).toEqual({
      state: board("a"),
      id: undefined,
    });
    expect(
      nextBoardState(
        {state: board("a"), id: undefined},
        {type: "workspacePatch", patch: patch(board("a"), board("b"))}
      )
    ).toEqual({state: board("b"), id: undefined});
  });
});
