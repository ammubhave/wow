import {z} from "zod";

import type {DriveShareReason} from "@/lib/drive-share-reason";
import {HEARTBEAT_PING, HEARTBEAT_PONG} from "@/lib/socket-heartbeat";

/**
 * Workspace notifications: what the bell lists, and what pops up as a toast or desktop notification.
 * Kept (the most recent ones) by the workspace's NotificationRoom, which also pushes them live.
 */
type NotificationBase = {id: string; timestamp: number};

export type SolvedNotification = NotificationBase & {
  type: "solved";
  /** "Puzzle X was solved!" (older clients only read this). */
  message: string;
  puzzleId: string;
  puzzleName: string;
  answer: string | null;
  isMeta: boolean;
  by: {id: string; name: string} | null;
};

export type AnnouncementNotification = NotificationBase & {
  type: "announcement";
  message: string;
  from: string;
};

export type MentionNotification = NotificationBase & {
  type: "mention";
  /** Who was mentioned (the bell shows a mention only to them). */
  toUserIds: string[];
  from: {id: string; name: string};
  /** Where: a puzzle's chat, or null for the team chat. */
  puzzleId: string | null;
  /**
   * The puzzle's name; null for the team chat, which is named in the reader's language (older
   * ones say "Team chat", in the server's).
   */
  puzzleName: string | null;
  /** The message, as plain text (mentions as "@Name"). */
  text: string;
};

/**
 * Something happened on a puzzle you starred (only the people who starred it get it, not whoever
 * did it). Solves aren't sent this way: everyone hears about those.
 */
export type FavoriteNotification = NotificationBase & {
  type: "favorite";
  toUserIds: string[];
  puzzleId: string;
  puzzleName: string;
  by: {id: string; name: string};
  change:
    | {kind: "status"; status: string | null}
    | {kind: "guessQueued"; answer: string}
    | {kind: "guessResult"; answer: string; result: "incorrect" | "partial"};
};

/**
 * An owner called a swarm on a puzzle: everyone is asked to come help on it. Stays up until it's
 * dismissed, like an announcement, and opens the puzzle.
 */
export type SwarmNotification = NotificationBase & {
  type: "swarm";
  puzzleId: string;
  puzzleName: string;
  /** What the owner wrote (what's known so far, what's needed). */
  message: string;
  from: {id: string; name: string};
};

/** An email arrived at the workspace's contact address (it's in the workspace's Inbox). */
export type EmailNotification = NotificationBase & {
  type: "email";
  emailId: string;
  /** The sender's name, or their address when the email gives no name. */
  from: string;
  subject: string | null;
  /** The start of the body, as plain text on one line. */
  preview: string;
  /** Cloudflare couldn't verify the sender: the From may be forged (src/server/email-auth.ts). */
  unverified?: boolean;
};

/**
 * WOW couldn't share the workspace's Google Drive folder with someone who joined (usually a file
 * in it wasn't created through WOW, which the app's Drive access can't touch), or couldn't take
 * away the access of someone who left or was removed. Only the owners see it: they're the ones who
 * can change the folder's sharing by hand.
 */
export type DriveShareFailedNotification = NotificationBase & {
  type: "driveShareFailed";
  /** Sharing with a new member (the default, as older notifications were) or removing a former one. */
  access?: "share" | "unshare";
  toUserIds: string[];
  member: {id: string; name: string; email: string};
  folderId: string;
  /** Why, in plain words, in the server's language (all older notifications have is this). */
  detail: string;
  /** Why, as a code: shown in the reader's language when there. */
  reason?: DriveShareReason;
  /** The file (added outside WOW) that stops the folder being shared, when Google names it. */
  blockingFileId?: string;
};

export type WorkspaceNotification =
  | SolvedNotification
  | AnnouncementNotification
  | SwarmNotification
  | MentionNotification
  | EmailNotification
  | DriveShareFailedNotification
  | FavoriteNotification;

/**
 * What you've read (per person, kept by the room, so it follows you across browsers): everything
 * up to `seenAt` ("Mark all as read"), plus ones opened individually since.
 */
export type ReadState = {seenAt: number; readIds: string[]};

