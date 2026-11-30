import {ORPCError} from "@orpc/server";
import {waitUntil} from "cloudflare:workers";
import {and, desc, eq, inArray, isNull, notExists, sql} from "drizzle-orm";
import {v7 as uuid7} from "uuid";
import {z} from "zod";

import {feedersUnder, isWithin, placeAmong, placeSchema} from "@/lib/board-order";
import {chunks} from "@/lib/chunks";
import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {invariant} from "@/lib/invariant";
import {m} from "@/paraglide/messages";

import {invalidateWorkspace} from "../do/workspace";
import {trackServerEvent} from "../posthog";
import {isDeletedPuzzleId, recordDeletedPuzzle, startPuzzleCleanup} from "../puzzle-cleanup";
import {startPuzzleSheet} from "../puzzle-worksheet";
import {isPuzzleInWorkspace} from "../workspace-access";
import {
  ANSWER_MAX,
  NAME_MAX,
  preauthorize,
  procedure,
  requireOwner,
  RICH_TEXT_MAX,
  STATUS_MAX,
  TAG_MAX,
  TAGS_MAX,
  URL_MAX,
} from "./base";

/** The longest message a swarm call carries (it's a pop-up). */
const SWARM_MESSAGE_MAX = 500;

/** The most time one `recordTime` call can add (the page saves about every minute). */
export const MAX_TIME_BATCH_SECONDS = 120;
const HOUR_MS = 3_600_000;

/** Statements moving these puzzles to round `roundId` (a few ids per statement: D1 caps bindings). */
const moveToRound = (ids: string[], roundId: string | undefined) =>
  roundId === undefined
    ? []
    : chunks(ids, 90).map(batch =>
        db.update(schema.puzzle).set({roundId}).where(inArray(schema.puzzle.id, batch))
      );

