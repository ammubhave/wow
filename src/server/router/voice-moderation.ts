import {ORPCError} from "@orpc/server";
import {waitUntil} from "cloudflare:workers";
import {and, eq} from "drizzle-orm";
import {z} from "zod";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {m} from "@/paraglide/messages";

import {getWorkspaceRoom} from "../do/workspace";
import {closeSfuSessions} from "../sfu-sessions";
import {VOICE_LOBBY} from "../voice";
import {preauthorize, procedure, requireOwner} from "./base";

/**
 * Moderation in calls (see VoiceModeration): the workspace's owners, who already manage who's in
 * it, can mute or deafen someone, move them to another call, or take them out of theirs. Checked
 * here, on every call, never by the client; the workspace room carries it out. Owners can act on
 * other owners too, as they can remove them, but not on themselves.
 */
const target = z.object({workspaceSlug: z.string(), userId: z.string()});

/** Refuses acting on yourself, or on someone who isn't in the workspace. */
async function checkTarget(workspaceId: string, myUserId: string, userId: string) {
  if (userId === myUserId) {
    throw new ORPCError("BAD_REQUEST", {message: m.core_server_voice_moderate_self()});
  }
  const member = await db
    .select({id: schema.member.id})
    .from(schema.member)
    .where(and(eq(schema.member.organizationId, workspaceId), eq(schema.member.userId, userId)))
    .get();
  if (!member) throw new ORPCError("NOT_FOUND");
}

/** Whether `room` is a call room of the workspace: the lobby, or one of its puzzles. */
async function isCallRoom(workspaceId: string, room: string) {
  if (room === VOICE_LOBBY) return true;
  const puzzle = await db
    .select({id: schema.puzzle.id})
    .from(schema.puzzle)
    .innerJoin(schema.round, eq(schema.puzzle.roundId, schema.round.id))
    .where(and(eq(schema.puzzle.id, room), eq(schema.round.workspaceId, workspaceId)))
    .get();
  return puzzle !== undefined;
}

export const voiceModerationRouter = {
  /**
   * Mutes someone in every call until an owner lifts it (`muted: false`); deafening mutes too.
   * Kept by the workspace room for as long as it lasts, whichever call they're in.
   */
  setMuted: procedure
    .input(target.extend({muted: z.boolean(), deafened: z.boolean().optional()}))
    .use(preauthorize)
    .use(requireOwner)
    .handler(async ({context, input}) => {
      await checkTarget(context.workspace.id, context.session.user.id, input.userId);
      await getWorkspaceRoom(context.workspace.id).setVoiceModeration(input.userId, {
        muted: input.muted,
        deafened: input.deafened ?? false,
        by: context.session.user.name,
      });
    }),

  /** Moves someone in a call to another of the workspace's call rooms. */
  move: procedure
    .input(target.extend({room: z.string().min(1).max(64)}))
    .use(preauthorize)
    .use(requireOwner)
    .handler(async ({context, input}) => {
      await checkTarget(context.workspace.id, context.session.user.id, input.userId);
      if (!(await isCallRoom(context.workspace.id, input.room))) throw new ORPCError("NOT_FOUND");
      const moved = await getWorkspaceRoom(context.workspace.id).moveVoiceUser(
        input.userId,
        input.room,
        context.session.user.name
      );
      return {moved};
    }),

  /**
   * Takes someone out of their call, not out of the workspace: they can join again. The SFU
   * stops their call's tracks too, so it doesn't rest on their browser leaving.
   */
  disconnect: procedure
    .input(target)
    .use(preauthorize)
    .use(requireOwner)
    .handler(async ({context, input}) => {
      await checkTarget(context.workspace.id, context.session.user.id, input.userId);
      const sessionIds = await getWorkspaceRoom(context.workspace.id).disconnectVoiceUser(
        input.userId,
        context.session.user.name
      );
      const appId = process.env.SFU_APP_ID;
      const token = process.env.SFU_APP_TOKEN;
      if (sessionIds.length > 0 && appId && token) {
        waitUntil(closeSfuSessions(sessionIds, {appId, token}));
      }
      return {disconnected: sessionIds.length > 0};
    }),
};
