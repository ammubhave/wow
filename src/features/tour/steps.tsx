import {type MessageLike, ParaglideMessage} from "@inlang/paraglide-js-react";

import type {TourKind, TourState} from "@/lib/tour-state";
import type {WorkspaceRoomState} from "@/lib/workspace-state";
import {m} from "@/paraglide/messages";

/**
 * The onboarding tours, as data. Each step points at a part of the page (a CSS selector, usually a
 * `data-tour` attribute) and says what it is; "tasks" wait for the person to do something (add a
 * round…) and can be done for them. See tour-provider.tsx for how they're played.
 */

type Puzzle = WorkspaceRoomState["rounds"][number]["puzzles"][number];

/** What steps can look at: the live workspace, and what the tour has made or picked. */
export type TourContext = {
  workspace: WorkspaceRoomState;
  state: TourState;
  isPhone: boolean;
  /** The puzzle page that's open, if any. */
  openPuzzleId: string | null;
  /** The round, meta and puzzle the tour points at (examples it made, or what's on the board). */
  roundId: string | null;
  metaId: string | null;
  puzzleId: string | null;
};

/** Which page a step is on. */
export type TourPage =
  /** Anywhere in the workspace (no page of its own). */
  | "any"
  | "board"
  /** The puzzle the tour picked (any puzzle page will do). */
  | "puzzle"
  /** The meta the tour picked, with its feeders. */
  | "meta";

export type TourTask = {
  /** Done yet? Moves on by itself the moment this turns true. */
  isDone: (ctx: TourContext) => boolean;
  /** What "Do it for me" does (see tour-provider.tsx). */
  doItForMe: "round" | "meta" | "feeders" | "open-puzzle";
};

export type TourStep = {
  id: string;
  page: TourPage;
  /** What to point at; none (or not found) shows the step in the middle of the page. */
  target?: (ctx: TourContext) => string | null | undefined;
  /** Spotlight this ancestor of the target instead (e.g. the whole row around a link). */
  expandTo?: string;
  title: () => string;
  body: (ctx: TourContext) => React.ReactNode;
  task?: TourTask;
  /** Leave the step out (e.g. a part of the page phones don't have). */
  skip?: (ctx: TourContext) => boolean;
  /** Skip it if its target isn't on the page (rather than showing it in the middle). */
  optional?: boolean;
};

const B = ({children}: {children?: React.ReactNode}) => (
  <strong className="text-foreground font-semibold">{children}</strong>
);

/** A message with `{#b}…{/b}` markup, the bold parts drawn with `<B>`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Msg = ({message, inputs}: {message: MessageLike<any, any, any>; inputs?: object}) => (
  <ParaglideMessage message={message} inputs={inputs ?? {}} markup={{b: B}} />
);

/** Names of the examples "Do it for me" makes (getters, so they follow the language). */
export const EXAMPLE_NAMES = {
  get round() {
    return m.core_tour_example_round();
  },
  get meta() {
    return m.core_tour_example_meta();
  },
  get puzzles() {
    return [m.core_tour_example_puzzle({number: 1}), m.core_tour_example_puzzle({number: 2})];
  },
};

export const allPuzzles = (workspace: WorkspaceRoomState): Puzzle[] =>
  workspace.rounds.flatMap(round => round.puzzles);

const onPhone = (ctx: TourContext) => ctx.isPhone;
const noPuzzle = (ctx: TourContext) => ctx.puzzleId === null;

// --- Steps both tours share ----------------------------------------------------------------------

const toolbar: TourStep = {
  id: "toolbar",
  page: "board",
  target: () => "[data-tour=board-toolbar]",
  title: () => m.core_tour_toolbar_title(),
  body: ctx => (
    <>
      {m.core_tour_toolbar_search()}
      {ctx.isPhone ? null : (
        <>
          {" "}
          <Msg message={m.core_tour_toolbar_slash} />
        </>
      )}{" "}
      {m.core_tour_toolbar_filters()}
    </>
  ),
};

const workingOn: TourStep = {
  id: "working-on",
  page: "board",
  target: () => "[data-tour=working-on]",
  title: () => m.core_tour_working_on_title(),
  body: () => <>{m.core_tour_working_on_body()}</>,
  skip: onPhone,
};

const teamChat: TourStep = {
  id: "team-chat",
  page: "board",
  target: ctx => (ctx.isPhone ? "[data-tour=team-chat-button]" : "[data-tour=team-chat]"),
  title: () => m.core_tour_team_chat_title(),
  body: ctx => (
    <>
      <Msg message={m.core_tour_team_chat_body} />
      {ctx.isPhone ? ` ${m.core_tour_tap_to_open_it()}` : ""} {m.core_tour_team_chat_own()}
    </>
  ),
};