export const puzzlesRouter = {
  create: procedure
    .input(
      z.intersection(
        z.union([
          z.object({
            type: z.literal("meta-puzzle"),
            roundId: z.string(),
            assignUnassignedPuzzles: z.boolean(),
          }),
          z
            .object({type: z.literal("puzzle")})
            .and(
              z.union([z.object({roundId: z.string()}), z.object({parentPuzzleId: z.string()})])
            ),
        ]),
        z.object({
          workspaceSlug: z.string(),
          // Client-generated so the optimistic row and the real one share an id.
          id: z.uuid().optional(),
          name: z.string().max(NAME_MAX),
          tags: z.array(z.string().max(TAG_MAX)).max(TAGS_MAX),
          link: z
            .url({protocol: /^https?$/})
            .max(URL_MAX)
            .or(z.string().length(0)),
        })
      )
    )
    .use(preauthorize)
    .handler(async ({context, input}) => {
      const workspace = context.workspace;
      // Resolve the round, scoped to the caller's workspace (ids come from input).
      const roundId =
        "roundId" in input
          ? (
              await db
                .select({id: schema.round.id})
                .from(schema.round)
                .where(
                  and(
                    eq(schema.round.id, input.roundId),
                    eq(schema.round.workspaceId, workspace.id)
                  )
                )
                .get()
            )?.id
          : (
              await db
                .select({roundId: schema.puzzle.roundId})
                .from(schema.puzzle)
                .innerJoin(schema.round, eq(schema.puzzle.roundId, schema.round.id))
                .where(
                  and(
                    eq(schema.puzzle.id, input.parentPuzzleId),
                    eq(schema.puzzle.isMetaPuzzle, true),
                    eq(schema.round.workspaceId, workspace.id)
                  )
                )
                .get()
            )?.roundId;
      if (!roundId) {
        throw new ORPCError("NOT_FOUND", {message: m.core_server_puzzle_round_not_found()});
      }
      // A deleted puzzle's id stays retired: its stored data may still be on its way out.
      if (input.id && (await isDeletedPuzzleId(input.id))) {
        throw new ORPCError("CONFLICT", {message: m.core_server_puzzle_id_in_use()});
      }

      const link = input.link.trim();
      const values = {
        id: input.id ?? uuid7(),
        name: input.name,
        tags: input.tags,
        link,
        roundId,
        isMetaPuzzle: input.type === "meta-puzzle",
        parentPuzzleId: "parentPuzzleId" in input ? input.parentPuzzleId : null,
        importance: "normal",
        // Its Google file is made next (PuzzleSheetWorkflow); its page says so meanwhile.
        googleFileJob:
          workspace.sheetsTool === "google" && workspace.googleFolderId
            ? ({status: "creating"} as const)
            : null,
      };
      // When a puzzle is released, several teammates often add it at once. One statement adds it
      // only if no puzzle in the workspace has its link yet, so only the first one gets in.
      const sameLink = db
        .select({id: schema.puzzle.id})
        .from(schema.puzzle)
        .innerJoin(schema.round, eq(schema.round.id, schema.puzzle.roundId))
        .where(and(eq(schema.round.workspaceId, workspace.id), eq(schema.puzzle.link, link)));
      const literal = <T>(value: T, column: string) => sql<T>`${value}`.as(column);
      const puzzle = link
        ? await db
            .insert(schema.puzzle)
            .select(
              db
                .select({
                  id: literal(values.id, "id"),
                  name: literal(values.name, "name"),
                  tags: literal(JSON.stringify(values.tags), "tags"),
                  link: literal(link, "link"),
                  roundId: literal(roundId, "roundId"),
                  isMetaPuzzle: literal(values.isMetaPuzzle ? 1 : 0, "isMetaPuzzle"),
                  parentPuzzleId: literal(values.parentPuzzleId, "parentPuzzleId"),
                  importance: literal(values.importance, "importance"),
                  googleFileJob: literal(
                    values.googleFileJob ? JSON.stringify(values.googleFileJob) : null,
                    "googleFileJob"
                  ),
                })
                .from(schema.round)
                .where(and(eq(schema.round.id, roundId), notExists(sameLink)))
            )
            .returning()
            .then(rows => rows[0])
        : await db
            .insert(schema.puzzle)
            .values(values)
            .returning()
            .then(rows => rows[0]);
      if (!puzzle) {
        const existing = await db
          .select({id: schema.puzzle.id, name: schema.puzzle.name})
          .from(schema.puzzle)
          .innerJoin(schema.round, eq(schema.round.id, schema.puzzle.roundId))
          .where(and(eq(schema.round.workspaceId, workspace.id), eq(schema.puzzle.link, link)))
          .get();
        throw new ORPCError("CONFLICT", {
          message: existing
            ? m.core_server_puzzle_duplicate_link_named({name: existing.name})
            : m.core_server_puzzle_duplicate_link(),
          data: {puzzleId: existing?.id ?? null, name: existing?.name ?? null},
        });
      }
      invariant(puzzle);

      // Independent of Google Drive being connected.
      if (input.type === "meta-puzzle" && input.assignUnassignedPuzzles) {
        await db
          .update(schema.puzzle)
          .set({parentPuzzleId: puzzle.id})
          .where(
            and(
              eq(schema.puzzle.roundId, roundId),
              isNull(schema.puzzle.parentPuzzleId),
              eq(schema.puzzle.isMetaPuzzle, false)
            )
          );
      }
      await context.activityLog.createPuzzle({
        subType: "create",
        puzzleId: puzzle.id,
        puzzleName: puzzle.name,
        workspaceId: workspace.id,
      });
      // Respond (and broadcast the new row) right away; the Google file takes a second or two, so a
      // workflow makes it (retrying if Google fails) and the room broadcasts its id once it's known.
      await invalidateWorkspace(workspace.id);
      if (puzzle.googleFileJob) waitUntil(startPuzzleSheet(puzzle.id));
      waitUntil(context.discord.sync(workspace.id));

      return puzzle;
    }),

  update: procedure
    .input(
      z.object({
        workspaceSlug: z.string(),
        id: z.string(),
        parentPuzzleId: z.string().nullable().optional(),
        name: z.string().min(1).max(NAME_MAX).optional(),
        answer: z
          .string()
          .max(ANSWER_MAX)
          .transform(v => v.toUpperCase())
          .nullable()
          .optional(),
        status: z.string().max(STATUS_MAX).nullable().optional(),
        importance: z.string().max(STATUS_MAX).nullable().optional(),
        // Web links only (or empty), as in `create`.
        link: z
          .url({protocol: /^https?$/})
          .max(URL_MAX)
          .or(z.string().length(0))
          .nullable()
          .optional(),
        comment: z
          .string()
          .max(RICH_TEXT_MAX)
          .transform(val => (val.length === 0 ? null : val))
          .nullable()
          .optional(),
        isMetaPuzzle: z.boolean().optional(),
        tags: z.array(z.string().max(TAG_MAX)).max(TAGS_MAX).optional(),
        /** How many answers it has (most puzzles: 1). */
        answerCount: z.number().int().min(1).max(20).optional(),
      })
    )
    .use(preauthorize)
    .handler(async ({context, input}) => {
      const workspaceId = context.workspace.id;
      const puzzle = await db
        .select({
          id: schema.puzzle.id,
          name: schema.puzzle.name,
          answer: schema.puzzle.answer,
          status: schema.puzzle.status,
          importance: schema.puzzle.importance,
          roundId: schema.puzzle.roundId,
          isMetaPuzzle: schema.puzzle.isMetaPuzzle,
        })
        .from(schema.puzzle)
        .innerJoin(schema.round, eq(schema.puzzle.roundId, schema.round.id))
        .where(and(eq(schema.puzzle.id, input.id), eq(schema.round.workspaceId, workspaceId)))
        .get();
      if (!puzzle) throw new ORPCError("NOT_FOUND");

      // `parentPuzzleId` is either a round id (move to that round, unassigned) or a puzzle id
      // (assign to that meta, moving into its round). Both are scoped to the caller's workspace.
      let roundId = undefined;
      // Its feeders (and theirs), which move with it to another round.
      let feeders: string[] = [];
      if (input.parentPuzzleId !== undefined && input.parentPuzzleId !== null) {
        if (input.parentPuzzleId === puzzle.id) {
          throw new ORPCError("BAD_REQUEST", {message: m.core_server_puzzle_own_parent()});
        }
        const [targetRound, workspacePuzzles] = await Promise.all([
          db
            .select({id: schema.round.id})
            .from(schema.round)
            .where(
              and(
                eq(schema.round.id, input.parentPuzzleId),
                eq(schema.round.workspaceId, workspaceId)
              )
            )
            .get(),
          db
            .select({
              id: schema.puzzle.id,
              roundId: schema.puzzle.roundId,
              parentPuzzleId: schema.puzzle.parentPuzzleId,
              isMetaPuzzle: schema.puzzle.isMetaPuzzle,
            })
            .from(schema.puzzle)
            .innerJoin(schema.round, eq(schema.puzzle.roundId, schema.round.id))
            .where(eq(schema.round.workspaceId, workspaceId)),
        ]);
        const byId = new Map(workspacePuzzles.map(p => [p.id, p]));
        const targetParent = byId.get(input.parentPuzzleId);
        if (targetRound) {
          roundId = targetRound.id;
          input.parentPuzzleId = null;
        } else if (targetParent) {
          // Only a meta takes feeders, and not one that feeds this puzzle (that would make a loop
          // that hides both from the board).
          if (!targetParent.isMetaPuzzle) {
            throw new ORPCError("BAD_REQUEST", {message: m.core_server_puzzle_feed_meta_only()});
          }
          if (isWithin(id => byId.get(id)?.parentPuzzleId, targetParent.id, puzzle.id)) {
            throw new ORPCError("BAD_REQUEST", {message: m.core_server_puzzle_meta_cycle()});
          }
          roundId = targetParent.roundId;
        } else {
          throw new ORPCError("NOT_FOUND", {
            message: m.core_server_puzzle_round_or_parent_not_found(),
          });
        }
        // Not when it stops being a meta: then it lets go of them, and they stay put (below).
        if (roundId !== puzzle.roundId && input.isMetaPuzzle !== false) {
          feeders = feedersUnder(workspacePuzzles, puzzle.id);
        }
      }

      const activityLogWrites: Promise<void>[] = [];
      if (input.answer !== undefined && input.answer !== "" && input.answer !== puzzle.answer) {
        activityLogWrites.push(
          context.activityLog.createPuzzle({
            subType: "updateAnswer",
            puzzleId: puzzle.id,
            puzzleName: puzzle.name,
            workspaceId,
            field: input.answer ?? "",
          })
        );
      }
      if (input.status !== undefined && input.status !== puzzle.status) {
        activityLogWrites.push(
          context.activityLog.createPuzzle({
            subType: "updateStatus",
            puzzleId: puzzle.id,
            puzzleName: puzzle.name,
            workspaceId,
            field: input.status ?? "None",
          })
        );

        const inputSolved = input.status === "solved" || input.status === "backsolved";
        const puzzleSolved = puzzle.status === "solved" || puzzle.status === "backsolved";
        // Anyone who starred it hears about other status changes (everyone hears about solves).
        if (!inputSolved) {
          waitUntil(
            context.notification.favorite(workspaceId, {
              puzzleId: puzzle.id,
              puzzleName: input.name ?? puzzle.name,
              by: {id: context.session.user.id, name: context.session.user.name},
              change: {kind: "status", status: input.status},
            })
          );
        }
        if (inputSolved && inputSolved !== puzzleSolved) {
          waitUntil(
            context.notification.broadcast(workspaceId, {
              type: "solved",
              message: m.core_server_puzzle_solved({name: puzzle.name}),
              puzzleId: puzzle.id,
              puzzleName: input.name ?? puzzle.name,
              answer: (input.answer ?? puzzle.answer) || null,
              isMeta: input.isMetaPuzzle ?? puzzle.isMetaPuzzle,
              by: {id: context.session.user.id, name: context.session.user.name},
            })
          );
          trackServerEvent("puzzle_solved", {
            distinctId: context.session.user.id,
            workspaceId,
            properties: {
              puzzleId: puzzle.id,
              status: input.status,
              isMeta: input.isMetaPuzzle ?? puzzle.isMetaPuzzle,
            },
          });
        }
      }
      if (input.importance !== undefined && input.importance !== puzzle.importance) {
        activityLogWrites.push(
          context.activityLog.createPuzzle({
            subType: "updateImportance",
            puzzleId: puzzle.id,
            puzzleName: puzzle.name,
            workspaceId,
            field: input.importance ?? "normal",
          })
        );
      }
      await Promise.all(activityLogWrites);

      let commentUpdatedAt = undefined;
      let commentUpdatedBy = undefined;
      if (input.comment !== undefined) {
        commentUpdatedAt = new Date();
        commentUpdatedBy = context.session.user.name;
      }
      // A meta that stops being one lets go of its feeders: they stay in its round, unassigned,
      // instead of pointing at a puzzle the board doesn't show feeders under.
      if (input.isMetaPuzzle === false && puzzle.isMetaPuzzle) {
        await db
          .update(schema.puzzle)
          .set({parentPuzzleId: null})
          .where(eq(schema.puzzle.parentPuzzleId, puzzle.id));
      }
      await db.batch([
        db
          .update(schema.puzzle)
          .set({
            roundId,
            parentPuzzleId: input.parentPuzzleId,
            name: input.name,
            answer: input.answer,
            status: input.status,
            importance: input.importance,
            link: input.link,
            comment: input.comment,
            commentUpdatedAt,
            commentUpdatedBy,
            isMetaPuzzle: input.isMetaPuzzle,
            tags: input.tags,
            answerCount: input.answerCount,
          })
          .where(eq(schema.puzzle.id, input.id)),
        ...moveToRound(feeders, roundId),
      ]);
      await invalidateWorkspace(workspaceId);
      // Discord channels only depend on round membership, name, status, importance (Obsolete
      // closes the channel) and meta-ness: skip the sync (which re-reads every round and puzzle)
      // for comment/tag/link/answer-only edits.
      const affectsDiscord =
        (roundId !== undefined && roundId !== puzzle.roundId) ||
        (input.name !== undefined && input.name !== puzzle.name) ||
        (input.status !== undefined && input.status !== puzzle.status) ||
        (input.importance !== undefined && input.importance !== puzzle.importance) ||
        (input.isMetaPuzzle !== undefined && input.isMetaPuzzle !== puzzle.isMetaPuzzle);
      if (affectsDiscord) waitUntil(context.discord.sync(workspaceId));
    }),

  /// Moves a puzzle on the blackboard: into a round (a meta to the round's metas, any other puzzle
  /// to its unassigned puzzles) or onto a meta as a feeder (into the meta's round), at `place`
  /// among its new siblings.
  move: procedure
    .input(
      z.object({
        workspaceSlug: z.string(),
        id: z.string(),
        to: z.union([z.object({roundId: z.string()}), z.object({metaId: z.string()})]),
        place: placeSchema,
      })
    )
    .use(preauthorize)
    .handler(async ({context, input}) => {
      const workspaceId = context.workspace.id;
      // Every puzzle in the workspace (id, parent, kind): enough to check the move and find siblings.
      const puzzles = await db
        .select({
          id: schema.puzzle.id,
          roundId: schema.puzzle.roundId,
          parentPuzzleId: schema.puzzle.parentPuzzleId,
          isMetaPuzzle: schema.puzzle.isMetaPuzzle,
          position: schema.puzzle.position,
          createdAt: schema.puzzle.createdAt,
        })
        .from(schema.puzzle)
        .innerJoin(schema.round, eq(schema.puzzle.roundId, schema.round.id))
        .where(eq(schema.round.workspaceId, workspaceId));
      const byId = new Map(puzzles.map(p => [p.id, p]));
      const puzzle = byId.get(input.id);
      if (!puzzle) throw new ORPCError("NOT_FOUND");

      let roundId: string;
      let parentPuzzleId: string | null;
      if ("metaId" in input.to) {
        const meta = byId.get(input.to.metaId);
        if (!meta?.isMetaPuzzle)
          throw new ORPCError("NOT_FOUND", {message: m.core_server_puzzle_meta_not_found()});
        // Not onto itself or anything feeding it (that would make a loop).
        if (isWithin(id => byId.get(id)?.parentPuzzleId, meta.id, puzzle.id)) {
          throw new ORPCError("BAD_REQUEST", {message: m.core_server_puzzle_meta_cycle()});
        }
        roundId = meta.roundId;
        parentPuzzleId = meta.id;
      } else {
        const round = await db
          .select({id: schema.round.id})
          .from(schema.round)
          .where(
            and(eq(schema.round.id, input.to.roundId), eq(schema.round.workspaceId, workspaceId))
          )
          .get();
        if (!round)
          throw new ORPCError("NOT_FOUND", {message: m.core_server_puzzle_round_not_found()});
        roundId = round.id;
        parentPuzzleId = null;
      }
      const siblings = puzzles.filter(p =>
        parentPuzzleId !== null
          ? p.parentPuzzleId === parentPuzzleId
          : p.parentPuzzleId === null &&
            p.roundId === roundId &&
            p.isMetaPuzzle === puzzle.isMetaPuzzle
      );
      const positions = placeAmong(siblings, puzzle.id, input.place);
      // A meta's feeders (and theirs) go with it to another round.
      const feeders = roundId === puzzle.roundId ? [] : feedersUnder(puzzles, puzzle.id);

      await db.batch([
        db
          .update(schema.puzzle)
          .set({roundId, parentPuzzleId, position: positions.get(puzzle.id)})
          .where(eq(schema.puzzle.id, puzzle.id)),
        ...[...positions]
          .filter(([id]) => id !== puzzle.id)
          .map(([id, position]) =>
            db.update(schema.puzzle).set({position}).where(eq(schema.puzzle.id, id))
          ),
        ...moveToRound(feeders, roundId),
      ]);
      await invalidateWorkspace(workspaceId);
      // Discord channels are grouped by round.
      if (roundId !== puzzle.roundId) waitUntil(context.discord.sync(workspaceId));
    }),

  /** Tries again to make a puzzle's Google file, after it failed. */
  retrySheet: procedure
    .input(z.object({workspaceSlug: z.string(), id: z.string()}))
    .use(preauthorize)
    .handler(async ({context, input}) => {
      if (!(await isPuzzleInWorkspace(input.id, context.workspace.id))) {
        throw new ORPCError("NOT_FOUND");
      }
      // Only a failed job, so a double click or two people retrying start one workflow.
      const retried = await db
        .update(schema.puzzle)
        .set({
          googleFileJob: sql`json_set(json_remove(${schema.puzzle.googleFileJob}, '$.detail'), '$.status', 'creating')`,
        })
        .where(
          and(
            eq(schema.puzzle.id, input.id),
            sql`json_extract(${schema.puzzle.googleFileJob}, '$.status') = 'failed'`
          )
        )
        .returning({id: schema.puzzle.id});
      if (retried.length === 0) return;
      await invalidateWorkspace(context.workspace.id);
      waitUntil(startPuzzleSheet(input.id));
    }),

  delete: procedure
    .input(z.object({workspaceSlug: z.string(), id: z.string()}))
    .use(preauthorize)
    .handler(async ({context, input}) => {
      const puzzle = await db
        .select({
          id: schema.puzzle.id,
          name: schema.puzzle.name,
          round: {workspaceId: schema.round.workspaceId},
          googleSpreadsheetId: schema.puzzle.googleSpreadsheetId,
        })
        .from(schema.puzzle)
        .where(
          and(eq(schema.puzzle.id, input.id), eq(schema.round.workspaceId, context.workspace.id))
        )
        .innerJoin(schema.round, eq(schema.puzzle.roundId, schema.round.id))
        .get();
      if (!puzzle) throw new ORPCError("NOT_FOUND");
      await context.activityLog.createPuzzle({
        subType: "delete",
        puzzleId: puzzle.id,
        puzzleName: puzzle.name,
        workspaceId: puzzle.round.workspaceId,
      });

      // Recorded in the same batch, so its chat, whiteboard, sheet, images and Google file are
      // always cleaned up (src/server/puzzle-cleanup.ts), off the response path.
      await db.batch([
        recordDeletedPuzzle({...puzzle, workspaceId: puzzle.round.workspaceId}),
        db.delete(schema.puzzle).where(eq(schema.puzzle.id, input.id)),
      ]);
      waitUntil(startPuzzleCleanup([puzzle.id]));
      await invalidateWorkspace(puzzle.round.workspaceId);
      waitUntil(context.discord.sync(puzzle.round.workspaceId));
    }),
  get: procedure
    .input(z.object({workspaceSlug: z.string(), puzzleId: z.string()}))
    .use(preauthorize)
    .handler(async ({context, input}) => {
      const [puzzle] = await db
        .select({name: schema.puzzle.name})
        .from(schema.puzzle)
        .innerJoin(schema.round, eq(schema.puzzle.roundId, schema.round.id))
        .where(
          and(
            eq(schema.puzzle.id, input.puzzleId),
            eq(schema.round.workspaceId, context.workspace.id)
          )
        );
      if (!puzzle) throw new ORPCError("NOT_FOUND");
      return puzzle;
    }),

  /**
   * Adds time you were active on a puzzle (its page in the focused tab, not idle), sent by the page
   * in small batches, with the hour of day where you are. A batch can't claim more time than has
   * passed since the previous one (plus slack), so these stay honest-ish stats.
   */
  recordTime: procedure
    .input(
      z.object({
        workspaceSlug: z.string(),
        puzzleId: z.string(),
        seconds: z.number().int().min(1).max(MAX_TIME_BATCH_SECONDS),
        /** The hour of day (0–23) in the solver's own time zone. */
        localHour: z.number().int().min(0).max(23),
      })
    )
    .use(preauthorize)
    .handler(async ({context, input}) => {
      if (!(await isPuzzleInWorkspace(input.puzzleId, context.workspace.id))) {
        throw new ORPCError("NOT_FOUND");
      }
      const {seconds, updatedAt} = schema.puzzleTime;
      await db
        .insert(schema.puzzleTime)
        .values({
          userId: context.session.user.id,
          puzzleId: input.puzzleId,
          workspaceId: context.workspace.id,
          hour: Math.floor(Date.now() / HOUR_MS),
          localHour: input.localHour,
          seconds: input.seconds,
        })
        .onConflictDoUpdate({
          target: [schema.puzzleTime.userId, schema.puzzleTime.puzzleId, schema.puzzleTime.hour],
          set: {
            seconds: sql`${seconds} + min(excluded.seconds, (cast(unixepoch('subsecond') * 1000 as integer) - ${updatedAt}) / 1000 + 10)`,
            updatedAt: new Date(),
          },
        });
    }),

  /** Your time on each puzzle in the workspace (most first). */
  myTimes: procedure
    .input(z.object({workspaceSlug: z.string()}))
    .use(preauthorize)
    .handler(async ({context}) => {
      const seconds = sql<number>`cast(sum(${schema.puzzleTime.seconds}) as integer)`;
      return db
        .select({puzzleId: schema.puzzleTime.puzzleId, seconds})
        .from(schema.puzzleTime)
        .where(
          and(
            eq(schema.puzzleTime.workspaceId, context.workspace.id),
            eq(schema.puzzleTime.userId, context.session.user.id)
          )
        )
        .groupBy(schema.puzzleTime.puzzleId)
        .orderBy(desc(seconds));
    }),

  /** Marks (or unmarks) yourself as having helped solve a puzzle: the team's honor code. */
  setContributor: procedure
    .input(
      z.object({
        workspaceSlug: z.string(),
        puzzleId: z.string(),
        /** Always you: nobody marks someone else (it's in the input for the optimistic update). */
        userId: z.string(),
        contributed: z.boolean(),
      })
    )
    .use(preauthorize)
    .handler(async ({context, input}) => {
      if (input.userId !== context.session.user.id) throw new ORPCError("FORBIDDEN");
      if (!(await isPuzzleInWorkspace(input.puzzleId, context.workspace.id))) {
        throw new ORPCError("NOT_FOUND");
      }
      const userId = context.session.user.id;
      if (input.contributed) {
        await db
          .insert(schema.puzzleContributor)
          .values({puzzleId: input.puzzleId, userId})
          .onConflictDoNothing();
      } else {
        await db
          .delete(schema.puzzleContributor)
          .where(
            and(
              eq(schema.puzzleContributor.puzzleId, input.puzzleId),
              eq(schema.puzzleContributor.userId, userId)
            )
          );
      }
      await invalidateWorkspace(context.workspace.id);
    }),

  /**
   * Calls a swarm on a puzzle (#144): everyone in the workspace gets a notification asking them to
   * help, which stays up until dismissed and opens the puzzle. Owners only.
   */
  callSwarm: procedure
    .input(
      z.object({
        workspaceSlug: z.string(),
        id: z.string(),
        message: z.string().trim().max(SWARM_MESSAGE_MAX),
      })
    )
    .use(preauthorize)
    .use(requireOwner)
    .handler(async ({context, input}) => {
      const puzzle = await db
        .select({id: schema.puzzle.id, name: schema.puzzle.name})
        .from(schema.puzzle)
        .innerJoin(schema.round, eq(schema.puzzle.roundId, schema.round.id))
        .where(
          and(eq(schema.puzzle.id, input.id), eq(schema.round.workspaceId, context.workspace.id))
        )
        .get();
      if (!puzzle) throw new ORPCError("NOT_FOUND");
      await context.notification.broadcast(context.workspace.id, {
        type: "swarm",
        puzzleId: puzzle.id,
        puzzleName: puzzle.name,
        message: input.message,
        from: {id: context.session.user.id, name: context.session.user.name},
      });
      trackServerEvent("swarm_called", {
        distinctId: context.session.user.id,
        workspaceId: context.workspace.id,
      });
    }),
};
