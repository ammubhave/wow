/**
 * Optimistic mutations for workspace data.
 *
 * The workspace room's websocket is the source of truth: each broadcast is written into the
 * TanStack Query cache (`workspaceQueryOptions`). Mutations here never touch that cache. Instead
 * each one carries a pure `meta.optimistic` recipe, and `WorkspaceProvider` renders
 * `recipes(pending mutations)(server state)` — TanStack Query's "optimistic updates via the UI"
 * (https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates), applied
 * across every component through `useMutationState`. This means:
 *  - every view (board, sidebar, filters, puzzle page) sees a change the instant it's made;
 *  - concurrent edits stack in order, and a broadcast arriving mid-flight can't clobber them;
 *  - a failed mutation simply stops being pending, so it rolls back by itself.
 *
 * A mutation stays pending (keeping its overlay) until the broadcast that includes it has arrived,
 * so a value never flickers back between the HTTP response and the websocket message. Recipes must
 * therefore be idempotent: applied to a state that already contains the change, they return it
 * unchanged (e.g. a create only inserts when the id is absent).
 */
import {
  hashKey,
  type MutationFunctionContext,
  type QueryClient,
  queryOptions,
  replaceEqualDeep,
} from "@tanstack/react-query";
import {toast} from "sonner";
import {v7 as uuid7} from "uuid";

import {joinAnswers, solvedByAnswer, withAddedAnswer} from "@/lib/answers";
import {feedersUnder, isWithin, placeAmong} from "@/lib/board-order";
import {client as rpcClient, orpc} from "@/lib/orpc";
import {applyTagChanges} from "@/lib/tag-changes";
import {socketStates} from "@/lib/workspace-socket";
import {m} from "@/paraglide/messages";
import type {WorkspaceRoomWireState} from "@/server/do/workspace";
import type {RouterInputs} from "@/server/router";

type Wire = WorkspaceRoomWireState;
type WireRound = Wire["rounds"][number];
type WirePuzzle = WireRound["puzzles"][number];
type Recipe<TInput> = (wire: Wire, input: TInput) => Wire;

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: {
      /** Applied on top of the workspace room state while the mutation is pending. */
      optimistic?: Recipe<never>;
      /** Skip the global invalidate-everything after success (see src/router.tsx). */
      invalidates?: false;
    };
  }
}

/**
 * The workspace room state. Fetched once (the route loader prefetches it during SSR); after that the
 * websocket in `WorkspaceProvider` keeps it current, so it never goes stale or refetches.
 */
export function workspaceQueryOptions(workspaceSlug: string) {
  return queryOptions<Wire>({
    queryKey: ["workspace", workspaceSlug],
    // Once the socket is delivering, its state is the truth: a refetch (say, after another
    // mutation invalidates every query) returns it rather than racing it with an older copy.
    queryFn: async () =>
      socketStates.get(workspaceSlug) ?? (await rpcClient.workspaces.state({workspaceSlug})),
    staleTime: Infinity,
  });
}

/** Folds the pending optimistic mutations, in the order they were made, over the server state. */
export function applyOptimistic(
  wire: Wire,
  pending: readonly {apply: Recipe<never>; variables: unknown}[]
) {
  return pending.reduce(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each recipe was registered with its own mutation's input type, and `variables` is that mutation's input.
    (state, {apply, variables}) => (apply as Recipe<unknown>)(state, variables),
    wire
  );
}

/** Resolves once applying `apply` to the cached server state is a no-op, or after `timeoutMs`. */
function untilBroadcast<TInput extends {workspaceSlug: string}>(
  client: QueryClient,
  input: TInput,
  apply: Recipe<TInput>,
  timeoutMs = 5000
) {
  const {queryKey} = workspaceQueryOptions(input.workspaceSlug);
  const isConfirmed = () => {
    const wire = client.getQueryData(queryKey);
    return !wire || replaceEqualDeep(wire, apply(wire, input)) === wire;
  };
  if (isConfirmed()) return Promise.resolve();
  return new Promise<void>(resolve => {
    const hash = hashKey(queryKey);
    const done = () => {
      unsubscribe();
      clearTimeout(timer);
      resolve();
    };
    const unsubscribe = client.getQueryCache().subscribe(event => {
      if (event.type === "updated" && event.query.queryHash === hash && isConfirmed()) done();
    });
    // Someone else may have changed the same thing meanwhile; then stop overriding it.
    const timer = setTimeout(done, timeoutMs);
  });
}

