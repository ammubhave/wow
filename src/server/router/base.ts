import {ORPCError, os} from "@orpc/server";

import {ARCHIVED_MESSAGE_START} from "@/lib/archived";
import {auth} from "@/lib/auth";
import {m} from "@/paraglide/messages";

import {trackServerEvent} from "../posthog";
import {getHeadersSession} from "../request-session";
import {recordRequest} from "../usage";
import {getMemberWorkspace, type WorkspaceRole} from "../workspace-access";
import {ActivityLogService} from "./services/activity-log";
import {DiscordService} from "./services/discord";
import {GoogleService} from "./services/google";
import {NotificationService} from "./services/notification";
import {TRACKED_PROCEDURES} from "./tracking";

export type Context = {headers: Headers};

export type Session = typeof auth.$Infer.Session;

export const base = os.$context<Context>();

// Limits on free text in procedure inputs: far past anything a team really types, but short of
// letting one request store megabytes that every teammate's board then downloads.
/** A puzzle's or round's name. */
export const NAME_MAX = 500;
/** One tag, and how many a puzzle or workspace can have. */
export const TAG_MAX = 100;
export const TAGS_MAX = 200;
/** An answer (a puzzle's can hold several, comma-separated). */
export const ANSWER_MAX = 1000;
/** A status or importance (one of a short list, kept as text). */
export const STATUS_MAX = 100;
/** A comment or other rich text, as HTML. */
export const RICH_TEXT_MAX = 100_000;
/** A link. */
export const URL_MAX = 2048;

/** What a signed-in procedure's handler gets (see `procedure`). */
export type AuthedContext = {
  session: Session;
  google: GoogleService;
  activityLog: ActivityLogService;
  discord: DiscordService;
  notification: NotificationService;
};

export const procedure = base.use(async ({context, next}) => {
  const session = await getHeadersSession(context.headers);
  if (!session) {
    throw new ORPCError("UNAUTHORIZED");
  }

  return next({
    context: {
      session,
      google: new GoogleService(),
      activityLog: new ActivityLogService(session),
      discord: new DiscordService(),
      notification: new NotificationService(),
    },
  });
});

/**
 * Resolves `input.workspaceSlug` and requires the caller to be a member of that workspace. Every
 * procedure that touches workspace data must use this AND scope any input IDs (rounds, puzzles) to
 * `context.workspace.id`, so IDs from another workspace can't be acted on.
 *
 * Once the procedure succeeds, it also records its product event (see `TRACKED_PROCEDURES`).
 */
/**
 * What still works in an archived workspace, which is read-only: looking at it, managing who's in
 * it, and unarchiving it. Everything else is refused (an allowlist, so new procedures are covered).
 */
const ALLOWED_WHEN_ARCHIVED = new Set([
  "workspaces.getGoogleTokenState",
  "workspaces.state",
  "workspaces.activityLog",
  "workspaces.emails.list",
  "workspaces.emails.get",
  "workspaces.solves",
  "workspaces.recap",
  "workspaces.getDiscordInfo",
  "workspaces.leave",
  "workspaces.setArchived",
  "workspaces.discord.listTextChannels",
  "puzzles.get",
  "puzzles.myTimes",
  "rounds.list",
  // Nobody can join an archived workspace, so no new invitations; old ones can be cancelled.
  "workspaces.invitations.list",
  "workspaces.invitations.cancel",
]);
const ALLOWED_PREFIXES_WHEN_ARCHIVED = ["workspaces.members."];
const allowedWhenArchived = (path: string) =>
  ALLOWED_WHEN_ARCHIVED.has(path) ||
  ALLOWED_PREFIXES_WHEN_ARCHIVED.some(prefix => path.startsWith(prefix));

export const preauthorize = os
  .$context<{session: Session}>()
  .middleware(async ({context, next, path}, input: {workspaceSlug: string}) => {
    const result = await getMemberWorkspace(input.workspaceSlug, context.session.user.id);
    if (result.status !== "OK") throw new ORPCError(result.status);
    if (result.workspace.archivedAt !== null && !allowedWhenArchived(path.join("."))) {
      throw new ORPCError("FORBIDDEN", {
        message: `${ARCHIVED_MESSAGE_START}. It is read-only. An owner can unarchive it.`,
      });
    }
    recordRequest({
      workspaceId: result.workspace.id,
      userId: context.session.user.id,
      kind: "rpc",
      name: path.join("."),
    });
    const output = await next({context: {workspace: result.workspace, role: result.role}});
    const tracked = TRACKED_PROCEDURES[path.join(".")];
    if (tracked) {
      const [event, describe] = tracked;
      trackServerEvent(event, {
        distinctId: context.session.user.id,
        workspaceId: result.workspace.id,
        properties: {role: result.role, ...describe(input)},
      });
    }
    return output;
  });

/** After `preauthorize`: only the workspace's owners may continue. */
export const requireOwner = os
  .$context<{role: WorkspaceRole}>()
  .middleware(async ({context, next}) => {
    if (context.role !== "owner") {
      throw new ORPCError("FORBIDDEN", {message: m.core_server_owners_only()});
    }
    return next();
  });
