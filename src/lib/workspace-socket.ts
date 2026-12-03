import type {
  WorkspaceFullMessage,
  WorkspacePatchMessage,
  WorkspaceRoomWireState,
} from "@/server/do/workspace";

import {apiSocketUrl} from "./api-endpoint";
import {applyPatch, type Json} from "./state-patch";

/**
 * The workspace socket's URL. Every hook on it must use exactly this, so they share one socket.
 * `diffs` asks the room for changes rather than the whole board on every edit.
 */
export const workspaceSocketUrl = (workspaceSlug: string) =>
  apiSocketUrl(`/api/workspaces/${workspaceSlug}?diffs`);

/**
 * The state the workspace socket last delivered, by workspace slug: what the next patch applies
 * to. The socket is the only writer (see WorkspaceProvider). The workspace query reads it too (see
 * `workspaceQueryOptions`), so a refetch over HTTP, which isn't ordered with the socket, can't
 * replace it with an older copy.
 */
export const socketStates = new Map<string, WorkspaceRoomWireState>();
/** Which state (the room's name for it) `socketStates` holds, by workspace slug. */
export const socketStateIds = new Map<string, string | undefined>();

/** The board as a socket holds it, and the room's name for that state. */
export type BoardState = {state: WorkspaceRoomWireState; id: string | undefined};

/**
 * The board after a message from the room, or null when it can't be had: a patch for a state other
 * than the one held (a message was missed, see WorkspacePatchMessage), with nothing held, or one
 * that doesn't apply.
 */
export function nextBoardState(
  held: {state: WorkspaceRoomWireState | undefined; id: string | undefined},
  // The bare state: what a room still running the previous version sends, briefly, mid-deploy.
  message: WorkspaceFullMessage | WorkspacePatchMessage | WorkspaceRoomWireState
): BoardState | null {
  if (!("type" in message) || typeof message.type !== "string") {
    return {state: message as WorkspaceRoomWireState, id: undefined};
  }
  if (message.type === "workspace") return {state: message.state, id: message.id ?? undefined};
  if (!held.state || message.from !== held.id) return null;
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- parsed JSON, in the room's shape.
    const state = applyPatch(
      held.state as unknown as Json,
      message.patch
    ) as unknown as WorkspaceRoomWireState;
    return {state, id: message.id};
  } catch (error) {
    console.error("Couldn't apply a board update", error);
    return null;
  }
}
