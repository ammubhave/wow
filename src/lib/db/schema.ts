import {sql} from "drizzle-orm";
import {
  AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import {v7 as uuid7} from "uuid";

export * from "./auth-schema";
import type {JSONContent} from "@tiptap/react";

import * as auth from "./auth-schema";

const base = {
  id: text()
    .primaryKey()
    .$defaultFn(() => uuid7()),
  createdAt: integer({mode: "timestamp_ms"})
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull(),
  updatedAt: integer({mode: "timestamp_ms"})
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .$onUpdate(() => new Date())
    .notNull(),
};

/** A puzzle's Google file being made, or that couldn't be (see `puzzle.googleFileJob`). */
export type GoogleFileJob = {
  /**
   * "made" only with `builtInFallback`: the file exists (in `googleSpreadsheetId`) but the team
   * also has work in the built-in sheet, so the job stays to say so.
   */
  status: "creating" | "failed" | "made";
  /** Why it failed, in plain words. */
  detail?: string;
  /**
   * Set once the file failed to be made: the built-in sheet took over and may hold the team's
   * work, so a file made later (after "Try again") must not hide it. See puzzle-sheet.ts.
   */
  builtInFallback?: boolean;
};

export const round = sqliteTable(
  "round",
  {
    ...base,
    workspaceId: text()
      .notNull()
      .references(() => auth.organization.id, {onDelete: "cascade", onUpdate: "cascade"}),
    name: text().notNull(),
    status: text(),
    /** Where it sits on the blackboard (a fractional index; null = after the placed ones, by age). */
    position: text(),
  },
  t => [index("round_workspaceId_idx").on(t.workspaceId)]
);

export const puzzle = sqliteTable(
  "puzzle",
  {
    ...base,
    roundId: text()
      .notNull()
      .references(() => round.id, {onDelete: "cascade", onUpdate: "cascade"}),
    name: text().notNull(),
    link: text(),
    googleSpreadsheetId: text(),
    /**
     * Its Google Sheet while PuzzleSheetWorkflow makes it (src/server/puzzle-worksheet.ts),
     * or why it couldn't; null once it's made (or when it gets none).
     */
    googleFileJob: text({mode: "json"}).$type<GoogleFileJob>(),
    /** Its answers, one per line (most puzzles have one; see `answerCount`). */
    answer: text(),
    /** How many answers it has: it's solved once all of them are in. */
    answerCount: integer().default(1).notNull(),
    status: text(),
    importance: text(),
    comment: text(),
    commentUpdatedAt: integer({mode: "timestamp"}),
    commentUpdatedBy: text(),
    isMetaPuzzle: integer({mode: "boolean"}).default(false).notNull(),
    parentPuzzleId: text().references((): AnySQLiteColumn => puzzle.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    tags: text({mode: "json"}).$type<string[]>().default([]).notNull(),
    /**
     * Where it sits among its siblings on the blackboard (the round's metas, the round's unassigned
     * puzzles, or a meta's feeders): a fractional index; null = after the placed ones, by age.
     */
    position: text(),
  },
  t => [
    index("puzzle_roundId_idx").on(t.roundId),
    index("puzzle_parentPuzzleId_idx").on(t.parentPuzzleId),
  ]
);

/**
 * Answers the team means to call in (or has), oldest first: queued while waiting their turn (a hunt
 * rate-limiting guesses, a backoff), then submitted, then the hunt's verdict.
 */
export const puzzleGuess = sqliteTable(
  "puzzle_guess",
  {
    ...base,
    workspaceId: text()
      .notNull()
      .references(() => auth.organization.id, {onDelete: "cascade", onUpdate: "cascade"}),
    puzzleId: text()
      .notNull()
      .references(() => puzzle.id, {onDelete: "cascade", onUpdate: "cascade"}),
    answer: text().notNull(),
    /** queued, submitted, correct, incorrect, partial (the hunt said keep going) or withdrawn. */
    status: text().default("queued").notNull(),
    /** What the hunt said back, or a note ("rate limited", "try the other spelling"). */
    response: text(),
    /** Not to be submitted before this (a hunt's backoff after wrong guesses). */
    retryAt: integer({mode: "timestamp_ms"}),
    createdBy: text()
      .notNull()
      .references(() => auth.user.id, {onDelete: "cascade", onUpdate: "cascade"}),
    /** Who last moved it along (submitted it, or recorded the verdict). */
    updatedBy: text(),
  },
  t => [
    // The board loads a workspace's newest guesses on every change.
    index("puzzle_guess_workspaceId_createdAt_idx").on(t.workspaceId, t.createdAt),
    index("puzzle_guess_puzzleId_idx").on(t.puzzleId),
  ]
);

export const activityLogEntry = sqliteTable(
  "activity_log_entry",
  {
    ...base,
    workspaceId: text()
      .notNull()
      .references(() => auth.organization.id, {onDelete: "cascade", onUpdate: "cascade"}),
    userId: text()
      .notNull()
      .references(() => auth.user.id, {onDelete: "cascade", onUpdate: "cascade"}),
  },
  t => [
    // Serves the workspace activity feed: WHERE workspaceId ORDER BY createdAt DESC.
    index("activity_log_entry_workspaceId_createdAt_idx").on(t.workspaceId, t.createdAt),
    index("activity_log_entry_userId_idx").on(t.userId),
  ]
);

export const roundActivityLogEntry = sqliteTable(
  "round_activity_log_entry",
  {
    activityLogEntryId: text()
      .primaryKey()
      .references(() => activityLogEntry.id, {onDelete: "cascade", onUpdate: "cascade"}),
    subType: text({enum: ["create", "delete"]}).notNull(),
    roundId: text().references(() => round.id, {onDelete: "set null", onUpdate: "cascade"}),
    roundName: text().notNull(),
  },
  t => [index("round_activity_log_entry_roundId_idx").on(t.roundId)]
);

export const puzzleActivityLogEntry = sqliteTable(
  "puzzle_activity_log_entry",
  {
    activityLogEntryId: text()
      .primaryKey()
      .references(() => activityLogEntry.id, {onDelete: "cascade", onUpdate: "cascade"}),
    subType: text({
      enum: ["create", "delete", "updateStatus", "updateImportance", "updateAnswer"],
    }).notNull(),
    puzzleId: text().references(() => puzzle.id, {onDelete: "set null", onUpdate: "cascade"}),
    puzzleName: text().notNull(),
    field: text(),
  },
  t => [index("puzzle_activity_log_entry_puzzleId_idx").on(t.puzzleId)]
);

export const workspaceActivityLogEntry = sqliteTable("workspace_activity_log_entry", {
  activityLogEntryId: text()
    .primaryKey()
    .references(() => activityLogEntry.id, {onDelete: "cascade", onUpdate: "cascade"}),
  subType: text({enum: ["join"]}).notNull(),
});

/**
 * How long each person was actively on each puzzle (its page in the focused tab, not idle), by hour,
 * so stats can say both how long and when.
 */
export const puzzleTime = sqliteTable(
  "puzzle_time",
  {
    userId: text()
      .notNull()
      .references(() => auth.user.id, {onDelete: "cascade", onUpdate: "cascade"}),
    puzzleId: text()
      .notNull()
      .references(() => puzzle.id, {onDelete: "cascade", onUpdate: "cascade"}),
    // Denormalized (a puzzle never changes workspace) so a workspace's stats are one lookup.
    workspaceId: text()
      .notNull()
      .references(() => auth.organization.id, {onDelete: "cascade", onUpdate: "cascade"}),
    /** The hour (UTC, in hours since the epoch) the time was spent in. */
    hour: integer().notNull(),
    /** That hour as the time of day (0–23) where the solver was, for "night owl" style stats. */
    localHour: integer().notNull(),
    seconds: integer().default(0).notNull(),
    updatedAt: base.updatedAt,
  },
  t => [
    primaryKey({columns: [t.userId, t.puzzleId, t.hour]}),
    index("puzzle_time_workspaceId_userId_idx").on(t.workspaceId, t.userId),
    index("puzzle_time_puzzleId_idx").on(t.puzzleId),
  ]
);

/** Who says they helped solve a puzzle (self-reported: the team's honor code). */
export const puzzleContributor = sqliteTable(
  "puzzle_contributor",
  {
    puzzleId: text()
      .notNull()
      .references(() => puzzle.id, {onDelete: "cascade", onUpdate: "cascade"}),
    userId: text()
      .notNull()
      .references(() => auth.user.id, {onDelete: "cascade", onUpdate: "cascade"}),
    createdAt: base.createdAt,
  },
  t => [
    primaryKey({columns: [t.puzzleId, t.userId]}),
    index("puzzle_contributor_userId_idx").on(t.userId),
  ]
);

// Hunts

export const hunts = sqliteTable("hunts", {
  ...base,
  draft: integer({mode: "boolean"}).default(true).notNull(),
  name: text().notNull(),
});

export const huntPuzzles = sqliteTable(
  "hunt_puzzles",
  {
    ...base,
    huntId: text()
      .notNull()
      .references(() => hunts.id, {onDelete: "cascade", onUpdate: "cascade"}),
    draft: integer({mode: "boolean"}).default(true).notNull(),
    title: text().notNull(),
    contents: text({mode: "json"}).$type<JSONContent>(),
    answer: text().notNull(),
    partials: text({mode: "json"}).$type<{answer: string; message: string}[]>(),
    hints: text({mode: "json"}).$type<{title: string; message: string}[]>(),
    solution: text({mode: "json"}).$type<JSONContent>(),
  },
  t => [index("hunt_puzzles_huntId_idx").on(t.huntId)]
);

// Hunt listings: puzzle hunts happening anywhere (synced from public calendars, or added by hand),
// suggested as a workspace's event name.

export const huntListings = sqliteTable(
  "hunt_listings",
  {
    ...base,
    /** Where it came from: a synced calendar ("puzzlehuntcalendar"), or "manual". */
    source: text().notNull(),
    /** The event's ID in its source (an iCal UID), so syncs update it in place. */
    sourceId: text().notNull(),
    name: text().notNull(),
    /** The calendar's note after the name, e.g. "requires programming, cash prizes". */
    note: text(),
    url: text(),
    location: text(),
    isOnline: integer({mode: "boolean"}).notNull(),
    /** Whole days (no time of day): startsAt and endsAt are UTC midnights, endsAt exclusive. */
    allDay: integer({mode: "boolean"}).notNull(),
    startsAt: integer({mode: "timestamp_ms"}).notNull(),
    endsAt: integer({mode: "timestamp_ms"}).notNull(),
    /** Kept out of suggestions (set by hand; syncs leave it alone). */
    hidden: integer({mode: "boolean"}).default(false).notNull(),
    /** When a sync last saw it; a synced listing its calendar no longer has is removed. */
    syncedAt: integer({mode: "timestamp_ms"}),
  },
  t => [
    uniqueIndex("hunt_listings_source_sourceId_idx").on(t.source, t.sourceId),
    index("hunt_listings_endsAt_idx").on(t.endsAt),
  ]
);

// Usage metering (src/server/usage-import.ts): the hours whose Cloudflare usage has been imported
// into Analytics Engine, so each is imported once.

export const usageImports = sqliteTable("usage_imports", {
  /** The UTC hour, as Cloudflare's analytics name it: "2026-11-23T14:00:00Z". */
  hour: text().primaryKey(),
  importedAt: integer({mode: "timestamp_ms"})
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull(),
  /** When its cost was worked out into `workspace_cost` (src/server/usage-cost.ts). */
  costedAt: integer({mode: "timestamp_ms"}),
});

/**
 * What each workspace cost in each UTC hour, by service, in US dollars at Cloudflare's list prices
 * (src/server/usage-cost.ts). Kept here because Analytics Engine, where the readings are, keeps
 * only three months. Workspace "" is overhead that belongs to no workspace. No foreign key: the
 * cost of a deleted workspace still counts toward the account's.
 */
export const workspaceCost = sqliteTable(
  "workspace_cost",
  {
    workspaceId: text().notNull(),
    hour: text().notNull(),
    /** workers, durableObjects, d1, r2 or realtime (see usage-cost-plan.ts). */
    service: text().notNull(),
    usd: real().notNull(),
  },
  t => [primaryKey({columns: [t.workspaceId, t.hour, t.service]})]
);

/**
 * A deleted puzzle whose stored data (chat, whiteboard, built-in sheet, their images, its Google
 * file) is being removed by PuzzleCleanupWorkflow (src/server/puzzle-cleanup.ts). Written in the
 * same batch that deletes the puzzle, so no deletion is missed; the hourly cron restarts any
 * cleanup that hasn't finished. Kept after cleanup so a new puzzle can never take a deleted id.
 */
export const deletedPuzzle = sqliteTable(
  "deleted_puzzle",
  {
    /** The deleted puzzle's id (no foreign key: the puzzle row is gone). */
    id: text().primaryKey(),
    workspaceId: text().notNull(),
    googleFileId: text(),
    deletedAt: integer({mode: "timestamp_ms"})
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    /** When its cleanup finished; null while it's pending. */
    cleanedAt: integer({mode: "timestamp_ms"}),
    /**
     * How many times the hourly cron restarted its cleanup, which it does less and less often
     * and gives up on (see retryPendingPuzzleCleanups in src/server/puzzle-cleanup.ts).
     */
    cleanupRestarts: integer().default(0).notNull(),
  },
  t => [index("deleted_puzzle_cleanedAt_idx").on(t.cleanedAt)]
);

/** A file attached to an email sent to a workspace (its details only; the file is in the raw email). */
export type EmailAttachment = {filename: string | null; mimeType: string; size: number};

/**
 * An email sent to a workspace's contact address, `<slug>@wafflehaus.io`: the team is notified,
 * and the workspace's Inbox lists them. Saved by InboundEmailWorkflow (src/server/inbound-email.ts);
 * the message as received is kept in R2 at `rawKey`.
 */
export const workspaceEmail = sqliteTable(
  "workspace_email",
  {
    /** Also the workflow instance's id, so a retried save never adds the email twice. */
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => auth.organization.id, {onDelete: "cascade", onUpdate: "cascade"}),
    receivedAt: integer({mode: "timestamp_ms"}).notNull(),
    fromAddress: text().notNull(),
    fromName: text(),
    /**
     * Whether Cloudflare verified the sender (DMARC passed for the From address's domain, see
     * src/server/email-auth.ts). False: the From may be forged, and the team is told so. Null for
     * emails saved before this was checked.
     */
    senderVerified: integer({mode: "boolean"}),
    subject: text(),
    /** The plain-text body (from the HTML part when there's no text part). */
    text: text(),
    /** The HTML body, shown only inside a sandboxed frame that can't run scripts or load anything. */
    html: text(),
    attachments: text({mode: "json"}).$type<EmailAttachment[]>().default([]).notNull(),
    rawKey: text().notNull(),
  },
  t => [index("workspace_email_workspaceId_receivedAt_idx").on(t.workspaceId, t.receivedAt)]
);

/**
 * A browser or installed app that gets WOW's notifications as Web Push, even when WOW isn't open
 * (src/server/push.ts). One per device and person: signing in as someone else on the device moves
 * it to them, and it's only used while the sign-in it was turned on in lasts. `kinds` are the
 * notifications it wants (as the bell's settings on that device).
 */
export const pushSubscription = sqliteTable(
  "push_subscription",
  {
    ...base,
    userId: text()
      .notNull()
      .references(() => auth.user.id, {onDelete: "cascade", onUpdate: "cascade"}),
    /** The push service's URL for this browser: unique to it, and secret (it's how to reach it). */
    endpoint: text().notNull(),
    /** The browser's keys for encrypting what's sent to it (base64url). */
    p256dh: text().notNull(),
    auth: text().notNull(),
    kinds: text({mode: "json"}).$type<string[]>().default([]).notNull(),
    /** The device's language, for the text pushed to it (null: the base locale). */
    locale: text(),
    /**
     * The sign-in it was turned on in: once that ends (signed out, revoked from another device,
     * expired), the device no longer gets this person's pushes. Null for subscriptions from before
     * this was kept, until the device saves its subscription again.
     */
    sessionId: text().references(() => auth.session.id, {onDelete: "cascade"}),
  },
  t => [
    uniqueIndex("push_subscription_endpoint_idx").on(t.endpoint),
    index("push_subscription_userId_idx").on(t.userId),
    index("push_subscription_sessionId_idx").on(t.sessionId),
  ]
);
