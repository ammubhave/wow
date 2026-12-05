import {EmptyState} from "@heroui-pro/react";
import {
  Button,
  buttonVariants,
  Chip,
  Dropdown,
  IconChevronDown,
  Kbd,
  Label,
  ListBox,
  ProgressBar,
  SearchField,
  Select,
  selectVariants,
  Separator,
  Table,
  TableLayout,
  ToggleButton,
  Tooltip,
  Virtualizer,
  type Key,
  type Selection,
} from "@heroui/react";
import NumberFlow from "@number-flow/react";
import {useIsMutating, useMutation, useQueryClient, useSuspenseQuery} from "@tanstack/react-query";
import {createFileRoute, Link, useLocation} from "@tanstack/react-router";
import {sha256} from "js-sha256";
import {
  ArchiveIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckBigIcon,
  CircleCheckIcon,
  EllipsisIcon,
  GripVerticalIcon,
  MoveIcon,
  ListPlusIcon,
  PlusIcon,
  PuzzleIcon,
  SearchXIcon,
  SignalHighIcon,
  SignalIcon,
  StarIcon,
  TagIcon,
  XIcon,
} from "lucide-react";
import * as React from "react";
import {createContext, memo, useContext, useEffect, useMemo, useRef, useState} from "react";
import {DropIndicator, type DropTarget, useDragAndDrop} from "react-aria-components";
import {cn} from "tailwind-variants";
import {useLocalStorage, useMediaQuery} from "usehooks-ts";

import {AddNewMetaPuzzleDialog} from "@/components/add-new-meta-puzzle-dialog";
import {AddNewPuzzleDialog} from "@/components/add-new-puzzle-dialog";
import {AddNewRoundDialog} from "@/components/add-new-round-dialog";
import {AppSidebar, SidebarDrawerButton, TeamChatDrawerButton} from "@/components/app-sidebar";
import {AssignUnassignedPuzzlesDialog} from "@/components/assign-unassigned-puzzles-dialog";
import {useDecryptOnChange} from "@/components/decrypted-text";
import {DeletePuzzleDialog} from "@/components/delete-puzzle-dialog";
import {DeleteRoundDialog} from "@/components/delete-round-dialog";
import {EditPuzzleDialog} from "@/components/edit-puzzle-dialog";
import {EditRoundDialog} from "@/components/edit-round-dialog";
import {useAppForm} from "@/components/form";
import {HuntCountdown} from "@/components/hunt-clock";
import {IconButton, IconTooltip, NativeTooltip} from "@/components/icon-button";
import {MovePuzzleDialog} from "@/components/move-puzzle-dialog";
import {Optional} from "@/components/optional";
import {BoardSkeleton} from "@/components/page-skeletons";
import {PuzzleName} from "@/components/page-transition";
import {SavedGlow} from "@/components/saved-flash";
import {SetupChecklist, useSetupDone} from "@/components/setup-checklist";
import {SolveSpark} from "@/components/solve-spark";
import {BoardOpenedAtContext, TeammateChangeFlash} from "@/components/teammate-change-flash";
import {UserPresenceAvatars} from "@/components/user-hover-card";
import {usePresences} from "@/features/presences/presences";
import {VoiceRoomBadge} from "@/features/voice/voice-ui";
import {useIsReadOnly} from "@/hooks/use-is-read-only";
import {oauthErrorSearch, useOAuthErrorToast} from "@/hooks/use-oauth-error-toast";
import {useWorkspace} from "@/hooks/use-workspace";
import {useIsWorkspaceOwner} from "@/hooks/use-workspace-role";
import {formatAnswers, solvedByAnswer, splitAnswers, typedAnswerChange} from "@/lib/answers";
import {useMountedAt} from "@/lib/arrivals";
import {isWithin as feedsInto, roundPuzzlesInBoardOrder} from "@/lib/board-order";
import {isComposing} from "@/lib/ime";
import {orpc} from "@/lib/orpc";
import {
  getColorClassNamesForPuzzleImportances,
  getPuzzleImportances,
} from "@/lib/puzzleImportances";
import {
  getBgColorClassNamesForPuzzleStatus,
  getPuzzleStatusGroups,
  getPuzzleStatusOptions,
  StatusDot,
  statusDotColor,
} from "@/lib/puzzleStatuses";
import {applyTagEdit} from "@/lib/tag-changes";
import {setFavoritesMutationOptions, workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";
import {WorkspaceRoomState} from "@/server/do/workspace";
import type {RouterInputs} from "@/server/router";

export const Route = createFileRoute("/_workspace/$workspaceSlug/_home/")({
  // The setup checklist's Google and Discord callbacks send the owner back here, with any error.
  validateSearch: oauthErrorSearch,
  component: RouteComponent,
  // Its data comes with the workspace (the layout's loader); this covers its code loading.
  pendingComponent: BoardSkeleton,
});

// The board is HeroUI's Table (React Aria's): rounds, their metas and feeders form a tree, so rows
// indent, expand and collapse natively, and the same collection supports drag and drop. Cells are
// denser than HeroUI's default; the "secondary" variant keeps them transparent so the row status
// colors show through.

// The table is virtualized, so React Aria lays it out: columns have set widths (a hidden column
// gets 0) and rows a set height.
const ROW_HEIGHT = 37;
const HEADING_HEIGHT = 40;
/** The row buttons: up to three (a meta's favorite, + and ⋯); phones show only the ⋯. */
const ACTIONS_WIDTH = 124;
const PHONE_ACTIONS_WIDTH = 52;
const columnWidth = (width: number) => ({width, minWidth: width, maxWidth: width});

/** Board width below which "Working on this" is dropped, so the row menus stay on screen. */
const NARROW_BOARD = 860;
/** Hidden while the board is narrow (the table root then has `data-narrow`). */
const NARROW_HIDDEN = "in-data-narrow:hidden";

// Columns that only fit on wider screens: on phones the board is name, answer and status (their
// columns are 0 wide there).
const DESKTOP_ONLY = "max-md:hidden";
/** Phones: the Answer column (0 wide there; phones show the answer under the name instead). */
const PHONE_COLLAPSED = "max-md:p-0 max-md:*:hidden";
/** Narrower than the md breakpoint (the board's phone layout). */
const useIsPhone = () => !useMediaQuery("(min-width: 768px)");
// Cells are divs (the table is virtualized), so they center their content themselves.
const CELL = "flex items-center p-2 text-xs whitespace-nowrap";
const COLUMN = "flex h-full items-center px-2 whitespace-nowrap";

/** The rows under a round: its metas, then (if any) its unassigned puzzles as a group. */
type UnassignedGroup = {
  id: string;
  kind: "unassigned";
  roundId: string;
  puzzles: WorkspaceRoomState["rounds"][0]["unassignedPuzzles"];
};
type RoundChild = WorkspaceRoomState["rounds"][0]["topLevelMetaPuzzles"][0] | UnassignedGroup;
const unassignedGroupId = (roundId: string) => `unassigned-${roundId}`;

/** Expand/collapse chevron for a tree row (React Aria toggles the row via `slot="chevron"`). */
function RowChevron({
  label,
  isExpanded,
  color,
}: {
  label: string;
  isExpanded: boolean;
  color?: string;
}) {
  return (
    <IconButton
      slot="chevron"
      variant="ghost"
      size="sm"
      label={label}
      className="-my-2 -ms-1 size-6 min-w-6 shrink-0 select-none"
      style={color ? {color} : undefined}>
      <ChevronRightIcon
        className={cn("size-3.5 transition", isExpanded ? "rotate-90" : "rtl:rotate-180")}
      />
    </IconButton>
  );
}

/**
 * The tree column: a narrow column of its own for the chevrons and the lines linking feeders to
 * their meta, so every name starts in the same place whatever its depth. (HeroUI indents a tree
 * column by depth; this one stays put.)
 */
const TREE_CELL = "relative flex items-center justify-center p-0 ps-0!";

/**
 * One meta's line through a row, in the meta's colour: across to the name of a row it feeds
 * (`branch`, or `last` for its last feeder, where the line ends), or straight down past a row
 * deeper in its tree (`pass`).
 */
type TreeLineKind = "pass" | "branch" | "last";
function TreeLine({color, kind}: {color: string; kind: TreeLineKind}) {
  return (
    <span aria-hidden className="absolute inset-0">
      <span
        className={cn("absolute start-1/2 w-px", kind === "last" ? "top-0 h-1/2" : "inset-y-0")}
        style={{backgroundColor: color}}
      />
      {kind !== "pass" && (
        <span className="absolute start-1/2 end-0 top-1/2 h-px" style={{backgroundColor: color}} />
      )}
    </span>
  );
}

/**
 * A row's place in a meta inside a meta: the lines of the metas above its own, outermost first.
 * Each is a meta id (its line carries on down past this row) or `-` (that meta's feeders ended
 * above). A string, so it's cheap to compare when rows are memoized.
 */
type OuterLines = string;
function outerLineKinds(outer: OuterLines) {
  return outer === ""
    ? []
    : outer
        .split(" ")
        .map(id => (id === "-" ? null : {color: metaColor(id), kind: "pass" as const}));
}

/**
 * The tree, drawn across two places: the tree column has the outermost meta's line, and each
 * deeper meta's line gets a slot in front of the name, so a meta inside a meta and its feeders sit
 * one step in from the meta they feed.
 */
function NameIndent({lines}: {lines: ({color: string; kind: TreeLineKind} | null)[]}) {
  return lines.map((line, i) => (
    // oxlint-disable-next-line react/no-array-index-key -- a slot per depth; position is the identity.
    <span key={i} className="relative -my-2 me-1 w-6 shrink-0 self-stretch">
      {line && <TreeLine {...line} />}
    </span>
  ));
}

/** A meta's colour, shared by the meta's dot and its feeders' bars. */
function metaColor(id: string) {
  const hash = sha256(id);
  let hue = parseInt(hash.substring(0, 4), 16) % (360 - 150);
  if (hue > 30) hue += 150;
  const saturation = (parseInt(hash.substring(4, 6), 16) / 255.0) ** 0.5 * 80 + 50;
  // 45–65%: dark enough on the light theme, light enough to see on the dark one.
  const lightness = (parseInt(hash.substring(6, 8), 16) / 255.0) * 20 + 45;
  return `hsl(${hue}, ${saturation}%, ${lightness}%)`;
}

/** True while the board is in Arrange mode (rows can be dragged). */
const ArrangingContext = createContext(false);

/**
 * True when the workspace is read-only (archived): cells show their values without editors and the
 * menus leave out what would change things. A context (not each row reading the workspace) so rows
 * stay memoized.
 */
const ReadOnlyContext = createContext(false);
/** Each round's solved and total puzzle counts, by round id. */
const RoundProgressContext = createContext<
  ReadonlyMap<string, {solved: number; total: number; statuses: (string | null)[]}>
>(new Map());

type BoardPuzzle = React.ComponentProps<typeof EditPuzzleDialog>["puzzle"];

/** The board's dialogs, opened from the toolbar, the header row and the rows' + buttons and menus. */
type BoardDialog =
  | {kind: "add-round"}
  | {kind: "add-meta"; roundId: string}
  | {kind: "add-puzzle"; roundId?: string; parentPuzzleId?: string}
  | {kind: "edit-round"; round: {id: string; name: string}}
  | {kind: "delete-round"; roundId: string; roundName: string; puzzleCount: number}
  | {kind: "assign-unassigned"; roundId: string}
  | {kind: "edit-puzzle" | "move-puzzle" | "delete-puzzle"; puzzle: BoardPuzzle};

const OpenBoardDialogContext = createContext<(dialog: BoardDialog) => void>(() => {});

/**
 * The puzzle as it is now, not as it was when its dialog opened: a teammate may have changed it
 * since (the dialogs show and act on it), or deleted it (which closes the dialog).
 */
function LivePuzzle({
  id,
  onGone,
  children,
}: {
  id: string;
  onGone: () => void;
  children: (puzzle: BoardPuzzle) => React.ReactNode;
}) {
  const workspace = useWorkspace();
  const puzzle = workspace.rounds.flatMap(round => round.puzzles).find(p => p.id === id);
  useEffect(() => {
    if (!puzzle) onGone();
  }, [puzzle, onGone]);
  return puzzle ? children(puzzle) : null;
}

// Opening a dialog only re-renders this: `children` is the same element, so the board (and React
// Aria's table, which rebuilds when any row changes) stays as it is. Keeping the open state on the
// page or in a row made opening one take a noticeable moment on a big board.
function BoardDialogs({
  workspaceSlug,
  children,
}: {
  workspaceSlug: string;
  children: React.ReactNode;
}) {
  const [dialog, setDialog] = useState<BoardDialog | null>(null);
  const setOpen = (open: boolean) => {
    if (!open) setDialog(null);
  };
  return (
    <OpenBoardDialogContext value={setDialog}>
      {children}
      {dialog?.kind === "add-round" && (
        <AddNewRoundDialog workspaceSlug={workspaceSlug} open setOpen={setOpen} />
      )}
      {dialog?.kind === "add-meta" && (
        <AddNewMetaPuzzleDialog
          workspaceSlug={workspaceSlug}
          roundId={dialog.roundId}
          open
          setOpen={setOpen}
        />
      )}
      {dialog?.kind === "add-puzzle" && (
        <AddNewPuzzleDialog
          workspaceSlug={workspaceSlug}
          roundId={dialog.roundId}
          parentPuzzleId={dialog.parentPuzzleId}
          open
          setOpen={setOpen}
        />
      )}
      {dialog?.kind === "edit-round" && (
        <EditRoundDialog
          workspaceSlug={workspaceSlug}
          round={dialog.round}
          open
          setOpen={setOpen}
        />
      )}
      {dialog?.kind === "delete-round" && (
        <DeleteRoundDialog
          workspaceSlug={workspaceSlug}
          roundId={dialog.roundId}
          roundName={dialog.roundName}
          puzzleCount={dialog.puzzleCount}
          open
          setOpen={setOpen}
        />
      )}
      {dialog?.kind === "assign-unassigned" && (
        <AssignUnassignedPuzzlesDialog
          workspaceSlug={workspaceSlug}
          roundId={dialog.roundId}
          open
          setOpen={setOpen}
        />
      )}
      {(dialog?.kind === "edit-puzzle" ||
        dialog?.kind === "move-puzzle" ||
        dialog?.kind === "delete-puzzle") && (
        <LivePuzzle id={dialog.puzzle.id} onGone={() => setDialog(null)}>
          {puzzle =>
            dialog.kind === "edit-puzzle" ? (
              <EditPuzzleDialog
                workspaceSlug={workspaceSlug}
                puzzle={puzzle}
                open
                setOpen={setOpen}
              />
            ) : dialog.kind === "move-puzzle" ? (
              <MovePuzzleDialog
                workspaceSlug={workspaceSlug}
                puzzle={puzzle}
                open
                setOpen={setOpen}
              />
            ) : (
              <DeletePuzzleDialog
                workspaceSlug={workspaceSlug}
                puzzleId={puzzle.id}
                puzzleName={puzzle.name}
                isMetaPuzzle={puzzle.isMetaPuzzle}
                open
                setOpen={setOpen}
              />
            )
          }
        </LivePuzzle>
      )}
    </OpenBoardDialogContext>
  );
}

/**
 * Smooths a collapse or expand: call it just before the rows change. Rows that stay slide from
 * where they were, rows that appear under an expanded row fade in, and rows that scroll in from
 * below as one collapses slide up with the rest.
 */
function animateRowMoves(scroller: HTMLElement) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const rows = () => scroller.querySelectorAll<HTMLElement>("[role=row][data-key]");
  // Where each row is now, without the slide of a toggle that's still animating.
  for (const row of rows()) for (const animation of row.getAnimations()) animation.cancel();
  const before = new Map(
    [...rows()].map(row => [row.dataset.key, row.getBoundingClientRect().top])
  );
  // Runs after React has rendered the change but before it's painted.
  requestAnimationFrame(() => {
    let lastKept: {top: number; delta: number} | null = null;
    const appeared: HTMLElement[] = [];
    for (const row of rows()) {
      const top = row.getBoundingClientRect().top;
      const old = before.get(row.dataset.key);
      if (old === undefined) {
        appeared.push(row);
      } else {
        if (!lastKept || top > lastKept.top) lastKept = {top, delta: old - top};
        if (old !== top) {
          row.animate([{transform: `translateY(${old - top}px)`}, {transform: "none"}], {
            duration: 200,
            easing: "ease-out",
          });
        }
      }
    }
    for (const row of appeared) {
      const top = row.getBoundingClientRect().top;
      if (lastKept && top > lastKept.top && lastKept.delta > 0) {
        row.animate([{transform: `translateY(${lastKept.delta}px)`}, {transform: "none"}], {
          duration: 200,
          easing: "ease-out",
        });
      } else {
        row.animate(
          [
            {opacity: 0, transform: "translateY(-6px)"},
            {opacity: 1, transform: "none"},
          ],
          {duration: 200, easing: "ease-out"}
        );
      }
    }
  });
}