function optimistic<TInput extends {workspaceSlug: string}>(apply: Recipe<TInput>) {
  return {
    meta: {optimistic: apply as Recipe<never>, invalidates: false as const},
    onError: (error: unknown) => {
      toast.error(m.core_lib_mutation_save_failed(), {
        description: error instanceof Error ? error.message : undefined,
      });
    },
    onSettled: async (
      _data: unknown,
      error: unknown,
      input: TInput,
      _onMutateResult: unknown,
      {client}: MutationFunctionContext
    ) => {
      if (!error) await untilBroadcast(client, input, apply);
    },
  };
}

// --- Recipes -------------------------------------------------------------------------------

const mapRounds = (wire: Wire, fn: (round: WireRound) => WireRound): Wire => ({
  ...wire,
  rounds: wire.rounds.map(fn),
});

const mapPuzzles = (wire: Wire, fn: (puzzle: WirePuzzle) => WirePuzzle): Wire =>
  mapRounds(wire, round => ({...round, puzzles: round.puzzles.map(fn)}));

export const findPuzzle = (wire: Wire, id: string) =>
  wire.rounds.flatMap(round => round.puzzles).find(puzzle => puzzle.id === id);

/**
 * `wire` with these puzzles in their new versions: in place if they stay in their round, else
 * at the end of their new round. Unchanged when they already are (the recipe must be idempotent).
 */
function replacePuzzles(wire: Wire, changed: ReadonlyMap<string, WirePuzzle>): Wire {
  if (changed.size === 0) return wire;
  return mapRounds(wire, round => {
    const kept = round.puzzles.flatMap(p => {
      const next = changed.get(p.id);
      if (!next) return [p];
      return next.roundId === round.id ? [next] : [];
    });
    const arriving = [...changed.values()].filter(
      p => p.roundId === round.id && !round.puzzles.some(q => q.id === p.id)
    );
    return {...round, puzzles: [...kept, ...arriving]};
  });
}

/** Like the server: a meta's feeders (and theirs) go with it to round `roundId`. */
function feedersMovedTo(wire: Wire, metaId: string, roundId: string) {
  const all = wire.rounds.flatMap(round => round.puzzles);
  const ids = new Set(feedersUnder(all, metaId));
  return all
    .filter(p => ids.has(p.id) && p.roundId !== roundId)
    .map(p => [p.id, {...p, roundId}] as const);
}

/** Only the keys the caller actually set (`undefined` means "leave unchanged"). */
function defined<T extends object>(value: T) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fromEntries loses the key types; only entries of `value` are kept.
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export function updatePuzzle(wire: Wire, input: RouterInputs["puzzles"]["update"]): Wire {
  const {workspaceSlug: _, id, parentPuzzleId, answer, comment, addAnswer, ...fields} = input;
  const patch: Partial<WirePuzzle> = defined({
    ...fields,
    // Mirror the server's input transforms.
    answer: answer === undefined || answer === null ? answer : joinAnswers(answer.split("\n")),
    comment: comment === undefined ? undefined : comment || null,
  });
  // `parentPuzzleId` is a round id (move there, unassigned) or a meta puzzle id (move under it).
  let roundId: string | undefined;
  if (parentPuzzleId !== undefined) {
    const targetRound = parentPuzzleId && wire.rounds.find(round => round.id === parentPuzzleId);
    if (targetRound) {
      roundId = targetRound.id;
      patch.parentPuzzleId = null;
    } else {
      patch.parentPuzzleId = parentPuzzleId;
      if (parentPuzzleId) roundId = findPuzzle(wire, parentPuzzleId)?.roundId;
    }
  }
  const puzzle = findPuzzle(wire, id);
  if (!puzzle) return wire;
  // Like the server: a meta that stops being one lets go of its feeders (they stay unassigned).
  if (fields.isMetaPuzzle === false && puzzle.isMetaPuzzle) {
    wire = mapPuzzles(wire, p => (p.parentPuzzleId === id ? {...p, parentPuzzleId: null} : p));
  }
  // Like the server: a correct guess joins the answers as they are (and may mark it solved).
  if (addAnswer !== undefined) {
    const answers = withAddedAnswer(puzzle.answer, addAnswer, puzzle.answerCount);
    patch.answer = answers;
    delete patch.status;
    Object.assign(patch, solvedByAnswer(answers, puzzle));
  }
  const updated = {...puzzle, ...patch, roundId: roundId ?? puzzle.roundId};
  const changed = new Map<string, WirePuzzle>([[id, updated]]);
  // Like the server: moved to another round or meta, it goes last among its new siblings.
  const moved =
    updated.roundId !== puzzle.roundId || updated.parentPuzzleId !== puzzle.parentPuzzleId;
  if (parentPuzzleId && moved) {
    const siblings = wire.rounds
      .flatMap(round => round.puzzles)
      .filter(p =>
        updated.parentPuzzleId !== null
          ? p.parentPuzzleId === updated.parentPuzzleId
          : p.parentPuzzleId === null &&
            p.roundId === updated.roundId &&
            p.isMetaPuzzle === updated.isMetaPuzzle
      );
    for (const [siblingId, position] of placeAmong(siblings, id, {end: true})) {
      const sibling = siblingId === id ? updated : findPuzzle(wire, siblingId);
      if (sibling) changed.set(siblingId, {...sibling, position});
    }
  }
  // Not when it stops being a meta: it let go of them above, and they stay put.
  if (fields.isMetaPuzzle !== false) {
    for (const [feederId, feeder] of feedersMovedTo(wire, id, updated.roundId)) {
      changed.set(feederId, feeder);
    }
  }
  return replacePuzzles(wire, changed);
}

