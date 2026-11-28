import {env} from "cloudflare:workers";
import {eq} from "drizzle-orm";

import {chunks} from "@/lib/chunks";
import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {teamChatRoomName} from "@/server/do/chat";

const ROOM_OPTIONS = {locationHint: "enam"} as const;
/** Rooms told at once: a big hunt has hundreds of puzzles, three rooms each. */
const ROOMS_AT_ONCE = 50;

/**
 * Tells a workspace's rooms (each puzzle's chat, whiteboard and sheet, and the team chat) that it
 * was archived or unarchived. A room only checks when someone connects (see `roomRequest`), so
 * without this, anyone who had a puzzle open when the workspace was archived could keep editing
 * it until they reloaded. Presence (who's where) isn't an edit, so it carries on either way.
 *
 * A room that can't be reached is logged and skipped: the rest still change, and its people get
 * the right access the next time they connect.
 */
export async function setRoomsReadOnly(workspaceId: string, readOnly: boolean) {
  const puzzles = await db
    .select({id: schema.puzzle.id})
    .from(schema.puzzle)
    .innerJoin(schema.round, eq(schema.puzzle.roundId, schema.round.id))
    .where(eq(schema.round.workspaceId, workspaceId));
  const rooms: (() => Promise<void>)[] = [
    () =>
      env.CHAT_ROOMS.getByName(teamChatRoomName(workspaceId), ROOM_OPTIONS).setReadOnly(readOnly),
    ...puzzles.flatMap(({id}) => [
      () => env.CHAT_ROOMS.getByName(id, ROOM_OPTIONS).setReadOnly(readOnly),
      () => env.WHITEBOARD_ROOMS.getByName(id, ROOM_OPTIONS).setReadOnly(readOnly),
      () => env.SHEET_ROOMS.getByName(id, ROOM_OPTIONS).setReadOnly(readOnly),
    ]),
  ];
  for (const batch of chunks(rooms, ROOMS_AT_ONCE)) {
    // One batch at a time, so a big workspace doesn't open hundreds of connections at once.
    // oxlint-disable-next-line no-await-in-loop
    const results = await Promise.allSettled(batch.map(tell => tell()));
    for (const result of results) {
      if (result.status === "rejected") {
        console.error(
          `Couldn't set a room of ${workspaceId} read-only: ${readOnly}`,
          result.reason
        );
      }
    }
  }
}
