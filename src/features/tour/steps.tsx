import type {TourKind, TourState} from "@/lib/tour-state";
import type {WorkspaceRoomState} from "@/lib/workspace-state";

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
  title: string;
  body: (ctx: TourContext) => React.ReactNode;
  task?: TourTask;
  /** Leave the step out (e.g. a part of the page phones don't have). */
  skip?: (ctx: TourContext) => boolean;
  /** Skip it if its target isn't on the page (rather than showing it in the middle). */
  optional?: boolean;
};

const B = ({children}: {children: React.ReactNode}) => (
  <strong className="text-foreground font-semibold">{children}</strong>
);

export const EXAMPLE_NAMES = {
  round: "Example round",
  meta: "Example meta",
  puzzles: ["Example puzzle 1", "Example puzzle 2"],
} as const;

export const allPuzzles = (workspace: WorkspaceRoomState): Puzzle[] =>
  workspace.rounds.flatMap(round => round.puzzles);

const onPhone = (ctx: TourContext) => ctx.isPhone;
const noPuzzle = (ctx: TourContext) => ctx.puzzleId === null;

// --- Steps both tours share ----------------------------------------------------------------------

const toolbar: TourStep = {
  id: "toolbar",
  page: "board",
  target: () => "[data-tour=board-toolbar]",
  title: "Find puzzles",
  body: ctx => (
    <>
      Search by name, answer or tag.
      {ctx.isPhone ? null : (
        <>
          {" "}
          Press <B>/</B> to start a search.
        </>
      )}{" "}
      Use the filters to hide solved puzzles or show only favorites or one tag.
    </>
  ),
};

const workingOn: TourStep = {
  id: "working-on",
  page: "board",
  target: () => "[data-tour=working-on]",
  title: "Who is working on what",
  body: () => (
    <>Each row shows who has the puzzle open. Use it to join other solvers or find a free puzzle.</>
  ),
  skip: onPhone,
};

const teamChat: TourStep = {
  id: "team-chat",
  page: "board",
  target: ctx => (ctx.isPhone ? "[data-tour=team-chat-button]" : "[data-tour=team-chat]"),
  title: "Team chat and the lobby call",
  body: ctx => (
    <>
      The team chat is for the whole team. Above it is the <B>lobby call</B>.
      {ctx.isPhone ? " Tap this button to open it." : ""} Each puzzle also has its own chat and
      call.
    </>
  ),
};

const headerTools: TourStep = {
  id: "header-tools",
  page: "any",
  target: () => "[data-tour=lobby]",
  title: "Calls and notifications",
  body: () => (
    <>
      The <B>headphones</B> join the lobby call. The <B>bell</B> shows your notifications. Press{" "}
      <B>⌘K</B> (Ctrl K) to go to any puzzle or page.
    </>
  ),
};

const openPuzzle: TourStep = {
  id: "open-puzzle",
  page: "board",
  target: ctx => ctx.puzzleId && `[data-tour=puzzle-link][data-tour-id="${ctx.puzzleId}"]`,
  title: "Open a puzzle",
  body: ctx => {
    const name = allPuzzles(ctx.workspace).find(p => p.id === ctx.puzzleId)?.name;
    return <>Click {name ? <B>{name}</B> : "the name of a puzzle"} to open it.</>;
  },
  task: {isDone: ctx => ctx.openPuzzleId !== null, doItForMe: "open-puzzle"},
  skip: noPuzzle,
};

