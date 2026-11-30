import {m} from "@/paraglide/messages";

/**
 * Why sharing (or unsharing) the Drive folder failed, kept as a code so it reads in the language of
 * whoever sees it, not the server's. Google's own error text stays as Google wrote it.
 */
export type DriveShareReason =
  | {code: "blockedByFile"}
  | {code: "blockedByFiles"}
  | {code: "disconnected"}
  | {code: "refused"; status: number; message: string}
  | {code: "keptFailing"; reason: string};

/** The reason, in plain words, with what to do about it. */
export function driveShareReasonText(reason: DriveShareReason) {
  switch (reason.code) {
    case "blockedByFile":
      return m.core_server_drive_blocked_by_file();
    case "blockedByFiles":
      return m.core_server_drive_blocked_by_files();
    case "disconnected":
      return m.core_server_drive_disconnected();
    case "refused":
      return m.core_server_drive_refused({status: reason.status, message: reason.message});
    case "keptFailing":
      return m.core_server_drive_kept_failing({reason: reason.reason});
    default:
      return reason satisfies never;
  }
}