const headerTools: TourStep = {
  id: "header-tools",
  page: "any",
  target: () => "[data-tour=lobby]",
  title: () => m.core_tour_header_tools_title(),
  body: () => <Msg message={m.core_tour_header_tools_body} />,
};

const openPuzzle: TourStep = {
  id: "open-puzzle",
  page: "board",
  target: ctx => ctx.puzzleId && `[data-tour=puzzle-link][data-tour-id="${ctx.puzzleId}"]`,
  title: () => m.core_tour_open_puzzle_title(),
  body: ctx => {
    const name = allPuzzles(ctx.workspace).find(p => p.id === ctx.puzzleId)?.name;
    return name ? (
      <Msg message={m.core_tour_open_puzzle_body_named} inputs={{name}} />
    ) : (
      <>{m.core_tour_open_puzzle_body()}</>
    );
  },
  task: {isDone: ctx => ctx.openPuzzleId !== null, doItForMe: "open-puzzle"},
  skip: noPuzzle,
};

const puzzleViews: TourStep = {
  id: "puzzle-views",
  page: "puzzle",
  target: () => "[data-tour=puzzle-views]",
  title: () => m.core_tour_puzzle_views_title(),
  body: ctx => (
    <>
      {m.core_tour_puzzle_views_body()}
      {ctx.isPhone ? (
        <>
          {" "}
          <Msg message={m.core_tour_puzzle_views_phone} />
        </>
      ) : null}
    </>
  ),
  skip: noPuzzle,
};

const puzzleTools: TourStep = {
  id: "puzzle-tools",
  page: "puzzle",
  target: () => '[aria-label="Puzzle tools"]',
  title: () => m.core_tour_puzzle_tools_title(),
  body: () => <Msg message={m.core_tour_puzzle_tools_body} />,
  skip: noPuzzle,
  optional: true,
};

const puzzleInfo: TourStep = {
  id: "puzzle-info",
  page: "puzzle",
  target: () => "[data-tour=puzzle-info]",
  title: () => m.core_tour_puzzle_info_title(),
  body: () => <Msg message={m.core_tour_puzzle_info_body} />,
  skip: ctx => noPuzzle(ctx) || ctx.isPhone,
};

const iHelped: TourStep = {
  id: "i-helped",
  page: "puzzle",
  target: () => "[data-tour=i-helped]",
  title: () => m.core_tour_i_helped_title(),
  body: () => <Msg message={m.core_tour_i_helped_body} />,
  skip: ctx => noPuzzle(ctx) || ctx.isPhone,
  optional: true,
};

const guesses: TourStep = {
  id: "guesses",
  page: "puzzle",
  target: () => "section[aria-label=Guesses]",
  title: () => m.core_tour_guesses_title(),
  body: () => <Msg message={m.core_tour_guesses_body} />,
  skip: ctx => noPuzzle(ctx) || ctx.isPhone,
  optional: true,
};

const puzzleVoice: TourStep = {
  id: "puzzle-voice",
  page: "puzzle",
  target: () => "[data-tour=voice-strip]",
  title: () => m.core_tour_puzzle_voice_title(),
  body: () => <>{m.core_tour_puzzle_voice_body()}</>,
  skip: ctx => noPuzzle(ctx) || ctx.isPhone,
  optional: true,
};

const timer: TourStep = {
  id: "timer",
  page: "puzzle",
  target: () => "[data-tour=timer]",
  title: () => m.core_tour_timer_title(),
  body: () => <>{m.core_tour_timer_body()}</>,
  skip: noPuzzle,
};

const wrapUp = (kind: TourKind): TourStep => ({
  id: "done",
  page: "any",
  target: ctx => (ctx.isPhone ? undefined : "[data-tour=sections]"),
  title: () => m.core_tour_done_title(),
  body: ctx => {
    // The examples "Do it for me" made that are still on the board.
    const {roundId, metaId, puzzleIds = []} = ctx.state.examples ?? {};
    const exampleIds = new Set([roundId, metaId, ...puzzleIds]);
    const examples = [
      ...ctx.workspace.rounds.filter(round => exampleIds.has(round.id)),
      ...allPuzzles(ctx.workspace).filter(puzzle => exampleIds.has(puzzle.id)),
    ].map(item => item.name);
    return (
      <>
        <Msg message={m.core_tour_done_tabs} />
        {kind === "captain" ? <> {m.core_tour_done_captain()}</> : null}{" "}
        {m.core_tour_done_restart()}
        {examples.length > 0 ? (
          <> {m.core_tour_done_examples({examples: examples.join(", ")})}</>
        ) : null}{" "}
        {m.core_tour_done_happy()}
      </>
    );
  },
});

// --- The captain's tour: setting up, then everything else ---------------------------------------