function setContributor(wire: Wire, input: RouterInputs["puzzles"]["setContributor"]): Wire {
  return mapPuzzles(wire, puzzle => {
    if (puzzle.id !== input.puzzleId) return puzzle;
    const others = puzzle.contributorIds.filter(id => id !== input.userId);
    return {...puzzle, contributorIds: input.contributed ? [...others, input.userId] : others};
  });
}

function createPuzzle(wire: Wire, input: RouterInputs["puzzles"]["create"]): Wire {
  const {id} = input;
  if (!id) return wire;
  const parentPuzzleId = "parentPuzzleId" in input ? input.parentPuzzleId : null;
  const roundId =
    "roundId" in input
      ? input.roundId
      : parentPuzzleId && findPuzzle(wire, parentPuzzleId)?.roundId;
  if (!roundId) return wire;
  const isMetaPuzzle = input.type === "meta-puzzle";
  const now = new Date();
  const placeholder: WirePuzzle = {
    id,
    createdAt: now,
    updatedAt: now,
    roundId,
    name: input.name,
    link: input.link,
    googleSpreadsheetId: null,
    // As the server decides it (puzzles.create): a Google file is on its way.
    googleFileJob:
      wire.sheetsTool === "google" && wire.googleFolderId ? {status: "creating"} : null,
    answer: null,
    answerCount: 1,
    status: null,
    importance: "normal",
    comment: null,
    commentUpdatedAt: null,
    commentUpdatedBy: null,
    isMetaPuzzle,
    parentPuzzleId,
    tags: input.tags,
    position: null,
    contributorIds: [],
  };
  const assignUnassigned = input.type === "meta-puzzle" && input.assignUnassignedPuzzles;
  const exists = findPuzzle(wire, id) !== undefined;
  return mapRounds(wire, round => {
    if (round.id !== roundId) return round;
    const puzzles = assignUnassigned
      ? round.puzzles.map(p =>
          p.id !== id && !p.isMetaPuzzle && p.parentPuzzleId === null
            ? {...p, parentPuzzleId: id}
            : p
        )
      : round.puzzles;
    return {...round, puzzles: exists ? puzzles : [...puzzles, placeholder]};
  });
}

function deletePuzzle(wire: Wire, input: RouterInputs["puzzles"]["delete"]): Wire {
  if (!findPuzzle(wire, input.id)) return wire;
  return mapRounds(wire, round => ({
    ...round,
    puzzles: round.puzzles
      .filter(p => p.id !== input.id)
      // ON DELETE SET NULL: its feeders become unassigned.
      // oxlint-disable-next-line oxc/no-map-spread -- must not mutate: the server state is shared.
      .map(p => (p.parentPuzzleId === input.id ? {...p, parentPuzzleId: null} : p)),
  }));
}

