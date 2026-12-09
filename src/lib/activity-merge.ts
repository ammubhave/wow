import type {WorkspaceRoomState} from "@/server/do/workspace";

type Entry = WorkspaceRoomState["activityLogEntries"][number];

/** An activity entry, and the answer that went with it when a solve and its answer are one line. */
export type MergedEntry = Entry & {answer?: string | null};

/** How far apart one person's edits to a puzzle can be and still read as one change. */
const MERGE_WINDOW_MS = 10 * 60_000;

const time = (entry: Entry) => new Date(entry.activity_log_entry.createdAt).getTime();
const isSolve = (entry: Entry) =>
  entry.puzzle_activity_log_entry?.subType === "updateStatus" &&
  (entry.puzzle_activity_log_entry.field === "solved" ||
    entry.puzzle_activity_log_entry.field === "backsolved");
const isAnswer = (entry: Entry) => entry.puzzle_activity_log_entry?.subType === "updateAnswer";

/**
 * The activity log as people read it: one line for one change. Entering an answer and marking the
 * puzzle solved is one line ("Foo solved: ABC"), and typing a multi-part answer one part at a time
 * ("ALL", "ALL BLUELINE", …) is one line with the final answer. Merged only when it's the same
 * person on the same puzzle within a few minutes, with nothing else about that puzzle in between;
 * other puzzles' entries may come between. `entries` and the result are newest first.
 */
export function mergeActivity(entries: readonly Entry[]): MergedEntry[] {
  const out: MergedEntry[] = [];
  // Per puzzle, the line in `out` that a (newer) entry for it last went into.
  const latestFor = new Map<string, number>();
  for (const entry of entries) {
    const puzzleId = entry.puzzle_activity_log_entry?.puzzleId;
    if (!puzzleId || !(isAnswer(entry) || isSolve(entry))) {
      if (puzzleId) latestFor.delete(puzzleId);
      out.push(entry);
      continue;
    }
    const index = latestFor.get(puzzleId);
    const newer = index === undefined ? undefined : out[index];
    const merges =
      newer !== undefined &&
      newer.user?.id === entry.user?.id &&
      time(newer) - time(entry) <= MERGE_WINDOW_MS &&
      // A solve takes in its answer; an answer takes in earlier answers; one solve per line.
      !(isSolve(newer) && isSolve(entry)) &&
      !(isAnswer(newer) && isSolve(entry) && newer.answer !== undefined);
    if (merges) {
      if (isSolve(newer)) {
        // The newest answer is the one that counts: keep it if the line has one already.
        if (isAnswer(entry) && newer.answer === undefined) {
          out[index!] = {...newer, answer: entry.puzzle_activity_log_entry!.field};
        }
      } else if (isSolve(entry)) {
        // Marked solved, then the answer typed in: the line becomes the solve, at the answer's time.
        out[index!] = {
          ...entry,
          activity_log_entry: newer.activity_log_entry,
          answer: newer.puzzle_activity_log_entry!.field,
        };
      }
      // Two answers: the newer one stays, with the full answer.
      continue;
    }
    latestFor.set(puzzleId, out.length);
    out.push(entry);
  }
  return out;
}