const puzzleViews: TourStep = {
  id: "puzzle-views",
  page: "puzzle",
  target: () => "[data-tour=puzzle-views]",
  title: "Sheet and whiteboard",
  body: ctx => (
    <>
      Each puzzle has a shared sheet and a shared whiteboard.
      {ctx.isPhone ? (
        <>
          {" "}
          On a phone, <B>Chat</B> and <B>Info</B> are tabs here too.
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
  title: "Puzzle formulas",
  body: () => (
    <>
      <B>Puzzle tools</B> shows formulas for indexing, anagrams, word matching and ciphers.
    </>
  ),
  skip: noPuzzle,
  optional: true,
};

const puzzleInfo: TourStep = {
  id: "puzzle-info",
  page: "puzzle",
  target: () => "[data-tour=puzzle-info]",
  title: "Answer and status",
  body: () => (
    <>
      Type the confirmed answer here. This marks the puzzle <B>Solved</B> and tells the team. Until
      then, set the <B>status</B>.
    </>
  ),
  skip: ctx => noPuzzle(ctx) || ctx.isPhone,
};

const iHelped: TourStep = {
  id: "i-helped",
  page: "puzzle",
  target: () => "[data-tour=i-helped]",
  title: "Take credit",
  body: () => (
    <>
      If you worked on this puzzle, press <B>I helped</B>. It counts in your stats and awards.
    </>
  ),
  skip: ctx => noPuzzle(ctx) || ctx.isPhone,
  optional: true,
};

const guesses: TourStep = {
  id: "guesses",
  page: "puzzle",
  target: () => "section[aria-label=Guesses]",
  title: "The guess queue",
  body: () => (
    <>
      To try an answer, add it in <B>Guesses</B>. The person who calls in answers sees each guess
      and records the result.
    </>
  ),
  skip: ctx => noPuzzle(ctx) || ctx.isPhone,
  optional: true,
};

const puzzleVoice: TourStep = {
  id: "puzzle-voice",
  page: "puzzle",
  target: () => "[data-tour=voice-strip]",
  title: "Talk it through",
  body: () => (
    <>This is the call for this puzzle. You stay in the call when you go to other pages.</>
  ),
  skip: ctx => noPuzzle(ctx) || ctx.isPhone,
  optional: true,
};

const timer: TourStep = {
  id: "timer",
  page: "puzzle",
  target: () => "[data-tour=timer]",
  title: "Your time on it",
  body: () => (
    <>This counts your time on the puzzle while its tab is open. It goes into your stats.</>
  ),
  skip: noPuzzle,
};

const wrapUp = (kind: TourKind): TourStep => ({
  id: "done",
  page: "any",
  target: ctx => (ctx.isPhone ? undefined : "[data-tour=sections]"),
  title: "You are ready",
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
        Use these tabs to open <B>Stats</B>, the <B>Activity log</B>, <B>Settings</B> and{" "}
        <B>Help</B>.
        {kind === "captain" ? (
          <> In Settings, copy the invitation link and connect Drive or Discord.</>
        ) : null}{" "}
        You can start this tour again from Help.
        {examples.length > 0 ? (
          <> Delete or rename the examples ({examples.join(", ")}) from their row menus.</>
        ) : null}{" "}
        Happy hunting!
      </>
    );
  },
});

// --- The captain's tour: setting up, then everything else ---------------------------------------

const CAPTAIN: TourStep[] = [
  {
    id: "welcome",
    page: "any",
    title: "Welcome to your workspace",
    body: () => (
      <>
        This 3-minute tour shows how to add a round, a meta and a puzzle. You can do each step, or
        let the tour do it.
      </>
    ),
  },
  {
    id: "add-round",
    page: "board",
    target: ctx =>
      ctx.workspace.rounds.length === 0 ? "[data-tour=add-first-round]" : "[data-tour=add-round]",
    title: "Add a round",
    body: ctx =>
      ctx.workspace.rounds.length === 0 ? (
        <>
          Click <B>Add a round</B> and type the name of the round.
        </>
      ) : (
        <>
          Click the <B>+</B> at the right end of the header row.
        </>
      ),
    task: {isDone: ctx => ctx.workspace.rounds.length > 0, doItForMe: "round"},
  },
  {
    id: "add-meta",
    page: "board",
    target: ctx => ctx.roundId && `[data-tour=round-menu][data-tour-id="${ctx.roundId}"]`,
    title: "Add a meta",
    body: () => (
      <>
        The answers of a round go into its <B>meta</B>. Click <B>⋯</B> on this round, then{" "}
        <B>Add a meta</B>.
      </>
    ),
    task: {isDone: ctx => allPuzzles(ctx.workspace).some(p => p.isMetaPuzzle), doItForMe: "meta"},
  },
  {
    id: "add-feeder",
    page: "board",
    target: ctx => ctx.metaId && `[data-tour=meta-menu][data-tour-id="${ctx.metaId}"]`,
    title: "Add a puzzle",
    body: () => (
      <>
        Click <B>⋯</B> on the meta, then <B>Add a feeder</B>. Paste the link to the puzzle from the
        hunt site.
      </>
    ),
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
    title: "Each puzzle is a row",
    body: ctx => (
      <>
        Change the answer, <B>status</B>
        {ctx.isPhone ? "" : ", importance and tags"} here. To change the order, use <B>Arrange</B>.
      </>
    ),
    skip: noPuzzle,
  },
  toolbar,
  workingOn,
  {
    id: "sidebar",
    page: "board",
    target: ctx => (ctx.isPhone ? "[data-tour=sidebar-button]" : "[data-tour=sidebar]"),
    title: "Notes, progress and announcements",
    body: ctx => (
      <>
        The <B>notes</B> are for the whole team. The squares show the status of each puzzle. The{" "}
        <B>megaphone</B> sends an announcement to everyone.
        {ctx.isPhone ? " Tap this button to open them." : ""}
      </>
    ),
  },
  teamChat,
  {
    id: "sections",
    page: "any",
    target: () => "[data-tour=sections]",
    title: "The rest of the workspace",
    body: () => (
      <>
        Use these tabs to open the board, <B>Stats</B>, the <B>Activity log</B>, <B>Settings</B> and{" "}
        <B>Help</B>. The last tab is the last puzzle you opened.
      </>
    ),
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
    title: "How metas work",
    body: () => (
      <>The feeders of a meta are under it. Their answers show on the page of the meta.</>
    ),
    skip: ctx => ctx.metaId === null,
  },
  {
    id: "feeder-answers",
    page: "meta",
    target: () => "section[aria-label='Feeder answers']",
    title: "Feeder answers",
    body: () => (
      <>
        This shows the answer of each feeder. <B>Copy table</B> copies them to paste into the sheet.
      </>
    ),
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
    title: "Welcome to the team's workspace",
    body: () => <>This 2-minute tour shows the board, a puzzle page, calls and the guess queue.</>,
  },
  {
    id: "board",
    page: "board",
    target: ctx =>
      ctx.workspace.rounds.length > 0 ? "[data-tour=board]" : "[data-tour=add-first-round]",
    title: "The board",
    body: () => (
      <>
        The board shows each round and puzzle with its answer and <B>status</B>. You can edit them
        here.
      </>
    ),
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
