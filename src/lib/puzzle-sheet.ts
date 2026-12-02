import type {GoogleFileJob} from "@/lib/db/schema";

/**
 * Which sheet a puzzle's page shows. A puzzle has a Google Sheet when its workspace uses Google
 * Sheets and the file was made; otherwise it gets the built-in sheet. When the Google file
 * couldn't be made (Drive disconnected, no access to the folder, Google down), the built-in sheet
 * takes over at once so the team isn't left without anywhere to work, and the page says why and
 * offers to try Google again.
 */
export type PuzzleSheetChoice =
  /** Waiting for a new puzzle's Google file (it hasn't failed, so nobody has started elsewhere). */
  | {kind: "creating"}
  /** Its Google Sheet. */
  | {kind: "google"}
  | {
      kind: "builtIn";
      /** The Google file failed: why (an encoded reason; see sheet-failure-reason.ts), if known. */
      failed?: {detail?: string};
      /** Trying to make the Google file again; the built-in sheet stays until it's there. */
      retrying?: boolean;
    };

export function choosePuzzleSheet(
  puzzle: {googleSpreadsheetId: string | null; googleFileJob: GoogleFileJob | null},
  /**
   * When the puzzle has both (its Google file was made after the built-in sheet took over), the
   * one you picked; the Google Sheet until you pick.
   */
  picked?: "google" | "builtIn"
): PuzzleSheetChoice {
  const job = puzzle.googleFileJob;
  if (puzzle.googleSpreadsheetId) {
    return job?.builtInFallback && picked === "builtIn" ? {kind: "builtIn"} : {kind: "google"};
  }
  if (job?.status === "failed") return {kind: "builtIn", failed: {detail: job.detail}};
  if (job?.status === "creating") {
    // A retry after a failure: the team is already working in the built-in sheet, so it stays
    // rather than giving way to a spinner.
    return job.builtInFallback ? {kind: "builtIn", retrying: true} : {kind: "creating"};
  }
  return {kind: "builtIn"};
}

/** Whether the puzzle has both a Google Sheet and work in the built-in sheet, to switch between. */
export const hasBothSheets = (puzzle: {
  googleSpreadsheetId: string | null;
  googleFileJob: GoogleFileJob | null;
}) => Boolean(puzzle.googleSpreadsheetId && puzzle.googleFileJob?.builtInFallback);