/** The drag handle shown in Arrange mode (React Aria starts a drag from `slot="drag"`). */
function DragHandle({label}: {label: string}) {
  return (
    <IconButton
      slot="drag"
      variant="ghost"
      size="sm"
      label={m.ws_board_drag_aria({name: label})}
      // `!`: HeroUI's button sets its own cursor, which would otherwise win.
      className="text-muted !cursor-grab active:!cursor-grabbing">
      <GripVerticalIcon className="size-4" />
    </IconButton>
  );
}

// Trigger classes for the in-cell Selects (shared by each stand-in and its real Select). `-m-2`
// cancels the cell's padding, so the trigger fills the cell and its value lines up with the column
// header. `pe-6` keeps room for the absolutely positioned chevron (`p-2` overrides HeroUI's own).
// The cell's text size (on the value too, which sets its own), not HeroUI's larger one, so the
// value matches the rest of the row.
const SELECT_TRIGGER_CLASS =
  "-m-2 h-auto text-[length:inherit] *:data-[slot=select-value]:text-[length:inherit] rounded-none border-0 bg-transparent p-2 pe-6 shadow-none hover:bg-accent-soft focus:bg-accent-soft focus:outline-none";
const PUZZLE_STATUS_TRIGGER_CLASS = SELECT_TRIGGER_CLASS;
// No chevron here; icons sized like the column header's.
const IMPORTANCE_TRIGGER_CLASS =
  "-m-2 h-auto text-[length:inherit] *:data-[slot=select-value]:text-[length:inherit] w-auto rounded-none border-0 bg-transparent p-2 shadow-none hover:bg-accent-soft focus:bg-accent-soft focus:outline-none [&_svg]:size-4";

// Sentinel id used by HeroUI ListBox/Select for the `null` status option, since
// React Aria collection item ids cannot be null.
const NONE_KEY = "__none__";

// Maps a collection key back to its value, translating the `NONE_KEY` sentinel to `null`.
function fromKey(key: Key | null): string | null {
  return key === null || key === NONE_KEY ? null : String(key);
}

// `favoritePuzzleIds` is an untyped JSON column, so narrow it to the string ids we store.
function toStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

// Filters return the original array when nothing was removed, so rows whose data didn't change
// receive identical props and are skipped by memoization.
function filtered<T>(items: T[], keep: (item: T) => boolean) {
  const result = items.filter(keep);
  return result.length === items.length ? items : result;
}

/**
 * Toggles one puzzle in the member's favorites. The current list is read from the query cache at
 * press time (not captured at render), so toggling two rows in quick succession can't drop the
 * first change, and rows don't need to subscribe to the favorites query just to build the list.
 */
function useToggleFavorite(workspaceSlug: string) {
  const queryClient = useQueryClient();
  const {mutate} = useMutation(setFavoritesMutationOptions());
  return (puzzleId: string, isFavorite: boolean) => {
    const queryKey = orpc.workspaces.members.get.queryKey({input: {workspaceSlug}});
    const others = toStringArray(queryClient.getQueryData(queryKey)?.favoritePuzzleIds).filter(
      id => id !== puzzleId
    );
    mutate({workspaceSlug, favoritePuzzleIds: isFavorite ? [...others, puzzleId] : others});
  };
}

/** True while this row's optimistic create hasn't been confirmed (it can't be edited yet). */
/**
 * On a row you just added (it mounts while it's still being created): the board scrolls it into
 * view, and once it's saved it glows a moment, so you see where it landed. Teammates' new rows
 * have TeammateChangeFlash instead.
 */
function JustAdded({isBeingCreated}: {isBeingCreated: boolean}) {
  const [wasMine] = useState(isBeingCreated);
  const [saved, setSaved] = useState(false);
  if (wasMine && !isBeingCreated && !saved) setSaved(true);
  const marker = useRef<HTMLSpanElement>(null);
  // Once, as the row appears.
  useEffect(() => {
    if (!wasMine) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    marker.current?.scrollIntoView({block: "nearest", behavior: reduced ? "auto" : "smooth"});
  }, [wasMine]);
  if (!wasMine) return null;
  return (
    <span
      ref={marker}
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0",
        saved && "animate-just-added bg-success/20 motion-reduce:hidden"
      )}
    />
  );
}

function useIsBeingCreated(
  id: string,
  mutationKey: readonly unknown[] = orpc.puzzles.create.mutationKey()
) {
  return (
    useIsMutating({
      mutationKey,
      predicate: ({state: {variables}}) =>
        typeof variables === "object" &&
        variables !== null &&
        "id" in variables &&
        variables.id === id,
    }) > 0
  );
}

const ANSWER_INPUT_CLASS =
  "absolute inset-0 items-center px-2 font-mono break-all whitespace-normal uppercase hover:bg-accent-soft focus-visible:bg-accent-soft focus-visible:outline-none";

/**
 * Shows the (optimistic) answer; while focused it edits a local draft, committed on blur or Enter
 * (Escape discards it). Committing per keystroke would log half-typed answers to the activity feed.
 * A puzzle with several answers shows them as "FOO · BAR" and edits them as "FOO; BAR".
 */
function AnswerInput({
  puzzleName,
  value,
  count,
  onCommit,
}: {
  puzzleName: string;
  value: string | null;
  /** How many answers the puzzle has. */
  count: number;
  onCommit: (answer: string) => void;
}) {
  const isReadOnly = useContext(ReadOnlyContext);
  const [draft, setDraft] = useState<string | null>(null);
  // The answer you last committed here, so it doesn't decrypt back at you.
  const [committed, setCommitted] = useState<string | null>(null);
  // When you last saved an answer here: the cell glows green with a check (saved-flash.tsx).
  const [savedAt, setSavedAt] = useState<number | null>(null);
  // The answer when you started typing, and what you've typed (null: nothing to save). Saving
  // applies just what you changed from it to the answer as it is by then (`typedAnswerChange`), so
  // an answer a teammate or a correct guess added meanwhile isn't wiped out.
  const editing = useRef<{before: string | null; draft: string | null}>({
    before: null,
    draft: null,
  });
  // For saving what you typed if the row goes away mid-edit (below).
  const latest = useRef({value, count, onCommit, isReadOnly});
  useEffect(() => {
    latest.current = {value, count, onCommit, isReadOnly};
  });
  const edit = (next: string | null) => {
    editing.current.draft = next;
    setDraft(next);
  };
  const isMulti = count > 1;
  const commit = () => {
    const {before, draft: typed} = editing.current;
    if (typed === null) return;
    edit(null);
    const answer = typedAnswerChange(value, before, typed, count);
    if (answer === undefined) return;
    setCommitted(isMulti ? formatAnswers(answer) : answer);
    setSavedAt(Date.now());
    onCommit(answer);
  };
  // The row can go away while you're typing (a teammate solves it under "Hide solved", or moves
  // it): what you typed is saved as leaving the box would, rather than lost without a word. Not
  // once the workspace is archived (read-only): the server would refuse it.
  useEffect(
    () => () => {
      const {before, draft: typed} = editing.current;
      if (typed === null || latest.current.isReadOnly) return;
      editing.current.draft = null;
      const answer = typedAnswerChange(latest.current.value, before, typed, latest.current.count);
      if (answer !== undefined) latest.current.onCommit(answer);
    },
    []
  );
  const found = splitAnswers(value).length;
  const shown = isMulti ? formatAnswers(value) : (value ?? "");
  // A teammate's answer arriving decrypts into place.
  const decrypting = useDecryptOnChange(shown, committed);
  if (isReadOnly) {
    return (
      <span className="absolute inset-0 flex items-center px-2 font-mono break-all whitespace-normal uppercase">
        {shown}
      </span>
    );
  }
  return (
    <>
      <input
        aria-label={m.ws_board_answer_aria({name: puzzleName})}
        className={ANSWER_INPUT_CLASS}
        placeholder={isMulti ? m.ws_board_answers_placeholder({found, count}) : undefined}
        title={isMulti ? m.ws_board_answers_title({found, count}) : undefined}
        value={draft ?? decrypting ?? shown}
        onFocus={() => {
          editing.current.before = value;
          if (isMulti) edit(splitAnswers(value).join("; "));
        }}
        onChange={e => edit(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          if (isComposing(e)) return;
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") edit(null);
        }}
      />
      <SavedGlow at={savedAt} />
    </>
  );
}

/** The tag chips; pressing them opens an editor that saves each added/removed tag immediately. */
function TagsCell({
  puzzleName,
  value,
  tags,
  onCommit,
}: {
  puzzleName: string;
  value: string[];
  tags: string[];
  onCommit: (tags: string[]) => void;
}) {
  const isReadOnly = useContext(ReadOnlyContext);
  const [isEditing, setIsEditing] = useState(false);
  const form = useAppForm({defaultValues: {tags: value}});
  // What the editor showed before the latest change, to tell which tag that change added or removed.
  const editorTags = useRef(value);
  if (isReadOnly) {
    return (
      <div className="flex h-full w-full items-center gap-1 overflow-hidden p-1">
        {value.map(tag => (
          <Chip key={tag} size="sm">
            {tag}
          </Chip>
        ))}
      </div>
    );
  }
  if (!isEditing) {
    return (
      <button
        type="button"
        // Named explicitly: with no tags the button would otherwise have no accessible name.
        aria-label={
          value.length > 0
            ? m.ws_board_tags_edit_with_tags_aria({name: puzzleName, tags: value.join(", ")})
            : m.ws_board_tags_edit_aria({name: puzzleName})
        }
        onClick={() => {
          // Start from the latest tags, which may have changed since the last edit.
          form.reset({tags: value});
          editorTags.current = value;
          setIsEditing(true);
        }}
        className="hover:bg-accent-soft flex h-full w-full cursor-text items-center gap-1 overflow-hidden p-1">
        {value.map(tag => (
          <Chip key={tag} size="sm">
            {tag}
          </Chip>
        ))}
      </button>
    );
  }
  return (
    <form.AppField
      name="tags"
      listeners={{
        onChange: ({value: next}) => {
          // Apply just this add or remove to the latest tags (`value`), not the whole list the
          // editor opened with: that would undo a teammate's tag change made meanwhile.
          const tagsNow = applyTagEdit(value, editorTags.current, next);
          editorTags.current = tagsNow;
          if (tagsNow.join("\n") !== next.join("\n")) {
            form.setFieldValue("tags", tagsNow, {dontRunListeners: true, dontUpdateMeta: true});
          }
          onCommit(tagsNow);
        },
        onBlur: () => setIsEditing(false),
      }}
      children={field => (
        <field.ComboboxMultipleField
          defaultOpen
          onOpenChange={isOpen => {
            if (!isOpen) setIsEditing(false);
          }}
          className="bg-accent-soft border-0"
          items={tags}
        />
      )}
    />
  );
}