function createRound(wire: Wire, input: RouterInputs["rounds"]["create"]): Wire {
  const {id} = input;
  if (!id || wire.rounds.some(round => round.id === id)) return wire;
  const now = new Date();
  const round: WireRound = {
    id,
    createdAt: now,
    updatedAt: now,
    workspaceId: wire.id,
    name: input.name,
    status: null,
    position: null,
    puzzles: [],
  };
  return {...wire, rounds: [...wire.rounds, round]};
}

function updateRound(wire: Wire, input: RouterInputs["rounds"]["update"]): Wire {
  const {workspaceSlug: _, id, ...fields} = input;
  return mapRounds(wire, round => (round.id === id ? {...round, ...defined(fields)} : round));
}

function deleteRound(wire: Wire, input: RouterInputs["rounds"]["delete"]): Wire {
  return {...wire, rounds: wire.rounds.filter(round => round.id !== input.id)};
}

function assignUnassignedPuzzles(
  wire: Wire,
  input: RouterInputs["rounds"]["assignUnassignedPuzzles"]
): Wire {
  const parent = findPuzzle(wire, input.parentPuzzleId);
  if (!parent?.isMetaPuzzle) return wire;
  return mapPuzzles(wire, p =>
    p.roundId === parent.roundId && !p.isMetaPuzzle && p.parentPuzzleId === null
      ? {...p, parentPuzzleId: parent.id}
      : p
  );
}

/** Mirrors `puzzles.move` on the server (same checks, same positions from board-order.ts). */
export function movePuzzle(wire: Wire, input: RouterInputs["puzzles"]["move"]): Wire {
  const all = wire.rounds.flatMap(round => round.puzzles);
  const byId = new Map(all.map(p => [p.id, p]));
  const puzzle = byId.get(input.id);
  if (!puzzle) return wire;
  let roundId: string;
  let parentPuzzleId: string | null;
  if ("metaId" in input.to) {
    const meta = byId.get(input.to.metaId);
    if (!meta?.isMetaPuzzle) return wire;
    if (isWithin(pid => byId.get(pid)?.parentPuzzleId, meta.id, puzzle.id)) return wire;
    roundId = meta.roundId;
    parentPuzzleId = meta.id;
  } else {
    const {roundId: target} = input.to;
    if (!wire.rounds.some(round => round.id === target)) return wire;
    roundId = target;
    parentPuzzleId = null;
  }
  const siblings = all.filter(p =>
    parentPuzzleId !== null
      ? p.parentPuzzleId === parentPuzzleId
      : p.parentPuzzleId === null && p.roundId === roundId && p.isMetaPuzzle === puzzle.isMetaPuzzle
  );
  const positions = placeAmong(siblings, puzzle.id, input.place);
  const moved: WirePuzzle = {
    ...puzzle,
    roundId,
    parentPuzzleId,
    position: positions.get(puzzle.id) ?? null,
  };
  const changed = new Map<string, WirePuzzle>([[puzzle.id, moved]]);
  for (const [id, position] of positions) {
    const sibling = byId.get(id);
    if (id !== puzzle.id && sibling && sibling.position !== position) {
      changed.set(id, {...sibling, position});
    }
  }
  for (const [id, feeder] of feedersMovedTo(wire, puzzle.id, roundId)) changed.set(id, feeder);
  return replacePuzzles(wire, changed);
}

function moveRound(wire: Wire, input: RouterInputs["rounds"]["move"]): Wire {
  if (!wire.rounds.some(round => round.id === input.id)) return wire;
  const positions = placeAmong(wire.rounds, input.id, input.place);
  return mapRounds(wire, round => {
    const position = positions.get(round.id);
    return position === undefined || position === round.position ? round : {...round, position};
  });
}

/** A date input in ms: undefined leaves it alone, null clears it. */
/**
 * A hunt time as the state holds it. The socket's state is parsed JSON, so a time there is an ISO
 * string, not a Date: an unchanged time keeps the value it has, so the preview matches the server's
 * copy (and the change counts as confirmed) instead of differing from it for good.
 */
// `current` is typed as the server's Date, but at run time it's that string.
const toDate = (ms: number | null | undefined, current: Date | null) => {
  if (ms === undefined) return undefined;
  if (ms === null) return null;
  return current !== null && new Date(current).getTime() === ms ? current : new Date(ms);
};

/** The theme with its emoji set, or cleared (no key at all, as the server sends it). */
function withEmoji(theme: Wire["theme"], emoji: string | null | undefined): Wire["theme"] {
  if (emoji === undefined) return theme;
  if (emoji !== null) return {...theme, emoji};
  const {emoji: _, ...rest} = theme;
  return rest;
}