const CAPTAIN: TourStep[] = [
  {
    id: "welcome",
    page: "any",
    title: () => m.core_tour_captain_welcome_title(),
    body: () => <>{m.core_tour_captain_welcome_body()}</>,
  },
  {
    id: "add-round",
    page: "board",
    target: ctx =>
      ctx.workspace.rounds.length === 0 ? "[data-tour=add-first-round]" : "[data-tour=add-round]",
    title: () => m.core_tour_add_round_title(),
    body: ctx =>
      ctx.workspace.rounds.length === 0 ? (
        <Msg message={m.core_tour_add_round_first} />
      ) : (
        <Msg message={m.core_tour_add_round_plus} />
      ),
    task: {isDone: ctx => ctx.workspace.rounds.length > 0, doItForMe: "round"},
  },
  {
    id: "add-meta",
    page: "board",
    target: ctx => ctx.roundId && `[data-tour=round-menu][data-tour-id="${ctx.roundId}"]`,
    title: () => m.core_tour_add_meta_title(),
    body: () => <Msg message={m.core_tour_add_meta_body} />,
    task: {isDone: ctx => allPuzzles(ctx.workspace).some(p => p.isMetaPuzzle), doItForMe: "meta"},
  },
  {
    id: "add-feeder",
    page: "board",
    target: ctx => ctx.metaId && `[data-tour=meta-menu][data-tour-id="${ctx.metaId}"]`,
    title: () => m.core_tour_add_feeder_title(),
    body: () => <Msg message={m.core_tour_add_feeder_body} />,
    task: {
      isDone: ctx => allPuzzles(ctx.workspace).some(p => !p.isMetaPuzzle && p.parentPuzzleId),
      doItForMe: "feeders",
    },
  },
  {
    id: "row",
    page: "board",
    target: ctx => ctx.puzzleId && `[data-tour=puzzle-link][data-tour-id="${ctx.puzzleId}"]`,
    expandTo: "[role=row]",
    title: () => m.core_tour_row_title(),
    body: ctx => <Msg message={ctx.isPhone ? m.core_tour_row_body_phone : m.core_tour_row_body} />,
    skip: noPuzzle,
  },
  toolbar,
  workingOn,
  {
    id: "sidebar",
    page: "board",
    target: ctx => (ctx.isPhone ? "[data-tour=sidebar-button]" : "[data-tour=sidebar]"),
    title: () => m.core_tour_sidebar_title(),
    body: ctx => (
      <>
        <Msg message={m.core_tour_sidebar_body} />
        {ctx.isPhone ? ` ${m.core_tour_tap_to_open_them()}` : ""}
      </>
    ),
  },
  teamChat,
  {
    id: "sections",
    page: "any",
    target: () => "[data-tour=sections]",
    title: () => m.core_tour_sections_title(),
    body: () => <Msg message={m.core_tour_sections_body} />,
    skip: onPhone,
  },
  headerTools,
  openPuzzle,
  puzzleViews,
  puzzleTools,
  puzzleInfo,
  iHelped,
  guesses,
  puzzleVoice,
  timer,
  {
    id: "meta-row",
    page: "board",
    target: ctx => ctx.metaId && `[data-tour=puzzle-link][data-tour-id="${ctx.metaId}"]`,
    expandTo: "[role=row]",
    title: () => m.core_tour_meta_row_title(),
    body: () => <>{m.core_tour_meta_row_body()}</>,
    skip: ctx => ctx.metaId === null,
  },
  {
    id: "feeder-answers",
    page: "meta",
    target: () => "section[aria-label='Feeder answers']",
    title: () => m.core_tour_feeder_answers_title(),
    body: () => <Msg message={m.core_tour_feeder_answers_body} />,
    skip: ctx => ctx.metaId === null,
    optional: true,
  },
  wrapUp("captain"),
];

// --- The solver's tour: finding your way around (nothing to set up) ------------------------------

const SOLVER: TourStep[] = [
  {
    id: "welcome",
    page: "any",
    title: () => m.core_tour_solver_welcome_title(),
    body: () => <>{m.core_tour_solver_welcome_body()}</>,
  },
  {
    id: "board",
    page: "board",
    target: ctx =>
      ctx.workspace.rounds.length > 0 ? "[data-tour=board]" : "[data-tour=add-first-round]",
    title: () => m.core_tour_board_title(),
    body: () => <Msg message={m.core_tour_board_body} />,
  },
  toolbar,
  workingOn,
  teamChat,
  headerTools,
  openPuzzle,
  puzzleViews,
  puzzleTools,
  puzzleInfo,
  iHelped,
  guesses,
  puzzleVoice,
  timer,
  wrapUp("solver"),
];

export const TOURS: Record<TourKind, TourStep[]> = {captain: CAPTAIN, solver: SOLVER};