/**
 * A read state with nothing in `readIds` that `seenAt` already covers, and as few ids as it can:
 * `seenAt` moves up past the individually read notifications older than everything still unread
 * (they and everything before them are read). Beyond `cap` ids, the oldest are forgotten, which
 * shows them unread again: a last resort, as only ids newer than an unread notification are kept.
 *
 * `read`: the individually read notifications that still exist, with their times (ones gone from
 * the room are dropped). `oldestUnreadAt`: when the oldest notification for this person that's
 * newer than `seenAt` and not among `read` arrived (undefined if there's none).
 */
export function compactReadState(
  seenAt: number,
  read: {id: string; at: number}[],
  oldestUnreadAt: number | undefined,
  cap: number
): ReadState {
  const newer = read
    .filter(entry => entry.at > seenAt)
    .toSorted((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // Everything before the oldest unread one (or all of it, with none unread) is read.
  const caughtUp = newer.filter(
    entry => oldestUnreadAt === undefined || entry.at < oldestUnreadAt
  ).length;
  return {
    seenAt: caughtUp > 0 ? newer[caughtUp - 1]!.at : seenAt,
    readIds: newer
      .slice(caughtUp)
      .slice(-cap)
      .map(entry => entry.id),
  };
}

/**
 * What the server sends: a new notification; the recent history when a socket connects (newest
 * first; `hasMore`: older ones exist, ask with "older"; `readState`: your read state, missing from
 * a room that predates it); a page of older ones, as asked; your read state (on connect, right
 * after the history, and whenever it changes on any of your devices).
 */
export type NotificationMessage =
  | WorkspaceNotification
  | {
      type: "history";
      notifications: WorkspaceNotification[];
      hasMore: boolean;
      readState?: ReadState;
    }
  | {type: "older"; notifications: WorkspaceNotification[]; hasMore: boolean}
  | ({type: "readState"} & ReadState);

/**
 * What a client sends: mark some notifications read, or all of them; or ask for the notifications
 * older than one it has (newest first).
 */
export const notificationClientMessageSchema = z.discriminatedUnion("type", [
  z.object({type: z.literal("read"), ids: z.string().max(64).array().min(1).max(50)}),
  // `upTo`: the newest notification the person saw (others after it stay unread).
  z.object({type: z.literal("readAll"), upTo: z.string().max(64).optional()}),
  z.object({type: z.literal("older"), before: z.string().max(64)}),
]);
export type NotificationClientMessage = z.infer<typeof notificationClientMessageSchema>;

/**
 * What a client may send to keep its connection (and, in the Chrome extension, its service worker)
 * alive. The room answers PONG itself, without waking up (setWebSocketAutoResponse). The same as
 * every room's heartbeat, so the app's sockets (`keepAlive`) and the extension's both get answers.
 */
export const NOTIFICATION_PING = HEARTBEAT_PING;
export const NOTIFICATION_PONG = HEARTBEAT_PONG;

/**
 * The kinds of notification a device can choose to get as Web Push (the bell's settings on that
 * device decide). Drive sharing problems always come: an owner has to act on them.
 */
export const PUSH_KINDS = ["solved", "announcement", "mention", "email", "favorite"] as const;
export type PushKind = (typeof PUSH_KINDS)[number];

/** What a push carries to the service worker (public/sw.js), which shows it. */
export type PushPayload = {
  /** The notification's id: also the shown notification's tag, so it's never shown twice. */
  id: string;
  title: string;
  body: string;
  /** Where clicking it goes: a path in WOW, or a full URL elsewhere (Google Drive). */
  url: string;
  /** The workspace it's from (its slug): a WOW tab open on it already shows it. */
  workspace: string;
};

/** A notification as passed in, before the room stamps it. */
export type NewNotification = WorkspaceNotification extends infer N
  ? N extends WorkspaceNotification
    ? Omit<N, "id" | "timestamp">
    : never
  : never;

// Mentions are stored in chat messages as markdown links, so they render (and copy) sensibly
// anywhere: [@Priya Raman](#mention-<userId>).
export const MENTION_PATTERN = /\[@([^\]]+)\]\(#mention-([\w-]+)\)/g;
export const mentionMarkdown = (name: string, userId: string) =>
  `[@${name.replaceAll(/[[\]]/g, "")}](#mention-${userId})`;
/** A message's text with its mentions as plain "@Name". */
export const plainMentions = (text: string) => text.replaceAll(MENTION_PATTERN, "@$1");