type DeferredSelectProps = {
  autoFocus: boolean;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
};

/**
 * Every board row has a status and an importance Select, and a react-aria Select builds its whole
 * option collection even while closed, which dominates the board's initial mount. Until the user
 * first reaches for one, this renders a plain button with the same markup and classes as the HeroUI
 * Select (so it looks, and Ctrl+F-searches, identically), then swaps in the real Select:
 * - mouse hover mounts it silently, so the click itself lands on the real trigger;
 * - keyboard focus mounts it focused;
 * - a click, tap, or screen-reader activation mounts it focused, then opens it.
 * Once mounted it stays mounted.
 *
 * A mouse click can still beat the hover's swap (a click right as the pointer arrives, or with it
 * already resting there as the board scrolls or loads): React finishes the swap as the press
 * starts, so the stand-in never hears it, and the real trigger hears only the release. Nothing
 * opened, and the first click did nothing. Such a press is seen on a wrapper that outlives the
 * swap, which opens the Select when the release lands on the real trigger.
 */
function DeferredSelect({
  "aria-label": ariaLabel,
  valueText,
  triggerClassName,
  value,
  showIndicator = true,
  children,
}: {
  "aria-label": string;
  /** Text of the selected option, for the stand-in's accessible name. */
  valueText: string;
  triggerClassName: string | undefined;
  /** What the real `Select.Value` would render. */
  value: React.ReactNode;
  showIndicator?: boolean;
  children: (props: DeferredSelectProps) => React.ReactNode;
}) {
  const isReadOnly = useContext(ReadOnlyContext);
  const [activation, setActivation] = useState<{autoFocus: boolean} | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const slots = selectVariants();
  const wrapperRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;
    // Whether the press under way started in here, and on the real trigger.
    let pressed: {onRealTrigger: boolean} | null = null;
    const isRealTrigger = (target: EventTarget | null) =>
      target instanceof Element &&
      target.isConnected &&
      wrapper.contains(target) &&
      target.closest("[data-slot=select-trigger]:not([data-stand-in])") !== null;
    const onPointerDown = (event: PointerEvent) => {
      pressed = event.button === 0 ? {onRealTrigger: isRealTrigger(event.target)} : null;
    };
    const onPointerUp = (event: PointerEvent) => {
      if (
        pressed &&
        !pressed.onRealTrigger &&
        event.pointerType === "mouse" &&
        isRealTrigger(event.target)
      ) {
        setIsOpen(true);
      }
      pressed = null;
    };
    wrapper.addEventListener("pointerdown", onPointerDown);
    wrapper.addEventListener("pointerup", onPointerUp);
    return () => {
      wrapper.removeEventListener("pointerdown", onPointerDown);
      wrapper.removeEventListener("pointerup", onPointerUp);
    };
    // The wrapper is only there when it isn't read-only.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [isReadOnly]);
  if (isReadOnly) {
    // Just the value, looking as it does in the Select, with nothing to press.
    return (
      <div data-slot="select" className={slots.base()}>
        <div
          data-slot="select-trigger"
          className={cn(slots.trigger(), triggerClassName, "pointer-events-none")}>
          <span data-slot="select-value" className={slots.value()}>
            {value}
          </span>
          {typeof value !== "string" && (
            <span className="sr-only">{`${ariaLabel}: ${valueText}`}</span>
          )}
        </div>
      </div>
    );
  }
  if (activation) {
    return (
      <div ref={wrapperRef} className="contents">
        {children({autoFocus: activation.autoFocus, isOpen, onOpenChange: setIsOpen})}
      </div>
    );
  }
  const activateAndOpen = () => {
    setActivation({autoFocus: true});
    // Open on the next frame, once the real trigger has mounted and taken focus, so the popover
    // records it as the element to return focus to on close.
    requestAnimationFrame(() => setIsOpen(true));
  };
  return (
    <div ref={wrapperRef} className="contents">
      <div data-slot="select" className={slots.base()}>
        <button
          type="button"
          data-slot="select-trigger"
          data-stand-in
          aria-label={valueText ? `${valueText} ${ariaLabel}` : ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={false}
          className={cn(slots.trigger(), triggerClassName)}
          onPointerEnter={e => {
            if (e.pointerType === "mouse") setActivation({autoFocus: false});
          }}
          onFocus={e => {
            if (e.currentTarget.matches(":focus-visible")) setActivation({autoFocus: true});
          }}
          onClick={activateAndOpen}>
          <span data-slot="select-value" className={slots.value()}>
            {value}
          </span>
          {showIndicator && (
            <IconChevronDown data-slot="select-default-indicator" className={slots.indicator()} />
          )}
        </button>
      </div>
    </div>
  );
}

// No status yet: instead of "None" on every row, just the Select's muted chevron, so the statuses
// that matter stand out and the cell still reads as a picker. "None" stays in the trigger's
// accessible name.
function NoStatus() {
  return <span className="sr-only">{m.ws_board_none()}</span>;
}
const NO_STATUS = <NoStatus />;

function PuzzleStatusSelect({
  value,
  onChange,
  triggerClassName,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  triggerClassName: string | undefined;
}) {
  const label = getPuzzleStatusOptions().find(option => option.value === value)?.label ?? "";
  return (
    <SolveSpark isSolved={isSolvedStatus(value)}>
      <DeferredSelect
        aria-label={m.ws_board_status_aria()}
        valueText={label}
        value={value === null ? NO_STATUS : label}
        triggerClassName={triggerClassName}>
        {deferred => (
          <Select
            {...deferred}
            aria-label={m.ws_board_status_aria()}
            value={value ?? NONE_KEY}
            onChange={key => onChange(fromKey(key))}>
            <Select.Trigger className={triggerClassName}>
              <Select.Value>
                {({state, defaultChildren}) =>
                  state.selectedKey === NONE_KEY ? NO_STATUS : defaultChildren
                }
              </Select.Value>
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {getPuzzleStatusGroups().map(group => (
                  <ListBox.Section key={group.id} className={group.bgColorNoHover}>
                    {group.values.map(option => (
                      <ListBox.Item
                        key={option.value ?? NONE_KEY}
                        id={option.value ?? NONE_KEY}
                        textValue={option.label}>
                        <StatusDot status={option.value} />
                        {option.label}
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox.Section>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        )}
      </DeferredSelect>
    </SolveSpark>
  );
}

// Unfavorited stars only show on row hover (or keyboard focus) to cut clutter; favorites always show.
// Touch screens can't hover, so there the star always shows (faintly), or it couldn't be found.
// On phones an unstarred star is left out, so the pinned row menu stays narrow (star from the puzzle
// page there).
const FAVORITE_HIDDEN_CLASS =
  "opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-50 max-md:hidden";

/**
 * A row's favorite star. Starring it pops the star and throws off a few sparks (only when you
 * press it: not for stars already set when the board opens).
 */
function FavoriteToggle({
  isFavorite,
  onChange,
}: {
  isFavorite: boolean;
  onChange: (isFavorite: boolean) => void;
}) {
  const [starred, setStarred] = useState(0);
  const celebrating = starred > 0 && isFavorite;
  return (
    <IconTooltip label={m.ws_board_favorite()}>
      <ToggleButton
        variant="ghost"
        isIconOnly
        aria-label={m.ws_board_favorite()}
        isSelected={isFavorite}
        onChange={value => {
          if (value) setStarred(count => count + 1);
          onChange(value);
        }}
        className={cn("group/toggle relative", !isFavorite && FAVORITE_HIDDEN_CLASS)}>
        <StarIcon
          key={starred}
          className={cn(
            "stroke-muted group-data-selected/toggle:fill-accent group-data-selected/toggle:stroke-accent",
            celebrating && "animate-star-pop"
          )}
        />
        {celebrating && (
          <span key={starred} aria-hidden className="pointer-events-none absolute inset-0">
            {[0, 60, 120, 180, 240, 300].map(angle => (
              <span
                key={angle}
                className="animate-star-burst bg-accent absolute top-1/2 left-1/2 -mt-0.5 -ml-0.5 size-1 rounded-full"
                style={{"--angle": `${angle}deg`} as React.CSSProperties}
              />
            ))}
          </span>
        )}
      </ToggleButton>
    </IconTooltip>
  );
}

const isSolvedStatus = (status: string | null) => status === "solved" || status === "backsolved";

/**
 * A row's status colour fades to the next one when the status changes, instead of snapping. Not
 * on hover, which stays instant (it's feedback for the pointer); leaving a hover fades back.
 */
const ROW_COLOR_FADE =
  "transition-colors duration-700 hover:duration-0 motion-reduce:transition-none";

/**
 * Row color by status. Solved rows stay quiet (muted text, no fill) so the puzzles that still need
 * work stand out; only states that call for attention (needs eyes, extraction, stuck, …) get color.
 */
function getRowClassNamesForStatus(status: string | null) {
  return isSolvedStatus(status) ? "text-muted" : getBgColorClassNamesForPuzzleStatus(status);
}

/**
 * The round you're scrolled into on the board, once its own header row has scrolled up out of
 * view (null while it shows, or at the top). The board renders only the rows on screen, so a
 * sticky header row can't work: this finds the topmost visible row and the round it belongs to.
 */
function useStuckRound(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  rounds: WorkspaceRoomState["rounds"]
) {
  const [stuck, setStuck] = useState<{id: string; name: string} | null>(null);
  const roundsKey = rounds
    .map(r => `${r.id}:${r.name}:${r.puzzles.map(p => p.id).join(",")}`)
    .join("|");
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return undefined;
    const roundOf = new Map<string, {id: string; name: string}>();
    for (const round of rounds) {
      const label = {id: round.id, name: round.name};
      roundOf.set(unassignedGroupId(round.id), label);
      for (const puzzle of round.puzzles) roundOf.set(puzzle.id, label);
    }
    const roundIds = new Set(rounds.map(r => r.id));
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = scroller.getBoundingClientRect().top + HEADING_HEIGHT;
      const first = [...scroller.querySelectorAll<HTMLElement>("[role=row][data-key]")]
        .filter(row => row.getBoundingClientRect().bottom > top + 1)
        .toSorted((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
      const key = first?.dataset.key;
      const next = !key || roundIds.has(key) ? null : (roundOf.get(key) ?? null);
      setStuck(current => (current?.id === next?.id ? current : next));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", onScroll, {passive: true});
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
    // `roundsKey` stands for `rounds` (a new array on every update).
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRef, roundsKey]);
  return stuck;
}

/** The scrolled-into round's name, pinned under the column headers (see useStuckRound). */
function StuckRoundLabel({
  name,
  progress,
}: {
  name: string;
  progress: {solved: number; total: number} | undefined;
}) {
  return (
    <div
      aria-hidden
      className="bg-surface-secondary/95 border-separator animate-in fade-in slide-in-from-top-1 pointer-events-none absolute inset-x-0 z-10 flex items-center gap-2 border-b ps-10 pe-4 text-xs shadow-sm backdrop-blur duration-150 motion-reduce:animate-none md:ps-17"
      style={{top: HEADING_HEIGHT, height: ROW_HEIGHT - 8}}>
      <span dir="auto" className="text-foreground truncate text-sm font-semibold">
        {name}
      </span>
      {progress && progress.total > 0 && (
        <span dir="ltr" className="text-muted ms-auto tabular-nums">
          {progress.solved}/{progress.total}
        </span>
      )}
    </div>
  );
}

/** Most dots a collapsed round shows; past that, a count. */
const MAX_ROUND_DOTS = 24;

/**
 * A collapsed round: a dot per puzzle in its status colour (grey for none), so you see how the
 * round is going without opening it. Desktop only (phones need the room for the name).
 */
function RoundStatusDots({statuses}: {statuses: (string | null)[]}) {
  const shown = statuses.slice(0, MAX_ROUND_DOTS);
  return (
    <span
      aria-hidden
      className="animate-in fade-in flex max-w-48 flex-wrap items-center gap-0.5 duration-200 motion-reduce:animate-none max-md:hidden">
      {shown.map((status, i) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- the round's puzzles in board order; position is the identity.
          key={i}
          // No status: a grey that shows on the round row's own grey (bg-default was all but the
          // same shade, so unstarted puzzles read as gaps and the round as further along).
          className={cn("size-1.5 rounded-full", statusDotColor(status) ?? "bg-muted/50")}
        />
      ))}
      {statuses.length > shown.length && (
        <span className="text-muted ms-0.5 text-[10px] tabular-nums">
          +{statuses.length - shown.length}
        </span>
      )}
    </span>
  );
}

/** The board's search (trimmed, lowercased), so names can highlight what matches. */
const SearchContext = createContext("");

/** Text with the parts matching the board's search marked. */
/** A name, with any search match marked. Isolated (<bdi>), so an English name keeps its punctuation in place in a right-to-left page. */
function SearchHighlight({text}: {text: string}) {
  return <bdi>{highlightParts(text, useContext(SearchContext))}</bdi>;
}

function highlightParts(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const lower = text.toLowerCase();
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(query); at !== -1; at = lower.indexOf(query, from)) {
    if (at > from) parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="bg-accent/30 rounded-xs text-inherit">
        {text.slice(at, at + query.length)}
      </mark>
    );
    from = at + query.length;
  }
  if (parts.length === 0) return text;
  parts.push(text.slice(from));
  return parts;
}

/** Phones: the answer, under the puzzle's name (the Answer column is desktop-only). */
function PhoneAnswer({answer}: {answer: string | null}) {
  const shown = formatAnswers(answer);
  const decrypting = useDecryptOnChange(shown);
  if (!answer) return null;
  return (
    <span className="text-muted block truncate font-mono text-[11px] font-normal md:hidden">
      {decrypting ?? shown}
    </span>
  );
}

/** The small check that marks a solved puzzle next to its name. */
function SolvedMark({status}: {status: string | null}) {
  if (!isSolvedStatus(status)) return null;
  return (
    <CheckIcon
      aria-label={m.ws_board_solved()}
      className="text-success me-1.5 inline size-3.5 align-[-2px]"
    />
  );
}

/**
 * Importance only matters while a puzzle is unsolved, so it only styles unsolved rows (subtly):
 * obsolete ones recede (until hovered or edited), important ones get a thin accent edge and
 * slightly heavier text. Solved rows look the same whatever their importance.
 */
function getRowClassNamesForImportance(importance: string | null, status: string | null) {
  if (isSolvedStatus(status)) return "";
  if (importance === "obsolete") {
    return "opacity-60 transition-opacity hover:opacity-100 focus-within:opacity-100";
  }
  if (importance === "important") {
    // Rows and cells are divs (role="row"/"gridcell"), not tr/td. The edge is on the start side,
    // so it flips to the right in Arabic.
    return "font-medium [&>:first-child]:shadow-[inset_2px_0_0_var(--color-accent)] rtl:[&>:first-child]:shadow-[inset_-2px_0_0_var(--color-accent)]";
  }
  return "";
}

/** The importance cell's color, likewise only for unsolved puzzles. */
function getImportanceCellClassNames(importance: string | null, status: string | null) {
  return isSolvedStatus(status) ? "" : getColorClassNamesForPuzzleImportances(importance);
}

// Unset importance: a ghost of "Normal" (instead of Select's "Select an item" placeholder).
const UNSET_IMPORTANCE_ICON = <SignalHighIcon aria-hidden="true" className="opacity-25" />;

function PuzzleImportanceSelect({
  value,
  onChange,
  triggerClassName,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  triggerClassName: string | undefined;
}) {
  const selected = getPuzzleImportances().find(importance => importance.value === value);
  return (
    <DeferredSelect
      aria-label={m.ws_board_importance()}
      valueText={selected?.label ?? m.ws_board_none()}
      value={selected?.icon ?? UNSET_IMPORTANCE_ICON}
      showIndicator={false}
      triggerClassName={triggerClassName}>
      {deferred => (
        <Select
          {...deferred}
          aria-label={m.ws_board_importance()}
          value={value ?? NONE_KEY}
          onChange={key => onChange(fromKey(key))}>
          <Select.Trigger className={triggerClassName}>
            <Select.Value>
              {({state}) =>
                getPuzzleImportances().find(i => i.value === state.selectedKey)?.icon ??
                UNSET_IMPORTANCE_ICON
              }
            </Select.Value>
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {getPuzzleImportances().map(importance => (
                <ListBox.Item
                  key={importance.value}
                  id={importance.value}
                  textValue={importance.label}>
                  {importance.icon} {importance.label}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      )}
    </DeferredSelect>
  );
}

/**
 * Filters that are on: a soft accent tint with a thin accent outline, so you can see at a glance
 * which are on (in light and dark mode) without them pulling focus from the board.
 */
const FILTER_ON =
  "bg-accent-soft text-accent-soft-foreground shadow-[inset_0_0_0_1px_var(--accent)] hover:bg-accent-soft-hover";
// Written out in full (not built from FILTER_ON) so Tailwind sees the class names.
const FILTER_TOGGLE =
  "shrink-0 data-[selected=true]:bg-accent-soft data-[selected=true]:text-accent-soft-foreground data-[selected=true]:shadow-[inset_0_0_0_1px_var(--accent)] data-[selected=true]:hover:bg-accent-soft-hover";

function RouteComponent() {
  const {workspaceSlug} = Route.useParams();
  const {error_message: oauthError} = Route.useSearch();
  const navigate = Route.useNavigate();
  useOAuthErrorToast(oauthError, () =>
    navigate({search: prev => ({...prev, error_message: undefined}), replace: true})
  );
  return (
    <BoardDialogs workspaceSlug={workspaceSlug}>
      <BlackboardPage />
    </BoardDialogs>
  );
}

function BlackboardPage() {
  const {workspaceSlug} = Route.useParams();
  const openDialog = useContext(OpenBoardDialogContext);
  const workspace = useWorkspace();
  const isReadOnly = useIsReadOnly();
  const isPhone = useIsPhone();
  // Ours rather than a class for the Virtualizer to create, so we can ask it where a row is.
  const [boardLayout] = useState(() => new TableLayout());
  const boardScrollRef = useRef<HTMLDivElement>(null);
  const boardBoxRef = useRef<HTMLDivElement>(null);
  const stuckRound = useStuckRound(boardScrollRef, workspace.rounds);
  const [isNarrow, setIsNarrow] = useState(false);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setIsNarrow(entry !== undefined && entry.contentRect.width < NARROW_BOARD)
    );
    if (boardBoxRef.current) observer.observe(boardBoxRef.current);
    return () => observer.disconnect();
  }, []);
  // The sidebar links to rows by "#id", but a row off screen isn't rendered (the table is
  // virtualized), so scroll the board to it instead.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest("a[href^='#']") : null;
      const id = link?.getAttribute("href")?.slice(1);
      const rect = id ? boardLayout.getLayoutInfo(id)?.rect : null;
      if (!rect || !boardScrollRef.current) return;
      e.preventDefault();
      boardScrollRef.current.scrollTo({top: rect.y - HEADING_HEIGHT});
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [boardLayout]);
  // Arriving with "#id" (a puzzle's round link) has the same problem, and the row isn't laid out
  // until the board has rendered: try each frame for a moment until it is.
  const hash = useLocation({select: location => location.hash});
  useEffect(() => {
    let frame = 0;
    let tries = 0;
    const scroll = () => {
      const rect = boardLayout.getLayoutInfo(hash)?.rect;
      if (rect && boardScrollRef.current) {
        boardScrollRef.current.scrollTo({top: rect.y - HEADING_HEIGHT});
      } else if (++tries < 60) {
        frame = requestAnimationFrame(scroll);
      }
    };
    if (hash) frame = requestAnimationFrame(scroll);
    return () => cancelAnimationFrame(frame);
  }, [hash, boardLayout]);
  const [isArrangeOn, setIsArranging] = useState(false);
  // Arranging moves rows, so a read-only workspace can't be arranged (even if it was archived while
  // you were arranging).
  const isArranging = isArrangeOn && !isReadOnly;
  // Rows you've collapsed (rounds, metas, unassigned groups), remembered per workspace; everything
  // else is expanded.
  const [collapsed, setCollapsed] = useLocalStorage<string[]>(
    `blackboard-collapsed-${workspaceSlug}`,
    []
  );
  // Filters, remembered per workspace: a tag filter left on in one hunt shouldn't hide the next.
  const [hideSolved, setHideSolved] = useLocalStorage(
    `blackboard-hideSolved-${workspaceSlug}`,
    false
  );
  const [hideObsolete, setHideObsolete] = useLocalStorage(
    `blackboard-hideObsolete-${workspaceSlug}`,
    false
  );
  const [hideSolvedMetas, setHideSolvedMetas] = useLocalStorage(
    `blackboard-hideSolvedMetas-${workspaceSlug}`,
    false
  );
  const [onlyShowFavorites, setOnlyShowFavorites] = useLocalStorage(
    `blackboard-onlyShowFavorites-${workspaceSlug}`,
    false
  );
  const [search, setSearch] = useState("");
  // "/" focuses the search box (unless you're already typing somewhere). So does ⌘F / Ctrl+F: the
  // board only renders the rows in view, so the browser's find would miss the rest. Pressed again
  // in the search box, it's the browser's find after all.
  const searchInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      const isTyping =
        target !== null &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      const isFind =
        // By the key's place as well as its letter, for layouts (like Arabic's) where it isn't "f".
        (e.code === "KeyF" || e.key.toLowerCase() === "f") &&
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey;
      if (
        (e.key === "/" && !isTyping && !e.metaKey && !e.ctrlKey && !e.altKey) ||
        (isFind && target !== searchInputRef.current)
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
  const [tags, setTags] = useLocalStorage<(string | null)[]>(
    `blackboard-tags-${workspaceSlug}`,
    []
  );
  const [importances, setImportances] = useLocalStorage<(string | null)[]>(
    `blackboard-importances-${workspaceSlug}`,
    []
  );

  // Read once here and handed to rows as booleans: a per-row subscription would re-render every
  // row whenever any favorite changes. (Suspends like the rows used to, so stars never flash.)
  const favoritesData = useSuspenseQuery(
    orpc.workspaces.members.get.queryOptions({input: {workspaceSlug}})
  ).data.favoritePuzzleIds;
  // Memoized by hand (the compiler doesn't here): a new Set on every render made every row
  // re-render whenever the page did, e.g. when collapsing a round.
  const favoriteSet = useMemo(() => new Set(toStringArray(favoritesData)), [favoritesData]);
  // From the unfiltered rounds, so "Hide solved" doesn't change a round's progress.
  // The owner sees the setup steps on a new workspace's empty board, until they're all done.
  const isOwner = useIsWorkspaceOwner();
  const setupDone = useSetupDone(workspaceSlug).all;
  const showSetup = isOwner && !isReadOnly && !setupDone;
  // Teammates' changes after this flash on their rows (TeammateChangeFlash).
  const boardOpenedAt = useMountedAt();
  const roundProgress = useMemo(
    () =>
      new Map(
        workspace.rounds.map(r => [
          r.id,
          {
            solved: r.puzzles.filter(p => isSolvedStatus(p.status)).length,
            total: r.puzzles.length,
            statuses: roundPuzzlesInBoardOrder(r).map(p => p.status),
          },
        ])
      ),
    [workspace.rounds]
  );

  type Filterable = {
    id: string;
    name: string;
    tags: string[];
    importance: string | null;
    status: string | null;
    answer?: string | null;
    comment?: string | null;
  };
  const query = search.trim().toLowerCase();
  // Search looks at the name, answer, note and tags.
  const matchesSearch = (p: Filterable) =>
    query === "" ||
    p.name.toLowerCase().includes(query) ||
    (p.answer?.toLowerCase().includes(query) ?? false) ||
    (p.comment?.toLowerCase().includes(query) ?? false) ||
    p.tags.some(tag => tag.toLowerCase().includes(query));
  const matches = (p: Filterable) =>
    matchesSearch(p) &&
    (tags.length === 0 ||
      tags.some(tag => (tag === null ? p.tags.length === 0 : p.tags.includes(tag)))) &&
    (importances.length === 0 || importances.includes(p.importance)) &&
    (!hideObsolete || p.importance !== "obsolete") &&
    (!hideSolved || (p.status !== "solved" && p.status !== "backsolved")) &&
    (!onlyShowFavorites || favoriteSet.has(p.id));
  // A meta stays when it or any of its feeders (at any depth) match; its feeders are filtered too.
  type Meta = WorkspaceRoomState["rounds"][0]["topLevelMetaPuzzles"][0];
  const filterMeta = (meta: Meta): Meta | null => {
    const childPuzzles = filtered(
      meta.childPuzzles.flatMap(c =>
        c.isMetaPuzzle ? (filterMeta(c) ?? []) : matches(c) ? [c] : []
      ),
      () => true
    );
    const same =
      childPuzzles.length === meta.childPuzzles.length &&
      childPuzzles.every((c, i) => c === meta.childPuzzles[i]);
    if (hideSolvedMetas && isSolvedStatus(meta.status)) return null;
    if (childPuzzles.length === 0 && !matches(meta)) return null;
    return same ? meta : {...meta, childPuzzles};
  };
  const rounds = workspace.rounds.map(r => {
    const puzzles = filtered(r.puzzles, matches);
    const topLevelMetaPuzzles = r.topLevelMetaPuzzles.flatMap(meta => filterMeta(meta) ?? []);
    const metaPuzzles = filtered(
      r.metaPuzzles,
      meta => matches(meta) || meta.childPuzzles.some(matches)
    );
    const unassignedPuzzles = filtered(r.unassignedPuzzles, matches);
    return puzzles === r.puzzles &&
      unassignedPuzzles === r.unassignedPuzzles &&
      metaPuzzles === r.metaPuzzles &&
      topLevelMetaPuzzles.length === r.topLevelMetaPuzzles.length &&
      topLevelMetaPuzzles.every((meta, i) => meta === r.topLevelMetaPuzzles[i])
      ? r
      : {...r, puzzles, metaPuzzles, topLevelMetaPuzzles, unassignedPuzzles};
  });

  // The tree's expanded rows: every round, meta and unassigned group you haven't collapsed.
  const expandableIds = workspace.rounds.flatMap(r => [
    r.id,
    unassignedGroupId(r.id),
    ...r.metaPuzzles.map(meta => meta.id),
  ]);
  const expandableKey = expandableIds.join(",");
  const expandedKeys = useMemo(() => {
    const closed = new Set(collapsed);
    return new Set<Key>(expandableKey.split(",").filter(id => id && !closed.has(id)));
  }, [collapsed, expandableKey]);
  const onExpandedChange = (keys: Selection) => {
    if (boardScrollRef.current) animateRowMoves(boardScrollRef.current);
    setCollapsed(keys === "all" ? [] : expandableIds.filter(id => !keys.has(id)));
  };

  // --- Arrange mode: drag rounds and puzzles. Every row is shown (filters are paused).
  const {mutate: movePuzzle} = useMutation(workspaceMutations.puzzles.move());
  const {mutate: moveRound} = useMutation(workspaceMutations.rounds.move());
  const allPuzzles = new Map(workspace.rounds.flatMap(r => r.puzzles).map(p => [p.id, p] as const));
  const roundIds = new Set(workspace.rounds.map(r => r.id));
  const groupRound = new Map(workspace.rounds.map(r => [unassignedGroupId(r.id), r.id]));
  const draggingKey = useRef<string | null>(null);
  /** Whether `id` is `ancestorId` or feeds it (directly or through other metas). */
  const isWithin = (id: string, ancestorId: string) =>
    feedsInto(pid => allPuzzles.get(pid)?.parentPuzzleId, id, ancestorId);
  /** What dropping `key` on `target` does, or null if it can't go there. */
  const moveFor = (key: string, target: DropTarget) => {
    if (target.type !== "item") return null;
    const targetKey = String(target.key);
    const {dropPosition} = target;
    if (roundIds.has(key)) {
      return roundIds.has(targetKey) && dropPosition !== "on" && targetKey !== key
        ? {
            round: {
              id: key,
              place: dropPosition === "before" ? {before: targetKey} : {after: targetKey},
            },
          }
        : null;
    }
    const puzzle = allPuzzles.get(key);
    if (!puzzle) return null;
    const place = (id: string) => (dropPosition === "before" ? {before: id} : {after: id});
    if (roundIds.has(targetKey)) {
      return dropPosition === "on"
        ? {puzzle: {id: key, to: {roundId: targetKey}, place: {end: true as const}}}
        : null;
    }
    const groupRoundId = groupRound.get(targetKey);
    if (groupRoundId) {
      // On the group: an unassigned puzzle. Just above it: the last of the round's metas.
      if (dropPosition === "on" && !puzzle.isMetaPuzzle) {
        return {puzzle: {id: key, to: {roundId: groupRoundId}, place: {end: true as const}}};
      }
      if (dropPosition === "before" && puzzle.isMetaPuzzle) {
        return {puzzle: {id: key, to: {roundId: groupRoundId}, place: {end: true as const}}};
      }
      return null;
    }
    const over = allPuzzles.get(targetKey);
    if (!over || over.id === key) return null;
    if (dropPosition === "on") {
      return over.isMetaPuzzle && !isWithin(over.id, key)
        ? {puzzle: {id: key, to: {metaId: over.id}, place: {end: true as const}}}
        : null;
    }
    if (over.parentPuzzleId !== null && allPuzzles.has(over.parentPuzzleId)) {
      // Among a meta's feeders (a meta can feed a meta, but not one that feeds it).
      return isWithin(over.parentPuzzleId, key)
        ? null
        : {puzzle: {id: key, to: {metaId: over.parentPuzzleId}, place: place(over.id)}};
    }
    // Among a round's metas, or its unassigned puzzles: only with its own kind.
    return over.isMetaPuzzle === puzzle.isMetaPuzzle
      ? {puzzle: {id: key, to: {roundId: over.roundId}, place: place(over.id)}}
      : null;
  };
  const {dragAndDropHooks} = useDragAndDrop({
    isDisabled: !isArranging,
    getItems: keys => [...keys].map(key => ({"text/plain": String(key)})),
    getAllowedDropOperations: () => ["move"],
    onDragStart: e => {
      draggingKey.current = String([...e.keys][0] ?? "");
    },
    onDragEnd: () => {
      draggingKey.current = null;
    },
    getDropOperation: target =>
      draggingKey.current && moveFor(draggingKey.current, target) ? "move" : "cancel",
    onMove: e => {
      const key = [...e.keys][0];
      const move = key === undefined ? null : moveFor(String(key), e.target);
      if (move?.round) moveRound({workspaceSlug, ...move.round});
      if (move?.puzzle) movePuzzle({workspaceSlug, ...move.puzzle});
    },
    // What you're dragging, lifted off the board: a card with its name, tilted, with a shadow
    // (padded so the shadow is part of the drag image). The row left behind dims (styles.css).
    renderDragPreview: items => {
      const key = items[0]?.["text/plain"];
      const name =
        workspace.rounds.find(r => r.id === key)?.name ??
        workspace.rounds.flatMap(r => r.puzzles).find(p => p.id === key)?.name ??
        "";
      return (
        <div className="p-4">
          <div className="bg-surface text-foreground ring-separator max-w-72 rotate-2 truncate rounded-md px-3 py-2 text-sm font-semibold shadow-xl ring-1">
            {name}
          </div>
        </div>
      );
    },
    renderDropIndicator: target => (
      <DropIndicator
        target={target}
        className={({isDropTarget}) =>
          isDropTarget ? "bg-accent h-0.5 outline-none" : "h-0.5 bg-transparent outline-none"
        }
      />
    ),
  });
  const boardRounds = isArranging ? workspace.rounds : rounds;

  const clearFilters = () => {
    setHideSolved(false);
    setHideSolvedMetas(false);
    setOnlyShowFavorites(false);
    setHideObsolete(false);
    setTags([]);
    setImportances([]);
  };
  // Search or filters hide every puzzle: say so, rather than showing empty round headers.
  const nothingMatches =
    !isArranging &&
    workspace.rounds.some(r => r.puzzles.length > 0) &&
    // What the board shows, metas and unassigned puzzles: "Hide solved metas" drops a meta and its
    // feeders there without taking them out of `puzzles`.
    rounds.every(r => r.topLevelMetaPuzzles.length === 0 && r.unassignedPuzzles.length === 0);

  let filterCount = 0;
  if (tags.length > 0) filterCount += 1;
  if (hideSolved) filterCount += 1;
  if (hideObsolete) filterCount += 1;
  if (hideSolvedMetas) filterCount += 1;
  if (importances.length > 0) filterCount += 1;
  if (onlyShowFavorites) filterCount += 1;

  const importanceFilterOptions = [
    ...getPuzzleImportances(),
    {value: null, label: m.ws_board_none(), icon: <SignalIcon className="text-muted" />, color: ""},
  ];

  // Every tag to filter by: the workspace's, then any a puzzle still has that the workspace doesn't
  // (say, left from before a rename that missed it), so it can still be found and fixed.
  const filterTags = [
    ...new Set([
      ...workspace.tags,
      ...workspace.rounds.flatMap(r => r.puzzles.flatMap(p => p.tags)),
    ]),
  ];

  // Tags selection for the filter submenu (multiple-select keeps the menu open).
  const tagSelectionKeys = new Set<Key>(tags.map(tag => (tag === null ? NONE_KEY : tag)));
  const onTagSelectionChange = (keys: Selection) => {
    if (keys === "all") {
      setTags([...filterTags, null]);
      return;
    }
    setTags([...keys].map(fromKey));
  };

  const importanceSelectionKeys = new Set<Key>(
    importances.map(value => (value === null ? NONE_KEY : value))
  );
  const onImportanceSelectionChange = (keys: Selection) => {
    if (keys === "all") {
      setImportances([...getPuzzleImportances().map(i => i.value), null]);
      return;
    }
    setImportances([...keys].map(fromKey));
  };

  return (
    <div className="flex flex-1">
      <div className="relative flex-1">
        {/* Only the table scrolls; the search and filter row stays put above it. */}
        <div className="absolute inset-0 flex flex-col">
          <div className="flex min-h-0 flex-1 flex-col divide-y">
            {/* Search on the left; the filters people use most are one click, each showing at a
                glance whether it's on. With room (a wide screen) they sit beside the search;
                otherwise they get their own row below it, wrapping rather than hiding any off to
                the side. On phones that row scrolls sideways instead. Sized by the toolbar's own
                width (a container query), since the sidebar takes a share of the screen. */}
            <div
              data-tour="board-toolbar"
              className="@container flex shrink-0 flex-wrap items-center gap-2 p-2">
              <SearchField
                aria-label={m.ws_board_search_aria()}
                className="min-w-0 flex-1 sm:w-56 sm:flex-none lg:w-64"
                value={search}
                onChange={setSearch}>
                <SearchField.Group>
                  <SearchField.SearchIcon />
                  <SearchField.Input
                    ref={searchInputRef}
                    placeholder={m.ws_board_search_placeholder()}
                  />
                  <SearchField.ClearButton />
                  {!search && (
                    <Kbd className="me-2 hidden sm:inline-flex" aria-hidden="true">
                      <Kbd.Content>/</Kbd.Content>
                    </Kbd>
                  )}
                </SearchField.Group>
              </SearchField>
              <div
                role="toolbar"
                aria-label={m.ws_board_filters_aria()}
                className="order-last -mx-2 flex min-w-0 basis-full [scrollbar-width:none] items-center gap-1.5 overflow-x-auto px-2 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 @min-[80rem]:order-none @min-[80rem]:flex-1 @min-[80rem]:basis-0">
                <ToggleButton
                  size="sm"
                  variant="ghost"
                  className={FILTER_TOGGLE}
                  isSelected={hideSolved}
                  onChange={setHideSolved}>
                  <CircleCheckIcon />
                  {m.ws_board_filter_hide_solved()}
                </ToggleButton>
                <ToggleButton
                  size="sm"
                  variant="ghost"
                  className={FILTER_TOGGLE}
                  isSelected={hideSolvedMetas}
                  onChange={setHideSolvedMetas}>
                  <CircleCheckBigIcon />
                  {m.ws_board_filter_hide_solved_metas()}
                </ToggleButton>
                <ToggleButton
                  size="sm"
                  variant="ghost"
                  className={FILTER_TOGGLE}
                  isSelected={onlyShowFavorites}
                  onChange={setOnlyShowFavorites}>
                  <StarIcon />
                  {m.ws_board_filter_favorites()}
                </ToggleButton>
                <ToggleButton
                  size="sm"
                  variant="ghost"
                  className={FILTER_TOGGLE}
                  isSelected={hideObsolete}
                  onChange={setHideObsolete}>
                  {/* Not the importance's own bars icon: that one barely shows at this size. */}
                  <ArchiveIcon />
                  {m.ws_board_filter_hide_obsolete()}
                </ToggleButton>
                <Dropdown>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={cn("shrink-0", tags.length > 0 && FILTER_ON)}>
                    <TagIcon />
                    {tags.length > 0
                      ? m.ws_board_filter_tags_count({count: tags.length})
                      : m.ws_board_filter_tags()}
                    <ChevronDownIcon />
                  </Button>
                  <Dropdown.Popover className="w-fit">
                    <Dropdown.Menu
                      onAction={key => {
                        if (key === "tags-select-all") setTags([...filterTags, null]);
                        else if (key === "tags-reset") setTags([]);
                      }}>
                      <Dropdown.Section
                        selectionMode="multiple"
                        selectedKeys={tagSelectionKeys}
                        onSelectionChange={onTagSelectionChange}>
                        {filterTags.map(tag => (
                          <Dropdown.Item key={tag} id={tag} textValue={tag}>
                            <Dropdown.ItemIndicator />
                            <Label>{tag}</Label>
                          </Dropdown.Item>
                        ))}
                        <Dropdown.Item id={NONE_KEY} textValue={m.ws_board_filter_untagged()}>
                          <Dropdown.ItemIndicator />
                          <Label>{m.ws_board_filter_untagged()}</Label>
                        </Dropdown.Item>
                      </Dropdown.Section>
                      <Separator />
                      <Dropdown.Item
                        id="tags-select-all"
                        textValue={m.ws_board_filter_select_all()}>
                        <Label>{m.ws_board_filter_select_all()}</Label>
                      </Dropdown.Item>
                      <Dropdown.Item id="tags-reset" textValue={m.ws_board_filter_reset()}>
                        <Label>{m.ws_board_filter_reset()}</Label>
                      </Dropdown.Item>
                    </Dropdown.Menu>
                  </Dropdown.Popover>
                </Dropdown>
                <Dropdown>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={cn("shrink-0", importances.length > 0 && FILTER_ON)}>
                    <SignalIcon />
                    {importances.length > 0
                      ? m.ws_board_filter_importance_count({count: importances.length})
                      : m.ws_board_importance()}
                    <ChevronDownIcon />
                  </Button>
                  <Dropdown.Popover className="w-fit">
                    <Dropdown.Menu
                      onAction={key => {
                        if (key === "importance-select-all")
                          setImportances([
                            ...getPuzzleImportances().map(importance => importance.value),
                            null,
                          ]);
                        else if (key === "importance-reset") setImportances([]);
                      }}>
                      <Dropdown.Section
                        selectionMode="multiple"
                        selectedKeys={importanceSelectionKeys}
                        onSelectionChange={onImportanceSelectionChange}>
                        {importanceFilterOptions.map(importance => (
                          <Dropdown.Item
                            key={importance.value ?? NONE_KEY}
                            id={importance.value ?? NONE_KEY}
                            textValue={importance.label}
                            className={importance.color}>
                            <Dropdown.ItemIndicator />
                            {importance.icon}
                            <Label>{importance.label}</Label>
                          </Dropdown.Item>
                        ))}
                      </Dropdown.Section>
                      <Separator />
                      <Dropdown.Item
                        id="importance-select-all"
                        textValue={m.ws_board_filter_select_all()}>
                        <Label>{m.ws_board_filter_select_all()}</Label>
                      </Dropdown.Item>
                      <Dropdown.Item id="importance-reset" textValue={m.ws_board_filter_reset()}>
                        <Label>{m.ws_board_filter_reset()}</Label>
                      </Dropdown.Item>
                    </Dropdown.Menu>
                  </Dropdown.Popover>
                </Dropdown>
                {filterCount > 0 && (
                  <IconTooltip label={m.ws_board_clear_filters()}>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="shrink-0"
                      aria-label={m.ws_board_clear_filters()}
                      onPress={clearFilters}>
                      <XIcon />
                      <span className="hidden xl:inline">{m.ws_board_clear()}</span>
                    </Button>
                  </IconTooltip>
                )}
              </div>
              {/* The most common action, one click away (it asks where the puzzle goes). */}
              {!isReadOnly && workspace.rounds.length > 0 && (
                <Button
                  data-tour="add-puzzle"
                  size="sm"
                  // Kept at the right end when the filters move to their own row.
                  className="ms-auto shrink-0"
                  aria-label={m.ws_board_add_puzzle_aria()}
                  onPress={() => openDialog({kind: "add-puzzle"})}>
                  <PlusIcon />
                  <span className="max-sm:hidden">{m.ws_board_add_puzzle()}</span>
                </Button>
              )}
              {!isReadOnly && (
                <ToggleButton
                  data-tour="arrange"
                  size="sm"
                  variant="ghost"
                  className={cn(FILTER_TOGGLE, "max-sm:hidden")}
                  isSelected={isArranging}
                  onChange={setIsArranging}>
                  <MoveIcon />
                  {m.ws_board_arrange()}
                </ToggleButton>
              )}
              <SidebarDrawerButton workspaceSlug={workspaceSlug} rounds={rounds} />
              <TeamChatDrawerButton />
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="contents">
                {isArranging && (
                  <p className="bg-accent-soft text-accent-soft-foreground px-3 py-2 text-xs">
                    {m.ws_board_arrange_hint()}
                  </p>
                )}
                <ReadOnlyContext value={isReadOnly}>
                  <SearchContext value={query}>
                    <BoardOpenedAtContext value={boardOpenedAt}>
                      <RoundProgressContext value={roundProgress}>
                        <ArrangingContext value={isArranging}>
                          {/* Virtualized: only the rows in view are rendered, so an update (yours or a
                          teammate's) doesn't redraw the whole board. Scrolling reuses a row's elements
                          for another puzzle, so anything in a row that keeps state or animates a
                          change (answer draft, status spark, progress) is keyed by its puzzle or
                          round, to start fresh instead of carrying over or animating. The table is its own scroll box,
                          so it needs a definite height. */}
                          <div
                            ref={boardBoxRef}
                            className={cn(
                              "relative",
                              workspace.rounds.length === 0
                                ? "h-10 shrink-0"
                                : nothingMatches
                                  ? "max-h-1/2 shrink-0"
                                  : "min-h-0 flex-1"
                            )}
                            style={
                              nothingMatches
                                ? {height: HEADING_HEIGHT + boardRounds.length * ROW_HEIGHT}
                                : undefined
                            }>
                            <Virtualizer
                              layout={boardLayout}
                              layoutOptions={{
                                rowHeight: ROW_HEIGHT,
                                headingHeight: HEADING_HEIGHT,
                              }}>
                              <Table
                                data-tour="board"
                                data-narrow={isNarrow || undefined}
                                variant="secondary"
                                className="absolute inset-0 grid-rows-[minmax(0,1fr)] overflow-visible">
                                <Table.ScrollContainer className="h-full overflow-visible">
                                  <Table.Content
                                    ref={boardScrollRef}
                                    aria-label={m.ws_board_aria()}
                                    className="h-full overflow-auto text-xs"
                                    treeColumn="tree"
                                    expandedKeys={expandedKeys}
                                    onExpandedChange={onExpandedChange}
                                    // Always passed (React Aria can't add or drop them later); off outside Arrange.
                                    dragAndDropHooks={dragAndDropHooks}>
                                    <Table.Header className="bg-background">
                                      <Table.Column
                                        {...columnWidth(isPhone ? 0 : 32)}
                                        className={cn("h-full p-0", DESKTOP_ONLY)}
                                        aria-label={m.ws_board_column_hunt_link()}>
                                        <span className="sr-only">
                                          {m.ws_board_column_hunt_link()}
                                        </span>
                                      </Table.Column>
                                      <Table.Column
                                        id="tree"
                                        {...columnWidth(28)}
                                        className="h-full p-0"
                                        aria-label={m.ws_board_column_expand()}>
                                        <span className="sr-only">
                                          {m.ws_board_column_expand()}
                                        </span>
                                      </Table.Column>
                                      <Table.Column
                                        id="name"
                                        isRowHeader
                                        width={isPhone ? "1fr" : "2fr"}
                                        minWidth={isPhone ? 0 : 140}
                                        className={COLUMN}>
                                        {m.ws_board_column_name()}
                                      </Table.Column>
                                      <Table.Column
                                        width={isPhone ? 0 : "1fr"}
                                        minWidth={isPhone ? 0 : 100}
                                        maxWidth={isPhone ? 0 : 200}
                                        className={cn(COLUMN, PHONE_COLLAPSED)}>
                                        <span>{m.ws_board_column_answer()}</span>
                                      </Table.Column>
                                      <Table.Column {...columnWidth(112)} className={COLUMN}>
                                        {m.ws_board_column_status()}
                                      </Table.Column>
                                      <Table.Column
                                        {...columnWidth(isPhone ? 0 : 44)}
                                        className={cn(COLUMN, DESKTOP_ONLY)}
                                        aria-label={m.ws_board_importance()}>
                                        <SignalIcon className="size-4" aria-hidden />
                                      </Table.Column>
                                      <Table.Column
                                        width={isPhone ? 0 : "1fr"}
                                        minWidth={isPhone ? 0 : 72}
                                        className={cn(COLUMN, DESKTOP_ONLY)}>
                                        {m.ws_board_column_tags()}
                                      </Table.Column>
                                      <Table.Column
                                        data-tour="working-on"
                                        {...columnWidth(isPhone || isNarrow ? 0 : 112)}
                                        className={cn(COLUMN, DESKTOP_ONLY, NARROW_HIDDEN)}>
                                        {m.ws_board_column_working_on()}
                                      </Table.Column>
                                      <Table.Column
                                        {...columnWidth(
                                          isPhone ? PHONE_ACTIONS_WIDTH : ACTIONS_WIDTH
                                        )}
                                        className={COLUMN}
                                        aria-label={m.ws_board_column_actions()}>
                                        <div className="ms-auto flex items-center justify-end">
                                          {!isReadOnly && (
                                            <Tooltip delay={300}>
                                              <Button
                                                data-tour="add-round"
                                                variant="ghost"
                                                isIconOnly
                                                aria-label={m.ws_board_add_round()}
                                                onPress={() => openDialog({kind: "add-round"})}>
                                                <PlusIcon />
                                              </Button>
                                              <Tooltip.Content>
                                                {m.ws_board_add_round()}
                                              </Tooltip.Content>
                                            </Tooltip>
                                          )}
                                          {/* Holds the ⋯ menus' place so this + lines up with the rows' + buttons (phones have none). */}
                                          {!isReadOnly && (
                                            <span
                                              aria-hidden
                                              className={cn(
                                                buttonVariants({
                                                  variant: "ghost",
                                                  isIconOnly: true,
                                                }),
                                                "invisible max-md:hidden"
                                              )}
                                            />
                                          )}
                                        </div>
                                      </Table.Column>
                                    </Table.Header>
                                    <Table.Body
                                      items={boardRounds}
                                      // Only what the rows are rendered from: a change here re-renders every
                                      // row and cell. Round progress comes by context (only round rows read
                                      // it) and expansion through React Aria, so neither is listed.
                                      dependencies={[
                                        workspace.tags,
                                        favoriteSet,
                                        isArranging,
                                        isReadOnly,
                                      ]}>
                                      {round => (
                                        <BlackboardRound
                                          workspaceSlug={workspaceSlug}
                                          round={round}
                                          tags={workspace.tags}
                                          favoritePuzzleIds={favoriteSet}
                                        />
                                      )}
                                    </Table.Body>
                                  </Table.Content>
                                </Table.ScrollContainer>
                              </Table>
                            </Virtualizer>
                            {stuckRound && (
                              <StuckRoundLabel
                                name={stuckRound.name}
                                progress={roundProgress.get(stuckRound.id)}
                              />
                            )}
                          </div>
                        </ArrangingContext>
                      </RoundProgressContext>
                    </BoardOpenedAtContext>
                  </SearchContext>
                </ReadOnlyContext>
                {nothingMatches && (
                  // In the middle of the space under the table.
                  <EmptyState className="min-h-0 flex-1 justify-center py-16">
                    <EmptyState.Header>
                      <EmptyState.Media variant="icon">
                        <SearchXIcon />
                      </EmptyState.Media>
                      <EmptyState.Title>{m.ws_board_no_matches_title()}</EmptyState.Title>
                      <EmptyState.Description>
                        {query && filterCount > 0
                          ? m.ws_board_no_matches_search_and_filters()
                          : query
                            ? m.ws_board_no_matches_search({search: search.trim()})
                            : m.ws_board_no_matches_filters()}
                      </EmptyState.Description>
                    </EmptyState.Header>
                    <EmptyState.Content>
                      <Button
                        variant="secondary"
                        onPress={() => {
                          setSearch("");
                          clearFilters();
                        }}>
                        {query && filterCount > 0
                          ? m.ws_board_clear_search_and_filters()
                          : query
                            ? m.ws_board_clear_search()
                            : m.ws_board_clear_filters()}
                      </Button>
                    </EmptyState.Content>
                  </EmptyState>
                )}
                {workspace.rounds.length === 0 &&
                  (showSetup ? (
                    // A new workspace's owner, setup not finished: the steps (and the hunt's
                    // countdown above them), ending with the first round.
                    <div className="flex min-h-0 flex-1 flex-col items-center gap-10 overflow-y-auto px-4 py-10">
                      <Optional area="hunt countdown">
                        <HuntCountdown />
                      </Optional>
                      <Optional area="setup checklist" retry>
                        <SetupChecklist
                          workspaceSlug={workspaceSlug}
                          onAddRound={() => openDialog({kind: "add-round"})}
                        />
                      </Optional>
                    </div>
                  ) : (
                    // Say what goes here, with the first step one click away. In the middle of
                    // the board.
                    <EmptyState className="min-h-0 flex-1 justify-center py-16">
                      <EmptyState.Header>
                        {/* Before the hunt starts, a countdown to it in place of the icon. */}
                        <HuntCountdown
                          fallback={
                            <EmptyState.Media variant="icon">
                              <ListPlusIcon />
                            </EmptyState.Media>
                          }
                        />
                        <EmptyState.Title>{m.ws_board_empty_title()}</EmptyState.Title>
                        {/* How to start, unless nothing can be added. */}
                        {!isReadOnly && (
                          <EmptyState.Description>
                            {m.ws_board_empty_description()}
                          </EmptyState.Description>
                        )}
                      </EmptyState.Header>
                      {!isReadOnly && (
                        <EmptyState.Content>
                          <Button
                            data-tour="add-first-round"
                            onPress={() => openDialog({kind: "add-round"})}>
                            <PlusIcon />
                            {m.ws_board_add_round()}
                          </Button>
                        </EmptyState.Content>
                      )}
                    </EmptyState>
                  ))}
              </div>
            </div>
          </div>
        </div>
      </div>
      {/* The board works without it, should it fail. */}
      <Optional area="board sidebar">
        <AppSidebar workspaceSlug={workspaceSlug} rounds={rounds} />
      </Optional>
    </div>
  );
}

// Rows are memoized and take `tags` as a prop instead of reading the workspace context, so a
// websocket update only re-renders the rows whose data changed.
const BlackboardRound = memo(function BlackboardRound({
  workspaceSlug,
  round,
  tags,
  favoritePuzzleIds,
}: {
  workspaceSlug: string;
  round: WorkspaceRoomState["rounds"][0];
  tags: string[];
  favoritePuzzleIds: ReadonlySet<string>;
}) {
  const {mutate: updateRound} = useMutation(workspaceMutations.rounds.update());
  const isBeingCreated = useIsBeingCreated(round.id, orpc.rounds.create.mutationKey());
  const openDialog = useContext(OpenBoardDialogContext);
  const isArranging = useContext(ArrangingContext);
  const isReadOnly = useContext(ReadOnlyContext);
  // Across the whole round, regardless of the active filters.
  const progress = useContext(RoundProgressContext).get(round.id);
  const solvedCount = progress?.solved ?? 0;
  const puzzleCount = progress?.total ?? 0;
  // When the round's last puzzle is solved while you watch, its name and progress bar shine once
  // (styles.css). Not when the board opens on a round that's already done.
  const isDone = puzzleCount > 0 && solvedCount === puzzleCount;
  const [wasDone, setWasDone] = useState(isDone);
  const [shine, setShine] = useState(0);
  if (isDone !== wasDone) {
    setWasDone(isDone);
    if (isDone) setShine(count => count + 1);
  }

  // Metas, then the unassigned puzzles as one group (kept stable so rows aren't rebuilt).
  const children = useMemo<RoundChild[]>(
    () =>
      round.unassignedPuzzles.length > 0
        ? [
            ...round.topLevelMetaPuzzles,
            {
              id: unassignedGroupId(round.id),
              kind: "unassigned",
              roundId: round.id,
              puzzles: round.unassignedPuzzles,
            },
          ]
        : round.topLevelMetaPuzzles,
    [round.id, round.topLevelMetaPuzzles, round.unassignedPuzzles]
  );

  function onStatusChange(value: string | null) {
    if (round.status !== value) updateRound({workspaceSlug, id: round.id, status: value});
  }

  return (
    <Table.Row
      id={round.id}
      textValue={round.name}
      className="bg-surface-secondary text-foreground group">
      <Table.Cell className={cn("flex items-center p-0", DESKTOP_ONLY)}>
        {isArranging && <DragHandle label={round.name} />}
      </Table.Cell>
      <Table.Cell className={TREE_CELL}>
        {({isExpanded, hasChildItems}) => (
          <span className="flex justify-center">
            {hasChildItems && (
              <RowChevron
                label={m.ws_board_toggle_round({name: round.name})}
                isExpanded={isExpanded}
              />
            )}
          </span>
        )}
      </Table.Cell>
      {/* Over the Answer column too. */}
      <Table.Cell colSpan={2} className={cn(CELL, "relative")} textValue={round.name}>
        {({isExpanded}) => (
          <div className="flex w-full min-w-0 items-center gap-2">
            <TeammateChangeFlash key={round.id} roundId={round.id} />
            <JustAdded isBeingCreated={isBeingCreated} />
            {round.status === "solved" && <CheckIcon className="text-success size-3.5 shrink-0" />}
            <span
              key={shine}
              className={cn(
                "text-foreground truncate text-sm font-semibold",
                shine > 0 && "wow-shine-text"
              )}
              dir="auto">
              {round.name}
            </span>
            {/* Locked to the cell's right edge, so every round's progress lines up. */}
            {puzzleCount > 0 && (
              <div className="ms-auto flex shrink-0 items-center gap-2">
                {!isExpanded && progress && <RoundStatusDots statuses={progress.statuses} />}
                <ProgressBar
                  key={round.id}
                  aria-label={m.ws_board_round_progress_aria({
                    name: round.name,
                    solved: solvedCount,
                    total: puzzleCount,
                  })}
                  value={(solvedCount / puzzleCount) * 100}
                  size="sm"
                  color={solvedCount === puzzleCount ? "success" : "accent"}
                  // Phones: just the count, to leave the name room.
                  className="w-20 gap-0 max-md:hidden">
                  <ProgressBar.Track className="w-full">
                    {/* Fills smoothly as puzzles are solved. */}
                    <ProgressBar.Fill className="transition-[width] duration-700 ease-out motion-reduce:transition-none" />
                    {shine > 0 && (
                      <span key={shine} className="wow-shine-sweep" aria-hidden="true" />
                    )}
                  </ProgressBar.Track>
                </ProgressBar>
                {/* A fraction reads left to right in every language (NumberFlow lays itself out
                    left to right, so in RTL the "/total" would land on its other side). */}
                <span
                  dir="ltr"
                  className="text-muted min-w-[4ch] text-right text-xs tabular-nums"
                  aria-hidden="true">
                  <NumberFlow key={round.id} value={solvedCount} />/{puzzleCount}
                </span>
              </div>
            )}
          </div>
        )}
      </Table.Cell>
      <Table.Cell className={CELL}>
        <DeferredSelect
          key={round.id}
          aria-label={m.ws_board_round_status()}
          valueText={round.status === "solved" ? m.ws_board_solved() : m.ws_board_none()}
          value={round.status === "solved" ? m.ws_board_solved() : NO_STATUS}
          triggerClassName={SELECT_TRIGGER_CLASS}>
          {deferred => (
            <Select
              {...deferred}
              aria-label={m.ws_board_round_status()}
              value={round.status ?? NONE_KEY}
              onChange={value => onStatusChange(fromKey(value))}>
              <Select.Trigger className={SELECT_TRIGGER_CLASS}>
                <Select.Value>
                  {({state, defaultChildren}) =>
                    state.selectedKey === NONE_KEY ? NO_STATUS : defaultChildren
                  }
                </Select.Value>
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id={NONE_KEY} textValue={m.ws_board_none()}>
                    {m.ws_board_none()}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  <ListBox.Item
                    id="solved"
                    textValue={m.ws_board_solved()}
                    className={getBgColorClassNamesForPuzzleStatus("solved")}>
                    {m.ws_board_solved()}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                </ListBox>
              </Select.Popover>
            </Select>
          )}
        </DeferredSelect>
      </Table.Cell>
      <Table.Cell colSpan={3} className={cn(CELL, DESKTOP_ONLY)}>
        {null}
      </Table.Cell>
      <Table.Cell className={CELL}>
        <div className="-my-3 ms-auto flex items-center justify-end">
          {!isReadOnly && (
            <Tooltip delay={300}>
              <Button
                variant="ghost"
                isIconOnly
                isDisabled={isBeingCreated}
                aria-label={m.ws_board_add_puzzle_to({name: round.name})}
                // Phones have the toolbar's Add puzzle, and little room in the row.
                className="max-md:hidden"
                onPress={() => openDialog({kind: "add-puzzle", roundId: round.id})}>
                <PlusIcon />
              </Button>
              <Tooltip.Content>{m.ws_board_add_puzzle_to({name: round.name})}</Tooltip.Content>
            </Tooltip>
          )}
          {/* Everything in it changes the round. */}
          {!isReadOnly && (
            <Dropdown>
              <IconButton
                label={m.ws_board_actions_for({name: round.name})}
                data-tour="round-menu"
                data-tour-id={round.id}
                isDisabled={isBeingCreated}
                variant="ghost">
                <EllipsisIcon />
              </IconButton>
              <Dropdown.Popover className="w-fit" placement="bottom end">
                <Dropdown.Menu>
                  <Dropdown.Item
                    id="add-meta"
                    textValue={m.ws_board_menu_add_meta()}
                    onAction={() => openDialog({kind: "add-meta", roundId: round.id})}>
                    <Label>{m.ws_board_menu_add_meta()}</Label>
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="add-unassigned"
                    textValue={m.ws_board_menu_add_unassigned()}
                    onAction={() => openDialog({kind: "add-puzzle", roundId: round.id})}>
                    <Label>{m.ws_board_menu_add_unassigned()}</Label>
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="edit-round"
                    textValue={m.ws_board_menu_edit_round()}
                    onAction={() => openDialog({kind: "edit-round", round})}>
                    <Label>{m.ws_board_menu_edit_round()}</Label>
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="delete-round"
                    textValue={m.ws_board_menu_delete_round()}
                    variant="danger"
                    onAction={() =>
                      openDialog({
                        kind: "delete-round",
                        roundId: round.id,
                        roundName: round.name,
                        puzzleCount,
                      })
                    }>
                    <Label>{m.ws_board_menu_delete_round()}</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          )}
        </div>
      </Table.Cell>
      <Table.Collection items={children} dependencies={[tags, favoritePuzzleIds]}>
        {child =>
          "kind" in child ? (
            <BlackboardUnassigned
              workspaceSlug={workspaceSlug}
              group={child}
              tags={tags}
              favoritePuzzleIds={favoritePuzzleIds}
            />
          ) : (
            <BlackboardMetaPuzzle
              workspaceSlug={workspaceSlug}
              metaPuzzle={child}
              tags={tags}
              favoritePuzzleIds={favoritePuzzleIds}
            />
          )
        }
      </Table.Collection>
    </Table.Row>
  );
});

/** A round's unassigned puzzles, as one collapsible group. */
const BlackboardUnassigned = memo(function BlackboardUnassigned({
  workspaceSlug,
  group,
  tags,
  favoritePuzzleIds,
}: {
  workspaceSlug: string;
  group: UnassignedGroup;
  tags: string[];
  favoritePuzzleIds: ReadonlySet<string>;
}) {
  const openDialog = useContext(OpenBoardDialogContext);
  const isReadOnly = useContext(ReadOnlyContext);
  return (
    <Table.Row id={group.id} textValue={m.ws_board_unassigned()} className="group">
      <Table.Cell className={cn("flex items-center p-0", DESKTOP_ONLY)}>{null}</Table.Cell>
      <Table.Cell className={TREE_CELL}>
        {({isExpanded}) => (
          <span className="flex justify-center">
            <RowChevron
              label={m.ws_board_toggle_unassigned()}
              isExpanded={isExpanded}
              color="grey"
            />
          </span>
        )}
      </Table.Cell>
      <Table.Cell colSpan={6} className={CELL} textValue={m.ws_board_unassigned()}>
        <span className="font-semibold italic">{m.ws_board_unassigned()}</span>
      </Table.Cell>
      <Table.Cell className={CELL}>
        <div className="-my-3 ms-auto flex items-center justify-end">
          {/* Its only item moves puzzles. */}
          {!isReadOnly && (
            <Dropdown>
              <IconButton label={m.ws_board_actions_unassigned()} variant="ghost">
                <EllipsisIcon />
              </IconButton>
              <Dropdown.Popover className="w-fit" placement="bottom end">
                <Dropdown.Menu>
                  <Dropdown.Item
                    id="assign-all"
                    textValue={m.ws_board_menu_assign_all()}
                    onAction={() =>
                      openDialog({kind: "assign-unassigned", roundId: group.roundId})
                    }>
                    <Label>{m.ws_board_menu_assign_all()}</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          )}
        </div>
      </Table.Cell>
      <Table.Collection
        items={group.puzzles}
        dependencies={[tags, favoritePuzzleIds, group.puzzles.at(-1)?.id]}>
        {puzzle => (
          <BlackboardPuzzle
            color="grey"
            isLast={puzzle.id === group.puzzles.at(-1)?.id}
            workspaceSlug={workspaceSlug}
            puzzle={puzzle}
            tags={tags}
            isFavorite={favoritePuzzleIds.has(puzzle.id)}
          />
        )}
      </Table.Collection>
    </Table.Row>
  );
});

const BlackboardMetaPuzzle = memo(function BlackboardMetaPuzzle({
  workspaceSlug,
  metaPuzzle,
  tags,
  favoritePuzzleIds,
  parentId,
  outer = "",
  isLast = false,
}: {
  workspaceSlug: string;
  metaPuzzle: WorkspaceRoomState["rounds"][0]["topLevelMetaPuzzles"][0];
  tags: string[];
  favoritePuzzleIds: ReadonlySet<string>;
  /** The meta this one feeds, if it's inside another meta. */
  parentId?: string;
  outer?: OuterLines;
  /** The last of its parent's feeders. */
  isLast?: boolean;
}) {
  const {mutate: updatePuzzle} = useMutation(workspaceMutations.puzzles.update());
  const isPhone = useIsPhone();
  const update = (patch: Omit<RouterInputs["puzzles"]["update"], "workspaceSlug" | "id">) =>
    updatePuzzle({workspaceSlug, id: metaPuzzle.id, ...patch});
  const isBeingCreated = useIsBeingCreated(metaPuzzle.id);
  const openDialog = useContext(OpenBoardDialogContext);
  const isFavorite = favoritePuzzleIds.has(metaPuzzle.id);
  const toggleFavorite = useToggleFavorite(workspaceSlug);
  const color = metaColor(metaPuzzle.id);
  const isArranging = useContext(ArrangingContext);
  const isReadOnly = useContext(ReadOnlyContext);
  const presences = usePresences(metaPuzzle.id);
  // Inside another meta: its parent's line runs to it, after any lines from further out.
  const lines = parentId
    ? [
        ...outerLineKinds(outer),
        {color: metaColor(parentId), kind: isLast ? ("last" as const) : ("branch" as const)},
      ]
    : [];
  // What its feeders show in front of its own line: its parent's carries on unless it was last.
  const childOuter = parentId ? [outer, isLast ? "-" : parentId].filter(Boolean).join(" ") : "";
  const lastChildId = metaPuzzle.childPuzzles.at(-1)?.id;
  const chevron = ({isExpanded, hasChildItems}: {isExpanded: boolean; hasChildItems: boolean}) =>
    hasChildItems ? (
      <RowChevron
        label={m.ws_board_toggle_meta({name: metaPuzzle.name})}
        isExpanded={isExpanded}
        color={color}
      />
    ) : (
      <span className="size-2 rounded-full" style={{backgroundColor: color}} />
    );

  return (
    <Table.Row
      id={metaPuzzle.id}
      textValue={metaPuzzle.name}
      className={cn(
        "group group/row",
        ROW_COLOR_FADE,
        getRowClassNamesForStatus(metaPuzzle.status),
        getRowClassNamesForImportance(metaPuzzle.importance, metaPuzzle.status),
        isBeingCreated && "pointer-events-none cursor-wait opacity-70"
      )}>
      {/* Phones: no room for it; the row menu opens the hunt site instead. */}
      <Table.Cell className={cn("flex items-center p-0", DESKTOP_ONLY)}>
        {isArranging ? (
          <DragHandle label={metaPuzzle.name} />
        ) : (
          metaPuzzle.link && (
            <NativeTooltip label={m.ws_board_hunt_link_to({name: metaPuzzle.name})}>
              <a
                className={buttonVariants({variant: "ghost", isIconOnly: true})}
                aria-label={m.ws_board_hunt_link_to({name: metaPuzzle.name})}
                href={metaPuzzle.link}
                target="_blank"
                rel="noopener noreferrer">
                <PuzzleIcon className="text-muted group-hover/row:text-accent group-focus-within/row:text-accent transition-colors" />
              </a>
            </NativeTooltip>
          )
        )}
      </Table.Cell>
      <Table.Cell className={TREE_CELL}>
        {state =>
          lines.length > 0 ? (
            lines[0] && <TreeLine {...lines[0]} />
          ) : (
            <span className="flex justify-center">{chevron(state)}</span>
          )
        }
      </Table.Cell>
      <Table.Cell className={cn(CELL, "relative font-semibold")} textValue={metaPuzzle.name}>
        {state => (
          <>
            <TeammateChangeFlash key={metaPuzzle.id} puzzleId={metaPuzzle.id} />
            <JustAdded isBeingCreated={isBeingCreated} />
            <NameIndent lines={lines.slice(1)} />
            {lines.length > 0 && (
              <span className="me-1 flex w-6 shrink-0 justify-center">{chevron(state)}</span>
            )}
            <div className="flex min-w-0 items-center gap-2">
              <Link
                data-tour="puzzle-link"
                data-tour-id={metaPuzzle.id}
                to="/$workspaceSlug/puzzles/$puzzleId"
                params={{workspaceSlug, puzzleId: metaPuzzle.id}}
                title={metaPuzzle.name}
                className="-m-2 block min-w-0 truncate p-2 hover:underline">
                <SolvedMark status={metaPuzzle.status} />
                <SearchHighlight text={metaPuzzle.name} />
                <PhoneAnswer answer={metaPuzzle.answer} />
              </Link>
            </div>
          </>
        )}
      </Table.Cell>
      {/* Phones: shown under the name instead, so Status fits on screen. */}
      <Table.Cell className={cn(CELL, "relative", PHONE_COLLAPSED)}>
        <AnswerInput
          key={metaPuzzle.id}
          puzzleName={metaPuzzle.name}
          value={metaPuzzle.answer}
          count={metaPuzzle.answerCount}
          onCommit={answer => update({answer, ...solvedByAnswer(answer, metaPuzzle)})}
        />
      </Table.Cell>
      <Table.Cell className={CELL}>
        <PuzzleStatusSelect
          key={metaPuzzle.id}
          value={metaPuzzle.status}
          onChange={status => {
            if (status !== metaPuzzle.status) update({status});
          }}
          triggerClassName={SELECT_TRIGGER_CLASS}
        />
      </Table.Cell>
      <Table.Cell className={cn(CELL, DESKTOP_ONLY)}>
        <PuzzleImportanceSelect
          key={metaPuzzle.id}
          value={metaPuzzle.importance}
          onChange={importance => {
            if (importance !== metaPuzzle.importance) update({importance});
          }}
          triggerClassName={cn(
            IMPORTANCE_TRIGGER_CLASS,
            getImportanceCellClassNames(metaPuzzle.importance, metaPuzzle.status)
          )}
        />
      </Table.Cell>
      <Table.Cell className={cn(CELL, "p-0", DESKTOP_ONLY)}>
        <TagsCell
          key={metaPuzzle.id}
          puzzleName={metaPuzzle.name}
          value={metaPuzzle.tags}
          tags={tags}
          onCommit={next => update({tags: next})}
        />
      </Table.Cell>
      <Table.Cell className={cn(CELL, "py-1", DESKTOP_ONLY, NARROW_HIDDEN)}>
        <UserPresenceAvatars users={presences} />
      </Table.Cell>
      <Table.Cell className={CELL}>
        <div className="-my-3 ms-auto flex items-center justify-end">
          <FavoriteToggle
            isFavorite={isFavorite}
            onChange={value => toggleFavorite(metaPuzzle.id, value)}
          />
          {/* Lines up with the round row's +. */}
          {!isReadOnly && (
            <Tooltip delay={300}>
              <Button
                variant="ghost"
                isIconOnly
                aria-label={m.ws_board_add_feeder_to({name: metaPuzzle.name})}
                // Phones have the toolbar's Add puzzle, and little room in the row.
                className="max-md:hidden"
                onPress={() =>
                  openDialog({
                    kind: "add-puzzle",
                    roundId: metaPuzzle.roundId,
                    parentPuzzleId: metaPuzzle.id,
                  })
                }>
                <PlusIcon />
              </Button>
              <Tooltip.Content>{m.ws_board_add_feeder_to({name: metaPuzzle.name})}</Tooltip.Content>
            </Tooltip>
          )}
          {/* Read-only, only phones' favorite item is left (or nothing, so no menu). */}
          {(!isReadOnly || isPhone) && (
            <Dropdown>
              <IconButton
                label={m.ws_board_actions_for({name: metaPuzzle.name})}
                data-tour="meta-menu"
                data-tour-id={metaPuzzle.id}
                variant="ghost">
                <EllipsisIcon />
              </IconButton>
              <Dropdown.Popover className="w-fit" placement="bottom end">
                <Dropdown.Menu>
                  {/* Phones: the star isn't shown in the row (to keep it narrow), so it's here. Not
                    rendered at all elsewhere (hidden items would still be reachable by keyboard). */}
                  {isPhone && (
                    <Dropdown.Item
                      id="favorite"
                      textValue={
                        isFavorite ? m.ws_board_menu_unfavorite() : m.ws_board_menu_favorite()
                      }
                      onAction={() => toggleFavorite(metaPuzzle.id, !isFavorite)}>
                      <Label>
                        {isFavorite ? m.ws_board_menu_unfavorite() : m.ws_board_menu_favorite()}
                      </Label>
                    </Dropdown.Item>
                  )}
                  {isPhone && metaPuzzle.link && (
                    <Dropdown.Item
                      id="open-hunt-site"
                      textValue={m.ws_board_menu_open_hunt_site()}
                      href={metaPuzzle.link}
                      target="_blank">
                      <Label>{m.ws_board_menu_open_hunt_site()}</Label>
                    </Dropdown.Item>
                  )}
                  {!isReadOnly && (
                    <Dropdown.Item
                      id="add-feeding"
                      textValue={m.ws_board_menu_add_feeder()}
                      onAction={() =>
                        openDialog({
                          kind: "add-puzzle",
                          roundId: metaPuzzle.roundId,
                          parentPuzzleId: metaPuzzle.id,
                        })
                      }>
                      <Label>{m.ws_board_menu_add_feeder()}</Label>
                    </Dropdown.Item>
                  )}
                  {!isReadOnly && (
                    <Dropdown.Item
                      id="edit-meta"
                      textValue={m.ws_board_menu_edit_meta()}
                      onAction={() => openDialog({kind: "edit-puzzle", puzzle: metaPuzzle})}>
                      <Label>{m.ws_board_menu_edit_meta()}</Label>
                    </Dropdown.Item>
                  )}
                  {!isReadOnly && (
                    <Dropdown.Item
                      id="move-meta"
                      textValue={m.ws_board_menu_move()}
                      onAction={() => openDialog({kind: "move-puzzle", puzzle: metaPuzzle})}>
                      <Label>{m.ws_board_menu_move()}</Label>
                    </Dropdown.Item>
                  )}
                  {!isReadOnly && (
                    <Dropdown.Item
                      id="delete-meta"
                      textValue={m.ws_board_menu_delete_meta()}
                      variant="danger"
                      onAction={() => openDialog({kind: "delete-puzzle", puzzle: metaPuzzle})}>
                      <Label>{m.ws_board_menu_delete_meta()}</Label>
                    </Dropdown.Item>
                  )}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          )}
        </div>
      </Table.Cell>
      <Table.Collection
        items={metaPuzzle.childPuzzles}
        dependencies={[tags, favoritePuzzleIds, childOuter, lastChildId]}>
        {puzzle =>
          // A meta can feed another meta: it nests here, with its own feeders.
          puzzle.isMetaPuzzle ? (
            <BlackboardMetaPuzzle
              workspaceSlug={workspaceSlug}
              metaPuzzle={puzzle}
              tags={tags}
              favoritePuzzleIds={favoritePuzzleIds}
              parentId={metaPuzzle.id}
              outer={childOuter}
              isLast={puzzle.id === lastChildId}
            />
          ) : (
            <BlackboardPuzzle
              workspaceSlug={workspaceSlug}
              color={color}
              outer={childOuter}
              isLast={puzzle.id === lastChildId}
              puzzle={puzzle}
              tags={tags}
              isFavorite={favoritePuzzleIds.has(puzzle.id)}
            />
          )
        }
      </Table.Collection>
    </Table.Row>
  );
});

const BlackboardPuzzle = memo(function BlackboardPuzzle({
  workspaceSlug,
  puzzle,
  color,
  outer = "",
  isLast,
  tags,
  isFavorite,
}: {
  workspaceSlug: string;
  puzzle: WorkspaceRoomState["rounds"][0]["puzzles"][0];
  /** The colour of the meta it feeds (grey when unassigned). */
  color: string;
  outer?: OuterLines;
  /** The last of its meta's feeders. */
  isLast: boolean;
  tags: string[];
  isFavorite: boolean;
}) {
  const {mutate: updatePuzzle} = useMutation(workspaceMutations.puzzles.update());
  const isPhone = useIsPhone();
  const update = (patch: Omit<RouterInputs["puzzles"]["update"], "workspaceSlug" | "id">) =>
    updatePuzzle({workspaceSlug, id: puzzle.id, ...patch});
  const isBeingCreated = useIsBeingCreated(puzzle.id);
  const toggleFavorite = useToggleFavorite(workspaceSlug);
  const presences = usePresences(puzzle.id);
  const isArranging = useContext(ArrangingContext);
  const isReadOnly = useContext(ReadOnlyContext);
  const openDialog = useContext(OpenBoardDialogContext);
  const lines = [
    ...outerLineKinds(outer),
    {color, kind: isLast ? ("last" as const) : ("branch" as const)},
  ];

  return (
    <Table.Row
      id={puzzle.id}
      textValue={puzzle.name}
      className={cn(
        "group/row",
        ROW_COLOR_FADE,
        getRowClassNamesForStatus(puzzle.status),
        getRowClassNamesForImportance(puzzle.importance, puzzle.status),
        isBeingCreated && "pointer-events-none cursor-wait opacity-70"
      )}>
      {/* Phones: no room for it; the row menu opens the hunt site instead. */}
      <Table.Cell className={cn("flex items-center p-0", DESKTOP_ONLY)}>
        {isArranging ? (
          <DragHandle label={puzzle.name} />
        ) : (
          puzzle.link && (
            <NativeTooltip label={m.ws_board_hunt_link_to({name: puzzle.name})}>
              <a
                className={buttonVariants({variant: "ghost", isIconOnly: true})}
                aria-label={m.ws_board_hunt_link_to({name: puzzle.name})}
                href={puzzle.link}
                target="_blank"
                rel="noopener noreferrer">
                <PuzzleIcon className="text-muted group-hover/row:text-accent group-focus-within/row:text-accent transition-colors" />
              </a>
            </NativeTooltip>
          )
        )}
      </Table.Cell>
      <Table.Cell className={TREE_CELL}>{lines[0] && <TreeLine {...lines[0]} />}</Table.Cell>
      <Table.Cell className={cn(CELL, "relative")} textValue={puzzle.name}>
        <TeammateChangeFlash key={puzzle.id} puzzleId={puzzle.id} />
        <JustAdded isBeingCreated={isBeingCreated} />
        <NameIndent lines={lines.slice(1)} />
        <div className="flex min-w-0 items-center gap-2">
          <Link
            data-tour="puzzle-link"
            data-tour-id={puzzle.id}
            to="/$workspaceSlug/puzzles/$puzzleId"
            params={{workspaceSlug, puzzleId: puzzle.id}}
            title={puzzle.name}
            className="-m-2 block min-w-0 flex-1 truncate p-2 hover:underline">
            <SolvedMark status={puzzle.status} />
            <PuzzleName puzzleId={puzzle.id} name={puzzle.name}>
              <SearchHighlight text={puzzle.name} />
            </PuzzleName>
            <PhoneAnswer answer={puzzle.answer} />
          </Link>
          <VoiceRoomBadge room={puzzle.id} />
        </div>
      </Table.Cell>
      {/* Phones: shown under the name instead, so Status fits on screen. */}
      <Table.Cell className={cn(CELL, "relative", PHONE_COLLAPSED)}>
        <AnswerInput
          key={puzzle.id}
          puzzleName={puzzle.name}
          value={puzzle.answer}
          count={puzzle.answerCount}
          onCommit={answer => update({answer, ...solvedByAnswer(answer, puzzle)})}
        />
      </Table.Cell>
      <Table.Cell className={CELL}>
        <PuzzleStatusSelect
          key={puzzle.id}
          value={puzzle.status}
          onChange={status => {
            if (status !== puzzle.status) update({status});
          }}
          triggerClassName={PUZZLE_STATUS_TRIGGER_CLASS}
        />
      </Table.Cell>
      <Table.Cell className={cn(CELL, DESKTOP_ONLY)}>
        <PuzzleImportanceSelect
          key={puzzle.id}
          value={puzzle.importance}
          onChange={importance => {
            if (importance !== puzzle.importance) update({importance});
          }}
          triggerClassName={cn(
            IMPORTANCE_TRIGGER_CLASS,
            getImportanceCellClassNames(puzzle.importance, puzzle.status)
          )}
        />
      </Table.Cell>
      <Table.Cell className={cn(CELL, "p-0", DESKTOP_ONLY)}>
        <TagsCell
          key={puzzle.id}
          puzzleName={puzzle.name}
          value={puzzle.tags}
          tags={tags}
          onCommit={next => update({tags: next})}
        />
      </Table.Cell>
      <Table.Cell className={cn(CELL, "py-1", DESKTOP_ONLY, NARROW_HIDDEN)}>
        <UserPresenceAvatars users={presences} />
      </Table.Cell>
      <Table.Cell className={CELL}>
        <div className="-my-3 ms-auto flex items-center justify-end">
          <FavoriteToggle
            isFavorite={isFavorite}
            onChange={value => toggleFavorite(puzzle.id, value)}
          />
          {/* Read-only, only phones' favorite item is left (or nothing, so no menu). */}
          {(!isReadOnly || isPhone) && (
            <Dropdown>
              <IconButton label={m.ws_board_actions_for({name: puzzle.name})} variant="ghost">
                <EllipsisIcon />
              </IconButton>
              <Dropdown.Popover className="w-fit" placement="bottom end">
                <Dropdown.Menu>
                  {/* Phones: the star isn't shown in the row (to keep it narrow), so it's here. Not
                    rendered at all elsewhere (hidden items would still be reachable by keyboard). */}
                  {isPhone && (
                    <Dropdown.Item
                      id="favorite"
                      textValue={
                        isFavorite ? m.ws_board_menu_unfavorite() : m.ws_board_menu_favorite()
                      }
                      onAction={() => toggleFavorite(puzzle.id, !isFavorite)}>
                      <Label>
                        {isFavorite ? m.ws_board_menu_unfavorite() : m.ws_board_menu_favorite()}
                      </Label>
                    </Dropdown.Item>
                  )}
                  {isPhone && puzzle.link && (
                    <Dropdown.Item
                      id="open-hunt-site"
                      textValue={m.ws_board_menu_open_hunt_site()}
                      href={puzzle.link}
                      target="_blank">
                      <Label>{m.ws_board_menu_open_hunt_site()}</Label>
                    </Dropdown.Item>
                  )}
                  {!isReadOnly && (
                    <Dropdown.Item
                      id="edit-puzzle"
                      textValue={m.ws_board_menu_edit_puzzle()}
                      onAction={() => openDialog({kind: "edit-puzzle", puzzle})}>
                      <Label>{m.ws_board_menu_edit_puzzle()}</Label>
                    </Dropdown.Item>
                  )}
                  {!isReadOnly && (
                    <Dropdown.Item
                      id="move-puzzle"
                      textValue={m.ws_board_menu_move()}
                      onAction={() => openDialog({kind: "move-puzzle", puzzle})}>
                      <Label>{m.ws_board_menu_move()}</Label>
                    </Dropdown.Item>
                  )}
                  {!isReadOnly && (
                    <Dropdown.Item
                      id="delete-puzzle"
                      textValue={m.ws_board_menu_delete_puzzle()}
                      variant="danger"
                      onAction={() => openDialog({kind: "delete-puzzle", puzzle})}>
                      <Label>{m.ws_board_menu_delete_puzzle()}</Label>
                    </Dropdown.Item>
                  )}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          )}
        </div>
      </Table.Cell>
    </Table.Row>
  );
});