function updateWorkspace(wire: Wire, input: RouterInputs["workspaces"]["update"]): Wire {
  const {
    workspaceSlug: _,
    comment,
    huntStartsAt,
    huntEndsAt,
    huntLocation,
    accent,
    emoji,
    tagChanges,
    ...fields
  } = input;
  // Renames can chain (a → b, b → c), so mapping puzzles twice isn't a no-op: only map them while
  // the workspace's list isn't yet the saved one (once it is, the server has mapped them too).
  const retag = tagChanges && !(input.tags && input.tags.join("\n") === wire.tags.join("\n"));
  return {
    ...(retag
      ? mapPuzzles(wire, puzzle => ({...puzzle, tags: applyTagChanges(puzzle.tags, tagChanges)}))
      : wire),
    ...defined({
      ...fields,
      comment: comment === undefined ? undefined : comment || null,
      huntStartsAt: toDate(huntStartsAt, wire.huntStartsAt),
      huntEndsAt: toDate(huntEndsAt, wire.huntEndsAt),
      // As the server stores it: trimmed, and empty clears it.
      huntLocation: huntLocation === undefined ? undefined : huntLocation?.trim() || null,
    }),
    theme: withEmoji({...wire.theme, ...(accent !== undefined && {accent})}, emoji),
  };
}

// --- Mutation options ----------------------------------------------------------------------

/**
 * `useMutation(workspaceMutations.puzzles.update())` etc. Fire them with `mutate` (not
 * `mutateAsync`): the UI has already updated, and errors are toasted and rolled back here.
 */
export const workspaceMutations = {
  puzzles: {
    create: () => orpc.puzzles.create.mutationOptions(optimistic(createPuzzle)),
    update: () => orpc.puzzles.update.mutationOptions(optimistic(updatePuzzle)),
    delete: () => orpc.puzzles.delete.mutationOptions(optimistic(deletePuzzle)),
    setContributor: () => orpc.puzzles.setContributor.mutationOptions(optimistic(setContributor)),
    move: () => orpc.puzzles.move.mutationOptions(optimistic(movePuzzle)),
  },
  rounds: {
    create: () => orpc.rounds.create.mutationOptions(optimistic(createRound)),
    update: () => orpc.rounds.update.mutationOptions(optimistic(updateRound)),
    delete: () => orpc.rounds.delete.mutationOptions(optimistic(deleteRound)),
    move: () => orpc.rounds.move.mutationOptions(optimistic(moveRound)),
    assignUnassignedPuzzles: () =>
      orpc.rounds.assignUnassignedPuzzles.mutationOptions(optimistic(assignUnassignedPuzzles)),
  },
  workspaces: {update: () => orpc.workspaces.update.mutationOptions(optimistic(updateWorkspace))},
};

/** Client-side ids for creates, so the optimistic row becomes the real one without remounting. */
export const newId = () => uuid7();

/**
 * Favorites live in the member query (not the workspace room), so this is the classic
 * "optimistic update via the cache": cancel in-flight fetches, write the cache, roll back on
 * error, and refetch once the last of several rapid toggles settles.
 */
export function setFavoritesMutationOptions() {
  const mutationKey = orpc.workspaces.members.set.mutationKey();
  return orpc.workspaces.members.set.mutationOptions({
    meta: {invalidates: false},
    onMutate: async (input, {client}) => {
      const queryKey = orpc.workspaces.members.get.queryKey({
        input: {workspaceSlug: input.workspaceSlug},
      });
      await client.cancelQueries({queryKey});
      const previous = client.getQueryData(queryKey);
      client.setQueryData(queryKey, old =>
        old ? {...old, favoritePuzzleIds: input.favoritePuzzleIds} : old
      );
      return {queryKey, previous};
    },
    onError: (_error, _input, onMutateResult, {client}) => {
      if (onMutateResult) client.setQueryData(onMutateResult.queryKey, onMutateResult.previous);
      toast.error(m.core_lib_mutation_favorites_failed());
    },
    onSettled: (_data, _error, _input, onMutateResult, {client}) => {
      // Refetching while another toggle is in flight would briefly show a stale list.
      return onMutateResult && client.isMutating({mutationKey}) === 1
        ? client.invalidateQueries({queryKey: onMutateResult.queryKey})
        : undefined;
    },
  });
}
