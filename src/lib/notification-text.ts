import {formatAnswers} from "@/lib/answers";
import {getPuzzleStatusOptions} from "@/lib/puzzleStatuses";
import {m} from "@/paraglide/messages";
import type {WorkspaceNotification} from "@/server/notifications";

const statusLabel = (status: string | null) =>
  getPuzzleStatusOptions().find(option => option.value === status)?.label ??
  status ??
  m.core_lib_notif_status_none();

/** What happened on a starred puzzle, as a sentence. */
function describeFavorite(change: Extract<WorkspaceNotification, {type: "favorite"}>["change"]) {
  switch (change.kind) {
    case "status":
      return m.core_lib_notif_fav_status({status: statusLabel(change.status)});
    case "guessQueued":
      return m.core_lib_notif_fav_guess_queued({answer: change.answer});
    case "guessResult":
      return change.result === "partial"
        ? m.core_lib_notif_fav_guess_partial({answer: change.answer})
        : m.core_lib_notif_fav_guess_wrong({answer: change.answer});
    default:
      return change satisfies never;
  }
}

export const driveFolderUrl = (folderId: string) =>
  `https://drive.google.com/drive/folders/${folderId}`;

/**
 * What a notification says, as a title and a line under it: the same words in the bell, its
 * pop-ups and desktop notifications, and Web Push (src/server/push.ts).
 */
export function describe(notification: WorkspaceNotification) {
  switch (notification.type) {
    case "solved":
      return {
        // A team effort: who marked it solved isn't who solved it, so no "by".
        title: notification.isMeta
          ? m.core_lib_notif_meta_solved_title({puzzle: notification.puzzleName})
          : m.core_lib_notif_solved_title({puzzle: notification.puzzleName}),
        body: formatAnswers(notification.answer),
      };
    case "announcement":
      return {
        title: m.core_lib_notif_announcement_title({from: notification.from}),
        body: notification.message,
      };
    case "swarm":
      return {
        title: m.core_lib_notif_swarm_title({puzzle: notification.puzzleName}),
        body: notification.message
          ? m.core_lib_notif_swarm_body_message({
              name: notification.from.name,
              message: notification.message,
            })
          : m.core_lib_notif_swarm_body({name: notification.from.name}),
      };
    case "mention":
      return {
        title: m.core_lib_notif_mention_title({
          name: notification.from.name,
          puzzle: notification.puzzleName,
        }),
        body: notification.text,
      };
    case "email":
      return {
        title: m.core_lib_notif_email_title({from: notification.from}),
        body: [notification.subject, notification.preview].filter(Boolean).join(" — "),
      };
    case "favorite":
      return {
        title: m.core_lib_notif_favorite_title({
          puzzle: notification.puzzleName,
          change: describeFavorite(notification.change),
        }),
        body: m.core_lib_notif_favorite_body({name: notification.by.name}),
      };
    case "driveShareFailed":
      // What to do first: the bell shows only two lines.
      return notification.access === "unshare"
        ? {
            title: m.core_lib_notif_unshare_failed_title({name: notification.member.name}),
            body: m.core_lib_notif_unshare_failed_body({
              email: notification.member.email,
              detail: notification.detail,
            }),
          }
        : {
            title: m.core_lib_notif_share_failed_title({name: notification.member.name}),
            body: m.core_lib_notif_share_failed_body({
              email: notification.member.email,
              detail: notification.detail,
            }),
          };
    default:
      return notification satisfies never;
  }
}

/**
 * Where opening a notification takes you, from a push (the bell goes to the same places, by the
 * router): the puzzle (for a mention, its chat), the blackboard for the team chat, the email in the
 * Inbox, the Google Drive file or folder to share, or the blackboard for an announcement.
 */
export function notificationUrl(workspaceSlug: string, notification: WorkspaceNotification) {
  const workspace = `/${encodeURIComponent(workspaceSlug)}`;
  switch (notification.type) {
    case "announcement":
      return workspace;
    case "email":
      return `${workspace}/inbox?email=${encodeURIComponent(notification.emailId)}`;
    case "driveShareFailed":
      return notification.blockingFileId
        ? `https://drive.google.com/open?id=${encodeURIComponent(notification.blockingFileId)}`
        : driveFolderUrl(notification.folderId);
    case "mention":
      return notification.puzzleId === null
        ? workspace
        : `${workspace}/puzzles/${encodeURIComponent(notification.puzzleId)}?view=chat`;
    case "solved":
    case "favorite":
    case "swarm":
      return `${workspace}/puzzles/${encodeURIComponent(notification.puzzleId)}`;
    default:
      return notification satisfies never;
  }
}
