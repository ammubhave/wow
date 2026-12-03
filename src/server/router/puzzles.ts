import {ORPCError} from "@orpc/server";
import {waitUntil} from "cloudflare:workers";
import {and, desc, eq, isNull, notExists, sql} from "drizzle-orm";
import type {SQLiteColumn} from "drizzle-orm/sqlite-core";
import {v7 as uuid7} from "uuid";
import {z} from "zod";

import {joinAnswers, solvedByAnswer, withAddedAnswer} from "@/lib/answers";
import {isWithin, placeAmong, placeSchema} from "@/lib/board-order";
import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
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

// Who feeds which meta, and which round each is in, is checked against the board as it was read,
// but someone else may change it before the write lands: two people making two metas feed each
// other (a loop, hiding both from the board), a puzzle assigned to a meta just as it stops being
// one, or a feeder added just as its meta moves round (left behind in the old round). D1 runs each
// batch whole, one after another, so these parts of the write check and follow the board as it is
// when the batch runs instead (raw SQL: the subqueries need their own name for the puzzle table).

/** Whether `metaId` is a meta, and `id` isn't it or a meta it feeds into (a loop), right now. */
const canFeed = (id: string, metaId: string) => sql`
  exists (select 1 from puzzle m where m.id = ${metaId} and m.isMetaPuzzle = 1)
  and ${id} not in (
    with recursive up(id) as (
      select ${metaId}
      union select q.parentPuzzleId from puzzle q join up on q.id = up.id
      where q.parentPuzzleId is not null
    )
    select id from up
  )`;

/** Meta `metaId`'s round, right now. */
const roundOf = (metaId: string) =>
  sql<string>`(select m.roundId from puzzle m where m.id = ${metaId})`;

/**
 * Moves everything under puzzle `id` (its feeders, theirs, ...) to its round, as it is when this
 * runs: feeders go wherever their meta goes, including one assigned while it moved.
 */
const feedersFollow = (id: string) =>
  db
    .update(schema.puzzle)
    .set({roundId: roundOf(id)})
    .where(
      and(
        sql`${schema.puzzle.id} in (
          with recursive under(id) as (
            select q.id from puzzle q where q.parentPuzzleId = ${id}
            union select q.id from puzzle q join under on q.parentPuzzleId = under.id
          )
          select id from under
        )`,
        // Only the ones not there already (most moves stay in the round: nothing to write).
        sql`${schema.puzzle.roundId} <> ${roundOf(id)}`
      )
    );

/**
 * A puzzle that isn't a meta (any more) lets go of its feeders: they stay in its round, unassigned,
 * instead of pointing at a puzzle the board doesn't show feeders under. Checked when it runs, so
 * a feeder assigned just before it stopped being a meta is let go too.
 */
const releaseFeeders = (id: string) =>
  db
    .update(schema.puzzle)
    .set({parentPuzzleId: null})
    .where(
      and(
        eq(schema.puzzle.parentPuzzleId, id),
        sql`(select m.isMetaPuzzle from puzzle m where m.id = ${id}) = 0`
      )
    );

/** Why a write onto meta `metaId` didn't happen: it stopped being a meta, or it'd make a loop. */
async function refusedFeeding(metaId: string): Promise<never> {
  const meta = await db
    .select({isMetaPuzzle: schema.puzzle.isMetaPuzzle})
    .from(schema.puzzle)
    .where(eq(schema.puzzle.id, metaId))
    .get();
  if (!meta) throw new ORPCError("NOT_FOUND", {message: m.core_server_puzzle_meta_not_found()});
  throw new ORPCError("BAD_REQUEST", {
    message: meta.isMetaPuzzle
      ? m.core_server_puzzle_meta_cycle()
      : m.core_server_puzzle_feed_meta_only(),
  });
}

/**
 * Positions putting puzzle `moved` last among its siblings at its new place (a meta's feeders, or
 * the round's metas or unassigned puzzles), like `move` with `{end: true}`.
 */
function placeAtEnd(
  puzzles: {
    id: string;
    roundId: string;
    parentPuzzleId: string | null;
    isMetaPuzzle: boolean;
    position: string | null;
    createdAt: Date;
  }[],
  moved: {id: string; roundId: string; parentPuzzleId: string | null; isMetaPuzzle: boolean}
) {
  const siblings = puzzles.filter(p =>
    moved.parentPuzzleId !== null
      ? p.parentPuzzleId === moved.parentPuzzleId
      : p.parentPuzzleId === null &&
        p.roundId === moved.roundId &&
        p.isMetaPuzzle === moved.isMetaPuzzle
  );
  return placeAmong(siblings, moved.id, {end: true});
}

