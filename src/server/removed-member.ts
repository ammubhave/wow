import {env, waitUntil} from "cloudflare:workers";

import {ROOM_OPTIONS, tellRooms, workspacePuzzleIds} from "@/server/archived-rooms";
import {teamChatRoomName} from "@/server/do/chat";
import {getWorkspaceRoom} from "@/server/do/workspace";
import {closeSfuSessions} from "@/server/sfu-sessions";

/**
 * Cuts someone off from a workspace they're no longer in (removed, left, or account deleted): each
 * of its rooms closes their sockets, and the board's room takes them out of any call (the SFU
 * sessions they made included). A room only checks membership when someone connects, so
 * without this they'd keep getting the board (join password included), chats and sheets live
 * until they reloaded.
 *
 * The board's room is told first, and waited for, so a change made right after (the member list,
 * a new password) never reaches them. The rest (three rooms per puzzle, hundreds in a big hunt)
 * carry on after the response. A room that can't be reached is logged and skipped: the route
 * refuses them if they try to connect again.
 */
export async function disconnectFromWorkspace(
  workspace: {id: string; slug: string},
  userId: string
) {
  try {
    const sessionIds = await getWorkspaceRoom(workspace.id).disconnectUser(userId);
    // Out of the call: the SFU stops sending them what they were already pulling.
    const appId = process.env.SFU_APP_ID;
    const token = process.env.SFU_APP_TOKEN;
    if (sessionIds.length > 0 && appId && token) {
      waitUntil(closeSfuSessions(sessionIds, {appId, token}));
    }
  } catch (error) {
    console.error(`Couldn't disconnect ${userId} from the board of ${workspace.id}`, error);
  }
  waitUntil(
    disconnectFromRooms(workspace, userId).catch((error: unknown) =>
      console.error(`Couldn't disconnect ${userId} from the rooms of ${workspace.id}`, error)
    )
  );
}

async function disconnectFromRooms(workspace: {id: string; slug: string}, userId: string) {
  const puzzleIds = await workspacePuzzleIds(workspace.id);
  await tellRooms(
    [
      () => env.NOTIFICATION_ROOMS.getByName(workspace.id, ROOM_OPTIONS).disconnectUser(userId),
      // Presence rooms are named by the workspace's slug.
      () => env.PRESENCE_ROOMS.getByName(workspace.slug, ROOM_OPTIONS).disconnectUser(userId),
      () =>
        env.CHAT_ROOMS.getByName(teamChatRoomName(workspace.id), ROOM_OPTIONS).disconnectUser(
          userId
        ),
      ...puzzleIds.flatMap(id => [
        () => env.CHAT_ROOMS.getByName(id, ROOM_OPTIONS).disconnectUser(userId),
        () => env.WHITEBOARD_ROOMS.getByName(id, ROOM_OPTIONS).disconnectUser(userId),
        () => env.SHEET_ROOMS.getByName(id, ROOM_OPTIONS).disconnectUser(userId),
      ]),
    ],
    `Couldn't disconnect ${userId} from a room of ${workspace.id}`
  );
}
