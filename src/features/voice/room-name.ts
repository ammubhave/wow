import type {WorkspaceRoomState} from "@/lib/workspace-state";
import {m} from "@/paraglide/messages";
import {VOICE_LOBBY} from "@/server/voice";

/** A call room's name: the lobby, or its puzzle's. */
export function callRoomName(rounds: WorkspaceRoomState["rounds"], room: string | null) {
  if (room === null || room === VOICE_LOBBY) return m.core_voice_room_lobby();
  for (const round of rounds) {
    const puzzle = round.puzzles.find(p => p.id === room);
    if (puzzle) return puzzle.name;
  }
  return m.core_voice_room_voice();
}