/** Where `column` still holds `value` (null included). */
const stillIs = (column: SQLiteColumn, value: string | null) =>
  value === null ? isNull(column) : eq(column, value);

/** How many times `update` tries, when teammates' edits keep landing between its read and write. */
const UPDATE_ATTEMPTS = 5;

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
      const metaId = "parentPuzzleId" in input ? input.parentPuzzleId : null;
      const values = {
        id: input.id ?? uuid7(),
        name: input.name,
        tags: input.tags,
        link,
        isMetaPuzzle: input.type === "meta-puzzle",
        parentPuzzleId: metaId,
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
      // A feeder goes onto its meta only if it's still one, into its round as it is then (as
      // `update` and `move` do), not the round it was in when read above.
      const puzzle = await db
        .insert(schema.puzzle)
        .select(
          db
            .select({
              id: literal(values.id, "id"),
              name: literal(values.name, "name"),
              tags: literal(JSON.stringify(values.tags), "tags"),
              link: literal(link, "link"),
              roundId: sql<string>`${schema.round.id}`.as("roundId"),
              isMetaPuzzle: literal(values.isMetaPuzzle ? 1 : 0, "isMetaPuzzle"),
              parentPuzzleId: literal(values.parentPuzzleId, "parentPuzzleId"),
              importance: literal(values.importance, "importance"),
              googleFileJob: literal(
                values.googleFileJob ? JSON.stringify(values.googleFileJob) : null,
                "googleFileJob"
              ),
            })
            .from(schema.round)
            .where(
              and(
                eq(schema.round.id, metaId === null ? roundId : roundOf(metaId)),
                metaId === null ? undefined : canFeed(values.id, metaId),
                link ? notExists(sameLink) : undefined
              )
            )
        )
        .returning()
        .then(rows => rows[0]);
      if (!puzzle) {
        if (metaId !== null) {
          const meta = await db
            .select({isMetaPuzzle: schema.puzzle.isMetaPuzzle})
            .from(schema.puzzle)
            .where(eq(schema.puzzle.id, metaId))
            .get();
          if (!meta) {
            throw new ORPCError("NOT_FOUND", {message: m.core_server_puzzle_meta_not_found()});
          }
          if (!meta.isMetaPuzzle) {
            throw new ORPCError("BAD_REQUEST", {message: m.core_server_puzzle_feed_meta_only()});
          }
        }
        // Not the meta, so the link, or the round was deleted meanwhile.
        if (!link) {
          throw new ORPCError("NOT_FOUND", {message: m.core_server_puzzle_round_not_found()});
        }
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
        // One per line (several answers), stored as `joinAnswers` keeps them: trimmed, uppercased,
        // and nothing but spaces is no answer.
        answer: z
          .string()
          .max(ANSWER_MAX)
          .transform(v => joinAnswers(v.split("\n")))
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
        /**
         * A correct guess, added to its answers as they are when this runs (`withAddedAnswer`),
         * marking it solved once all are in. Takes the place of `answer` and `status`.
         */
        addAnswer: z.string().trim().min(1).max(ANSWER_MAX).optional(),
      })
    )
    .use(preauthorize)
    .handler(async ({context, input}) => {
      const workspaceId = context.workspace.id;
      const read = () =>
        db
          .select({
            id: schema.puzzle.id,
            name: schema.puzzle.name,
            answer: schema.puzzle.answer,
            answerCount: schema.puzzle.answerCount,
            status: schema.puzzle.status,
            importance: schema.puzzle.importance,
            roundId: schema.puzzle.roundId,
            parentPuzzleId: schema.puzzle.parentPuzzleId,
            isMetaPuzzle: schema.puzzle.isMetaPuzzle,
          })
          .from(schema.puzzle)
          .innerJoin(schema.round, eq(schema.puzzle.roundId, schema.round.id))
          .where(and(eq(schema.puzzle.id, input.id), eq(schema.round.workspaceId, workspaceId)))
          .get();
      let puzzle = await read();
      if (!puzzle) throw new ORPCError("NOT_FOUND");

      // `parentPuzzleId` is either a round id (move to that round, unassigned) or a puzzle id
      // (assign to that meta, moving into its round). Both are scoped to the caller's workspace.
      let roundId = undefined;
      // Its new position, and its new siblings' (when it moves to another round or meta).
      let positions = new Map<string, string>();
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
              position: schema.puzzle.position,
              createdAt: schema.puzzle.createdAt,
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
        // Moved somewhere else: last among its new siblings (as `move` with `{end: true}`), not
        // at its old position there.
        if (roundId !== puzzle.roundId || input.parentPuzzleId !== puzzle.parentPuzzleId) {
          positions = placeAtEnd(workspacePuzzles, {
            id: puzzle.id,
            roundId,
            parentPuzzleId: input.parentPuzzleId,
            isMetaPuzzle: input.isMetaPuzzle ?? puzzle.isMetaPuzzle,
          });
        }
      }

      let commentUpdatedAt = undefined;
      let commentUpdatedBy = undefined;
      if (input.comment !== undefined) {
        commentUpdatedAt = new Date();
        commentUpdatedBy = context.session.user.name;
      }
      // Onto a meta: only if it still is one, without making a loop, into its round as it is then.
      const metaId = roundId === undefined ? null : (input.parentPuzzleId ?? null);

      // The write only happens if the answer and status are still what was read, else it's read
      // again: what's logged and announced (a solve!) is the change this write made, so two people
      // marking it solved at once announce it once, and a correct guess (`addAnswer`) adds to the
      // answers as they are, so two called in at once both stay.
      let answer: string | null | undefined;
      let status: string | null | undefined;
      for (let attempt = 1; ; attempt++) {
        answer = input.answer;
        status = input.status;
        if (input.addAnswer !== undefined) {
          // Takes the place of `answer` and `status`.
          answer = withAddedAnswer(puzzle.answer, input.addAnswer, puzzle.answerCount);
          const solved = solvedByAnswer(answer, puzzle);
          status = "status" in solved ? solved.status : undefined;
        }
        // oxlint-disable-next-line no-await-in-loop -- each try writes over what the last one read.
        const [written] = await db.batch([
          db
            .update(schema.puzzle)
            .set({
              roundId: metaId === null ? roundId : roundOf(metaId),
              parentPuzzleId: input.parentPuzzleId,
              name: input.name,
              answer,
              status,
              importance: input.importance,
              link: input.link,
              comment: input.comment,
              commentUpdatedAt,
              commentUpdatedBy,
              isMetaPuzzle: input.isMetaPuzzle,
              tags: input.tags,
              answerCount: input.answerCount,
              position: positions.get(puzzle.id),
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(schema.puzzle.id, input.id),
                stillIs(schema.puzzle.answer, puzzle.answer),
                stillIs(schema.puzzle.status, puzzle.status),
                metaId === null ? undefined : canFeed(input.id, metaId)
              )
            )
            .returning({id: schema.puzzle.id}),
          // After the write above, which may have just made it stop being a meta.
          ...(input.isMetaPuzzle === false ? [releaseFeeders(puzzle.id)] : []),
          ...[...positions]
            .filter(([id]) => id !== input.id)
            .map(([id, position]) =>
              db.update(schema.puzzle).set({position}).where(eq(schema.puzzle.id, id))
            ),
          ...(roundId === undefined ? [] : [feedersFollow(input.id)]),
        ]);
        if (written.length > 0) break;
        // oxlint-disable-next-line no-await-in-loop -- as above.
        const now = await read();
        if (!now) throw new ORPCError("NOT_FOUND");
        if (now.answer === puzzle.answer && now.status === puzzle.status) {
          // Not a teammate's edit, so the meta check.
          // oxlint-disable-next-line no-await-in-loop -- it throws, ending the loop.
          if (metaId !== null) await refusedFeeding(metaId);
          throw new ORPCError("CONFLICT");
        }
        // A typed answer replaces the one its sender saw: written over a teammate's answer (or a
        // correct guess) that landed meanwhile, it would wipe that out without anyone seeing it.
        if (
          input.addAnswer === undefined &&
          input.answer !== undefined &&
          now.answer !== puzzle.answer &&
          now.answer !== input.answer
        ) {
          throw new ORPCError("CONFLICT", {message: m.core_server_puzzle_answer_changed()});
        }
        if (attempt >= UPDATE_ATTEMPTS) throw new ORPCError("CONFLICT");
        puzzle = now;
      }

      // Written: what it changed, from `puzzle` as read for the write that went through.
      const activityLogWrites: Promise<void>[] = [];
      if (answer !== undefined && answer !== null && answer !== puzzle.answer) {
        activityLogWrites.push(
          context.activityLog.createPuzzle({
            subType: "updateAnswer",
            puzzleId: puzzle.id,
            puzzleName: puzzle.name,
            workspaceId,
            field: answer,
          })
        );
      }
      if (status !== undefined && status !== puzzle.status) {
        activityLogWrites.push(
          context.activityLog.createPuzzle({
            subType: "updateStatus",
            puzzleId: puzzle.id,
            puzzleName: puzzle.name,
            workspaceId,
            field: status ?? "None",
          })
        );

        const inputSolved = status === "solved" || status === "backsolved";
        const puzzleSolved = puzzle.status === "solved" || puzzle.status === "backsolved";
        // Anyone who starred it hears about other status changes (everyone hears about solves).
        if (!inputSolved) {
          waitUntil(
            context.notification.favorite(workspaceId, {
              puzzleId: puzzle.id,
              puzzleName: input.name ?? puzzle.name,
              by: {id: context.session.user.id, name: context.session.user.name},
              change: {kind: "status", status},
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
              answer: (answer === undefined ? puzzle.answer : answer) || null,
              isMeta: input.isMetaPuzzle ?? puzzle.isMetaPuzzle,
              by: {id: context.session.user.id, name: context.session.user.name},
            })
          );
          trackServerEvent("puzzle_solved", {
            distinctId: context.session.user.id,
            workspaceId,
            properties: {
              puzzleId: puzzle.id,
              status,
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
      await invalidateWorkspace(workspaceId);
      // Discord channels only depend on round membership, name, status, importance (Obsolete
      // closes the channel) and meta-ness: skip the sync (which re-reads every round and puzzle)
      // for comment/tag/link/answer-only edits.
      const affectsDiscord =
        (roundId !== undefined && roundId !== puzzle.roundId) ||
        (input.name !== undefined && input.name !== puzzle.name) ||
        (status !== undefined && status !== puzzle.status) ||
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

      // Onto a meta: only if it still is one, without making a loop, into its round as it is then.
      const [written] = await db.batch([
        db
          .update(schema.puzzle)
          .set({
            roundId: parentPuzzleId === null ? roundId : roundOf(parentPuzzleId),
            parentPuzzleId,
            position: positions.get(puzzle.id),
          })
          .where(
            parentPuzzleId === null
              ? eq(schema.puzzle.id, puzzle.id)
              : and(eq(schema.puzzle.id, puzzle.id), canFeed(puzzle.id, parentPuzzleId))
          )
          .returning({id: schema.puzzle.id}),
        ...[...positions]
          .filter(([id]) => id !== puzzle.id)
          .map(([id, position]) =>
            db.update(schema.puzzle).set({position}).where(eq(schema.puzzle.id, id))
          ),
        // A meta's feeders (and theirs) go with it to another round.
        feedersFollow(puzzle.id),
      ]);
      if (written.length === 0 && parentPuzzleId !== null) await refusedFeeding(parentPuzzleId);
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
          // Still marked as fallen back (jobs that failed before the mark existed get it too): the
          // team keeps the built-in sheet while Google tries again, and after (see puzzle-sheet.ts).
          googleFileJob: sql`json_set(json_remove(${schema.puzzle.googleFileJob}, '$.detail'), '$.status', 'creating', '$.builtInFallback', json('true'))`,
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

      // Recorded in the same batch, so its chat, whiteboard, sheet, images and Google file are
      // always cleaned up (src/server/puzzle-cleanup.ts), off the response path. Two people
      // deleting it at once: the second finds it already recorded, and deletes nothing.
      const [, deleted] = await db.batch([
        recordDeletedPuzzle({
          ...puzzle,
          workspaceId: puzzle.round.workspaceId,
        }).onConflictDoNothing(),
        db
          .delete(schema.puzzle)
          .where(eq(schema.puzzle.id, input.id))
          .returning({id: schema.puzzle.id}),
      ]);
      // Only whoever actually deleted it logs it (once). Its id is gone by now, as it would be
      // from an entry written before (ON DELETE SET NULL).
      if (deleted.length === 0) return;
      await context.activityLog.createPuzzle({
        subType: "delete",
        puzzleId: null,
        puzzleName: puzzle.name,
        workspaceId: puzzle.round.workspaceId,
      });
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
