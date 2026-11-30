import {z} from "zod";

import {driveShareReasonText} from "@/lib/drive-share-reason";
import {m} from "@/paraglide/messages";

/**
 * Why a puzzle's Google Sheet couldn't be made, kept in its `googleFileJob.detail` as a code so it
 * reads in the language of whoever opens the puzzle, not the server's. Google's own error text
 * stays as Google wrote it.
 */
export type SheetFailureReason =
  | {code: "lookupFailed"; status: number; message: string}
  | {code: "makeFailed"; status: number; message: string}
  | {code: "disconnected"}
  | {code: "startFailed"}
  // `reason` is the last attempt's error: another encoded reason, or an error's own text.
  | {code: "keptFailing"; reason: string};

const reasonSchema = z.discriminatedUnion("code", [
  z.object({code: z.literal("lookupFailed"), status: z.number(), message: z.string()}),
  z.object({code: z.literal("makeFailed"), status: z.number(), message: z.string()}),
  z.object({code: z.literal("disconnected")}),
  z.object({code: z.literal("startFailed")}),
  z.object({code: z.literal("keptFailing"), reason: z.string()}),
]);

/** Marks a detail that holds a reason rather than (as older jobs do) the text itself. */
const PREFIX = "reason:";

/** The reason, as stored in `detail`. */
export const encodeSheetFailure = (reason: SheetFailureReason) =>
  `${PREFIX}${JSON.stringify(reason)}`;

/** A job's `detail`, in plain words in the reader's language. */
export function sheetFailureText(detail: string): string {
  // Jobs that failed before reasons were stored hold the (English) text itself.
  if (!detail.startsWith(PREFIX)) return detail;
  let reason: SheetFailureReason;
  try {
    reason = reasonSchema.parse(JSON.parse(detail.slice(PREFIX.length)));
  } catch {
    return detail;
  }
  switch (reason.code) {
    case "lookupFailed":
      return m.core_server_sheet_lookup_failed({status: reason.status, message: reason.message});
    case "makeFailed":
      return m.core_server_sheet_make_failed({status: reason.status, message: reason.message});
    case "disconnected":
      return driveShareReasonText({code: "disconnected"});
    case "startFailed":
      return m.core_server_sheet_start_failed();
    case "keptFailing":
      return driveShareReasonText({code: "keptFailing", reason: sheetFailureText(reason.reason)});
    default:
      return reason satisfies never;
  }
}
