import {FloatingToc, Timeline} from "@heroui-pro/react";
import {
  Avatar,
  Button,
  buttonVariants,
  Chip,
  Dropdown,
  Label,
  Separator,
  Skeleton,
  Spinner,
  Tooltip,
} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {useSuspenseInfiniteQuery} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {
  ArrowDownToLineIcon,
  CircleCheckIcon,
  CircleIcon,
  FunnelIcon,
  KeyRoundIcon,
  LogInIcon,
  OctagonAlertIcon,
  ChartColumnIcon,
  PlusIcon,
  SignalIcon,
  TrashIcon,
  TriangleAlertIcon,
  UsersIcon,
} from "lucide-react";
import {lazy, Suspense, useEffect, useState} from "react";
import type {Key, Selection} from "react-aria-components";
import {useInView} from "react-intersection-observer";
import {cn} from "tailwind-variants";
import {useFormatter, useNow} from "use-intl";
import {useLocalStorage} from "usehooks-ts";

import {PageTitle, READING_WIDTH} from "@/components/page";
import {PuzzleContributorAvatars} from "@/components/puzzle-contributors";
import {gravatarUrl, UserHoverCard} from "@/components/user-hover-card";
import {useWorkspace} from "@/hooks/use-workspace";
import {type MergedEntry, mergeActivity} from "@/lib/activity-merge";
import {formatAnswers} from "@/lib/answers";
import {ARRIVE_FROM_TOP, useMountedAt} from "@/lib/arrivals";
import {displayUser} from "@/lib/deleted-user";
import {orpc} from "@/lib/orpc";
import {getPuzzleImportance} from "@/lib/puzzleImportances";
import {getPuzzleStatusGroups, getPuzzleStatusOptions} from "@/lib/puzzleStatuses";
import {m} from "@/paraglide/messages";
import type {ActivityLogCursor, WorkspaceRoomState} from "@/server/do/workspace";

import {RelativeTime} from "./activity-log";

// Recharts is large; load the chart only on this page.
const SolvesChart = lazy(() => import("./solves-chart"));

type Entry = WorkspaceRoomState["activityLogEntries"][number];
type TimelineStatus = "default" | "current" | "success" | "warning" | "danger" | "muted";

const EVENT_TYPES = [
  {id: "solves", label: () => m.ca_feed_type_solves()},
  {id: "status", label: () => m.ca_feed_type_status()},
  {id: "answers", label: () => m.ca_feed_type_answers()},
  {id: "board", label: () => m.ca_feed_type_board()},
  {id: "members", label: () => m.ca_feed_type_members()},
] as const;
type Filter = "all" | (typeof EVENT_TYPES)[number]["id"];

const isSolved = (status: string | null | undefined) =>
  status === "solved" || status === "backsolved";

function statusLabel(status: string | null) {
  return (
    getPuzzleStatusOptions().find(option => option.value === status)?.label ??
    m.ca_feed_status_none()
  );
}

/** Timeline/Chip tone for a puzzle status, following the board's status groups. */
function statusTone(status: string | null): "default" | "success" | "warning" | "danger" {
  const group = getPuzzleStatusGroups().find(g => g.values.some(v => v.value === status));
  if (group?.id === "solved") return "success";
  if (group?.id === "warning") return "warning";
  if (group?.id === "stuck") return "danger";
  return "default";
}

function matchesFilter(entry: MergedEntry, filter: Filter) {
  const puzzle = entry.puzzle_activity_log_entry;
  switch (filter) {
    case "all":
      return true;
    case "solves":
      return puzzle?.subType === "updateStatus" && isSolved(puzzle.field);
    case "status":
      return puzzle?.subType === "updateStatus" || puzzle?.subType === "updateImportance";
    case "answers":
      // A solve with its answer (see mergeActivity) is an answer too.
      return puzzle?.subType === "updateAnswer" || Boolean(entry.answer);
    case "board":
      return (
        entry.round_activity_log_entry !== null ||
        puzzle?.subType === "create" ||
        puzzle?.subType === "delete"
      );
    case "members":
      return entry.workspace_activity_log_entry !== null;
    default:
      return false;
  }
}

/** Marker icon and tone: scan the rail for solves (green) and trouble (amber/red). */
function eventStyle(entry: Entry): {Icon: typeof CircleIcon; status: TimelineStatus} {
  const puzzle = entry.puzzle_activity_log_entry;
  const round = entry.round_activity_log_entry;
  if (entry.workspace_activity_log_entry) return {Icon: LogInIcon, status: "default"};
  if (round?.subType === "delete" || puzzle?.subType === "delete") {
    return {Icon: TrashIcon, status: "muted"};
  }
  if (round?.subType === "create" || puzzle?.subType === "create") {
    return {Icon: PlusIcon, status: "default"};
  }
  if (puzzle?.subType === "updateAnswer") return {Icon: KeyRoundIcon, status: "current"};
  if (puzzle?.subType === "updateImportance") return {Icon: SignalIcon, status: "muted"};
  if (puzzle?.subType === "updateStatus") {
    const tone = statusTone(puzzle.field);
    if (tone === "success") return {Icon: CircleCheckIcon, status: "success"};
    if (tone === "warning") return {Icon: TriangleAlertIcon, status: "warning"};
    if (tone === "danger") return {Icon: OctagonAlertIcon, status: "danger"};
  }
  return {Icon: CircleIcon, status: "default"};
}

function PuzzleName({workspaceSlug, entry}: {workspaceSlug: string; entry: Entry}) {
  const puzzle = entry.puzzle_activity_log_entry!;
  return puzzle.puzzleId ? (
    <Link
      to="/$workspaceSlug/puzzles/$puzzleId"
      params={{workspaceSlug, puzzleId: puzzle.puzzleId}}
      className="text-foreground font-medium hover:underline">
      {puzzle.puzzleName}
    </Link>
  ) : (
    <span className="text-foreground font-medium">{puzzle.puzzleName}</span>
  );
}

/** "solved X", "changed the answer of X to ABC", … with values as chips. */
function EventText({workspaceSlug, entry}: {workspaceSlug: string; entry: Entry}) {
  const puzzle = entry.puzzle_activity_log_entry;
  const round = entry.round_activity_log_entry;
  if (entry.workspace_activity_log_entry) return <>{m.ca_feed_joined()}</>;
  if (round) {
    return (
      <ParaglideMessage
        message={round.subType === "delete" ? m.ca_feed_round_deleted : m.ca_feed_round_created}
        inputs={{roundName: round.roundName}}
        markup={{
          round: ({children}) => <span className="text-foreground font-medium">{children}</span>,
        }}
      />
    );
  }
  if (!puzzle) return null;
  const puzzleName = puzzle.puzzleName;
  const name = () => <PuzzleName workspaceSlug={workspaceSlug} entry={entry} />;
  switch (puzzle.subType) {
    case "create":
      return (
        <ParaglideMessage
          message={m.ca_feed_puzzle_added}
          inputs={{puzzleName}}
          markup={{puzzle: name}}
        />
      );
    case "delete":
      return (
        <ParaglideMessage
          message={m.ca_feed_puzzle_deleted}
          inputs={{puzzleName}}
          markup={{puzzle: name}}
        />
      );
    case "updateAnswer":
      return (
        <ParaglideMessage
          message={m.ca_feed_answer_set}
          inputs={{puzzleName, answer: formatAnswers(puzzle.field)}}
          markup={{
            puzzle: name,
            chip: ({children}) => (
              <Chip size="sm" variant="secondary" className="font-mono uppercase">
                {children}
              </Chip>
            ),
          }}
        />
      );
    case "updateImportance":
      // Back to normal is the quiet default: words, not a chip.
      return puzzle.field && puzzle.field !== "normal" ? (
        <ParaglideMessage
          message={m.ca_feed_importance_marked}
          inputs={{
            puzzleName,
            importance: getPuzzleImportance(puzzle.field)?.label ?? puzzle.field,
          }}
          markup={{
            puzzle: name,
            chip: ({children}) => (
              <Chip size="sm" variant="secondary">
                {children}
              </Chip>
            ),
          }}
        />
      ) : (
        <ParaglideMessage
          message={m.ca_feed_importance_normal}
          inputs={{puzzleName}}
          markup={{puzzle: name}}
        />
      );
    case "updateStatus":
      if (isSolved(puzzle.field)) {
        return (
          <ParaglideMessage
            message={puzzle.field === "backsolved" ? m.ca_feed_backsolved : m.ca_feed_solved}
            inputs={{puzzleName}}
            markup={{puzzle: name}}
          />
        );
      }
      // No status is the quiet default: words, not a chip.
      return puzzle.field ? (
        <ParaglideMessage
          message={m.ca_feed_status_moved}
          inputs={{puzzleName, status: statusLabel(puzzle.field)}}
          markup={{
            puzzle: name,
            chip: ({children}) => (
              <Chip size="sm" variant="soft" color={statusTone(puzzle.field)}>
                {children}
              </Chip>
            ),
          }}
        />
      ) : (
        <ParaglideMessage
          message={m.ca_feed_status_moved_plain}
          inputs={{puzzleName, status: statusLabel(puzzle.field)}}
          markup={{puzzle: name}}
        />
      );
    default:
      return (
        <ParaglideMessage
          message={m.ca_feed_updated}
          inputs={{puzzleName}}
          markup={{puzzle: name}}
        />
      );
  }
}

/**
 * A solve, as a team effort: "X solved", with who says they helped, and who marked it solved only
 * as a footnote (marking it is bookkeeping, not solving it alone).
 */
function SolveText({
  workspaceSlug,
  entry,
  contributorIds,
}: {
  workspaceSlug: string;
  entry: MergedEntry;
  contributorIds: readonly string[];
}) {
  const puzzle = entry.puzzle_activity_log_entry!;
  const backsolved = puzzle.field === "backsolved";
  return (
    <>
      {entry.answer ? (
        <ParaglideMessage
          message={backsolved ? m.ca_feed_solve_backsolved_answer : m.ca_feed_solve_solved_answer}
          inputs={{puzzleName: puzzle.puzzleName, answer: formatAnswers(entry.answer)}}
          markup={{
            puzzle: () => <PuzzleName workspaceSlug={workspaceSlug} entry={entry} />,
            chip: ({children}) => (
              <Chip size="sm" variant="secondary" className="font-mono uppercase">
                {children}
              </Chip>
            ),
          }}
        />
      ) : (
        <ParaglideMessage
          message={backsolved ? m.ca_feed_solve_backsolved : m.ca_feed_solve_solved}
          inputs={{puzzleName: puzzle.puzzleName}}
          markup={{puzzle: () => <PuzzleName workspaceSlug={workspaceSlug} entry={entry} />}}
        />
      )}
      {contributorIds.length > 0 && (
        <span className="inline-flex items-center gap-1.5">
          {m.ca_feed_solve_with()}
          <PuzzleContributorAvatars
            workspaceSlug={workspaceSlug}
            contributorIds={contributorIds}
            max={6}
          />
        </span>
      )}
      {entry.user && (
        <span className="text-xs">
          {m.ca_feed_solve_marked_by({name: displayUser(entry.user).name})}
        </span>
      )}
    </>
  );
}

/** Who says they helped solve each puzzle (built once per feed render, not per row). */
type ContributorsByPuzzle = ReadonlyMap<string, readonly string[]>;
const NO_CONTRIBUTORS: readonly string[] = [];

function FeedItem({
  workspaceSlug,
  entry,
  mountedAt,
  contributors,
}: {
  workspaceSlug: string;
  entry: MergedEntry;
  mountedAt: number;
  contributors: ContributorsByPuzzle;
}) {
  const format = useFormatter();
  const {Icon, status} = eventStyle(entry);
  const createdAt = new Date(entry.activity_log_entry.createdAt);
  const isSolve =
    entry.puzzle_activity_log_entry?.subType === "updateStatus" &&
    isSolved(entry.puzzle_activity_log_entry.field);
  // A solve leads with the puzzle, not with whoever marked it.
  const user = isSolve ? null : displayUser(entry.user);
  return (
    <Timeline.Item
      align="center"
      status={status}
      className={createdAt.getTime() > mountedAt ? ARRIVE_FROM_TOP : undefined}>
      <Timeline.Marker aria-hidden="true">
        <Icon />
      </Timeline.Marker>
      {/* The timeline keeps an empty third column (for content on the other side) a gap away:
          reach across it, so the times end on the same right edge as the header and chart. */}
      <Timeline.Content className="-me-2.5">
        <div className="flex min-w-0 items-center justify-between gap-4">
          {/* Baseline-aligned, so the name, the words and a chip's text (an answer, a status) all
              sit on one line; only the avatar is centered. A div, not a p: it holds avatar groups. */}
          <div className="text-muted m-0 flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-1 text-sm">
            {/* No one to show (a solve leads with the puzzle): keep the avatar's place, so every
                row's words start at the same point. */}
            {!user && <span aria-hidden="true" className="size-5 shrink-0 self-center" />}
            {user && (
              <UserHoverCard user={user}>
                <span className="text-foreground inline-flex cursor-default items-baseline gap-1.5 font-medium">
                  <Avatar className="size-5 self-center" size="sm">
                    <Avatar.Image
                      alt=""
                      src={user.image ?? gravatarUrl(user.email ?? "", {size: 64, d: "identicon"})}
                    />
                    <Avatar.Fallback className="text-[10px]">
                      {user.name.slice(0, 1)}
                    </Avatar.Fallback>
                  </Avatar>
                  {user.name}
                </span>
              </UserHoverCard>
            )}
            {isSolve ? (
              <SolveText
                workspaceSlug={workspaceSlug}
                entry={entry}
                contributorIds={
                  contributors.get(entry.puzzle_activity_log_entry?.puzzleId ?? "") ??
                  NO_CONTRIBUTORS
                }
              />
            ) : (
              <EventText workspaceSlug={workspaceSlug} entry={entry} />
            )}
          </div>
          <Tooltip delay={300}>
            <Tooltip.Trigger>
              <time
                dateTime={createdAt.toISOString()}
                className="text-muted shrink-0 text-xs whitespace-nowrap tabular-nums">
                {format.dateTime(createdAt, {hour: "numeric", minute: "2-digit"})}
              </time>
            </Tooltip.Trigger>
            <Tooltip.Content>
              {format.dateTime(createdAt, {dateStyle: "full", timeStyle: "short"})} ·{" "}
              <RelativeTime date={createdAt} />
            </Tooltip.Content>
          </Tooltip>
        </div>
      </Timeline.Content>
    </Timeline.Item>
  );
}

/** A multi-select menu's keys as strings ("all" expands to every option). */
const selected = (keys: Selection, all: string[]) => (keys === "all" ? all : [...keys].map(String));

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Today / Yesterday / weekday + date, for the sticky day headings. */
function useDayLabel() {
  const format = useFormatter();
  const now = useNow({updateInterval: 60_000});
  return (date: Date) => {
    const daysAgo = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
    if (daysAgo === 0) return m.ca_feed_today();
    if (daysAgo === 1) return m.ca_feed_yesterday();
    return format.dateTime(date, {weekday: "long", month: "short", day: "numeric"});
  };
}

/** The paged activity log; shared with the route loader, which prefetches the first page. */
export function activityLogQueryOptions(workspaceSlug: string) {
  return orpc.workspaces.activityLog.infiniteOptions({
    input: (cursor: ActivityLogCursor | null) => ({workspaceSlug, cursor}),
    initialPageParam: null,
    getNextPageParam: page => page.nextCursor,
  });
}

/** Scrolls an element into view, smoothly unless reduced motion is on. */
function scrollToId(id: string, block: ScrollLogicalPosition = "start") {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({behavior: reduce ? "auto" : "smooth", block});
}

/**
 * A floating table of contents for the feed: one bar per day loaded so far (the one you're
 * reading highlighted), to jump between days, and "Beginning", which loads the older pages (as
 * scrolling would, just without the scrolling) and jumps to the first entry.
 */
function ActivityToc({
  days,
  hasNextPage,
  loadEverything,
}: {
  days: string[];
  hasNextPage: boolean;
  loadEverything: () => Promise<void>;
}) {
  const [active, setActive] = useState(0);
  const [isLoadingAll, setIsLoadingAll] = useState(false);
  // The day you're reading: the last one whose section starts above the top fifth of the screen
  // (or the last day, at the very end).
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = window.innerHeight * 0.2;
      const sections = [...document.querySelectorAll<HTMLElement>("[data-activity-day]")];
      const above = sections.filter(section => section.getBoundingClientRect().top <= line);
      // Scrolled to the end: the last day, though it may never reach the top of the screen.
      const end = document.getElementById("activity-end")?.getBoundingClientRect();
      const atEnd = end !== undefined && end.bottom <= window.innerHeight && above.length > 0;
      setActive(atEnd ? sections.length - 1 : Number(above.at(-1)?.dataset.activityDay ?? 0));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    // Capture: the feed scrolls inside the page's own scroll area, not the window.
    window.addEventListener("scroll", onScroll, {capture: true, passive: true});
    return () => {
      window.removeEventListener("scroll", onScroll, {capture: true});
      if (frame) cancelAnimationFrame(frame);
    };
    // Re-measured when days load (older pages arriving), as well as on scroll.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [days.length]);

  return (
    <div className="fixed end-6 top-1/2 z-20 hidden -translate-y-1/2 md:block">
      <FloatingToc>
        <FloatingToc.Trigger aria-label={m.ca_feed_jump_to_day()}>
          {days.map((day, i) => (
            <FloatingToc.Bar key={day} active={i === active} />
          ))}
          <FloatingToc.Bar level={2} />
        </FloatingToc.Trigger>
        <FloatingToc.Content>
          <span className="text-muted mb-1 block px-3 py-1 text-[10px] font-semibold tracking-wider uppercase">
            {m.ca_feed_jump_to()}
          </span>
          {days.map((day, i) => (
            <FloatingToc.Item
              key={day}
              active={i === active}
              onClick={() => scrollToId(`activity-day-${i}`)}>
              {day}
            </FloatingToc.Item>
          ))}
          <FloatingToc.Item
            disabled={isLoadingAll}
            onClick={() => {
              setIsLoadingAll(true);
              void loadEverything()
                .then(() => requestAnimationFrame(() => scrollToId("activity-end", "end")))
                .finally(() => setIsLoadingAll(false));
            }}>
            <span className="flex items-center gap-2">
              {isLoadingAll ? <Spinner size="sm" /> : <ArrowDownToLineIcon className="size-3.5" />}
              {isLoadingAll
                ? m.ca_feed_loading_older()
                : hasNextPage
                  ? m.ca_feed_beginning_load_all()
                  : m.ca_feed_beginning()}
            </span>
          </FloatingToc.Item>
        </FloatingToc.Content>
      </FloatingToc>
    </div>
  );
}

/** Shown only when the first page is slow (the route loader usually has it ready). */
export function ActivityFeedSkeleton() {
  return (
    <div
      className={cn(READING_WIDTH, "flex flex-col gap-6")}
      aria-busy="true"
      aria-label={m.ca_feed_loading()}>
      <div className="flex items-center justify-between">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-9 w-24" />
      </div>
      <Skeleton className="h-4 w-24" />
      {Array.from({length: 8}, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-6 shrink-0 rounded-full" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-14" />
        </div>
      ))}
    </div>
  );
}

export function ActivityFeed() {
  const {workspaceSlug} = useParams({from: "/_workspace/$workspaceSlug"});
  const dayLabel = useDayLabel();
  const mountedAt = useMountedAt();
  // Remembered per browser, like the blackboard's filters. Empty means "everything".
  const [types, setTypes] = useLocalStorage<Filter[]>("activityTypes", []);
  const [people, setPeople] = useLocalStorage<string[]>("activityPeople", []);
  // The room state carries the newest entries live; older ones load page by page as you scroll.
  const workspace = useWorkspace();
  const recent = workspace.activityLogEntries;
  const contributors: ContributorsByPuzzle = new Map(
    workspace.rounds.flatMap(r => r.puzzles).map(p => [p.id, p.contributorIds])
  );
  const {data, fetchNextPage, hasNextPage, isFetchingNextPage} = useSuspenseInfiniteQuery(
    activityLogQueryOptions(workspaceSlug)
  );
  // TanStack Query's infinite-scroll pattern: load the next page when the end comes into view.
  const {ref: endRef} = useInView({
    rootMargin: "400px",
    onChange: inView => {
      if (inView && hasNextPage && !isFetchingNextPage) void fetchNextPage();
    },
  });

  const seen = new Set<string>();
  const time = (entry: Entry) => new Date(entry.activity_log_entry.createdAt).getTime();
  // Live entries and fetched pages overlap and can interleave: de-duplicate, newest first.
  // An answer and its solve read as one line (see mergeActivity).
  const entries = mergeActivity(
    [...recent, ...data.pages.flatMap(page => page.entries)]
      .filter(entry => {
        if (seen.has(entry.activity_log_entry.id)) return false;
        seen.add(entry.activity_log_entry.id);
        return true;
      })
      .toSorted((a, b) => time(b) - time(a))
  );
  const days: {label: string; entries: MergedEntry[]}[] = [];
  const isVisible = (entry: MergedEntry) =>
    (types.length === 0 || types.some(type => matchesFilter(entry, type))) &&
    (people.length === 0 || (entry.user !== null && people.includes(entry.user.id)));
  // Everyone who appears in the loaded activity, for the People filter.
  const actors = [
    ...new Map(entries.flatMap(e => (e.user ? [[e.user.id, e.user] as const] : []))).values(),
  ].toSorted((x, y) => x.name.localeCompare(y.name));
  const filterCount = (types.length > 0 ? 1 : 0) + (people.length > 0 ? 1 : 0);

  for (const entry of entries.filter(isVisible)) {
    const label = dayLabel(new Date(entry.activity_log_entry.createdAt));
    if (days.at(-1)?.label === label) days.at(-1)!.entries.push(entry);
    else days.push({label, entries: [entry]});
  }

  return (
    <div className={cn(READING_WIDTH, "flex flex-col gap-6")}>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-4">
        <PageTitle>{m.ca_feed_title()}</PageTitle>
        <div className="flex items-center gap-2">
          <Link
            to="/$workspaceSlug/recap"
            params={{workspaceSlug}}
            className={buttonVariants({variant: "outline"})}>
            <ChartColumnIcon />
            {m.ca_feed_stats()}
          </Link>
          <Dropdown>
            <Button variant="outline">
              <FunnelIcon />
              {m.ca_feed_filter()}
              {filterCount > 0 && (
                <Chip className="ms-1 rounded-full" size="sm" variant="secondary">
                  {filterCount}
                </Chip>
              )}
            </Button>
            <Dropdown.Popover className="w-fit" placement="bottom end">
              <Dropdown.Menu
                onAction={(key: Key) => {
                  if (key === "reset") {
                    setTypes([]);
                    setPeople([]);
                  }
                }}>
                <Dropdown.Section
                  aria-label={m.ca_feed_event_types()}
                  selectionMode="multiple"
                  selectedKeys={new Set<Key>(types)}
                  onSelectionChange={keys =>
                    setTypes(
                      selected(
                        keys,
                        EVENT_TYPES.map(type => type.id)
                      ).flatMap(key => EVENT_TYPES.filter(type => type.id === key).map(t => t.id))
                    )
                  }>
                  {EVENT_TYPES.map(type => (
                    <Dropdown.Item key={type.id} id={type.id} textValue={type.label()}>
                      <Dropdown.ItemIndicator />
                      <Label>{type.label()}</Label>
                    </Dropdown.Item>
                  ))}
                </Dropdown.Section>
                <Separator />
                <Dropdown.SubmenuTrigger>
                  <Dropdown.Item id="people-submenu" textValue={m.ca_feed_people()}>
                    <UsersIcon />
                    <Label>{m.ca_feed_people()}</Label>
                    <Dropdown.SubmenuIndicator />
                  </Dropdown.Item>
                  <Dropdown.Popover>
                    <Dropdown.Menu
                      aria-label={m.ca_feed_people()}
                      selectionMode="multiple"
                      selectedKeys={new Set<Key>(people)}
                      onSelectionChange={keys =>
                        setPeople(
                          selected(
                            keys,
                            actors.map(actor => actor.id)
                          )
                        )
                      }>
                      {actors.map(actor => (
                        <Dropdown.Item key={actor.id} id={actor.id} textValue={actor.name}>
                          <Dropdown.ItemIndicator />
                          <Label>{actor.name}</Label>
                        </Dropdown.Item>
                      ))}
                    </Dropdown.Menu>
                  </Dropdown.Popover>
                </Dropdown.SubmenuTrigger>
                <Separator />
                <Dropdown.Item id="reset" textValue={m.ca_feed_reset_filters()}>
                  <Label>{m.ca_feed_reset_filters()}</Label>
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </div>
      </div>
      <Suspense fallback={null}>
        <SolvesChart />
      </Suspense>
      {days.map((day, i) => (
        <section
          key={day.label}
          id={`activity-day-${i}`}
          data-activity-day={i}
          className="flex scroll-mt-2 flex-col gap-3">
          <div className="bg-background sticky top-0 z-10 flex items-center gap-3 py-1">
            <h2 className="text-muted m-0 shrink-0 text-xs font-medium tracking-wide uppercase">
              {day.label}
            </h2>
          </div>
          <Timeline density="compact" size="sm">
            {day.entries.map(entry => (
              <FeedItem
                key={entry.activity_log_entry.id}
                workspaceSlug={workspaceSlug}
                entry={entry}
                mountedAt={mountedAt}
                contributors={contributors}
              />
            ))}
          </Timeline>
        </section>
      ))}
      {days.length > 1 && (
        <ActivityToc
          days={days.map(day => day.label)}
          hasNextPage={hasNextPage}
          loadEverything={async () => {
            // Page by page, as scrolling would, until the first entry is in.
            let more = hasNextPage;
            // oxlint-disable-next-line no-await-in-loop -- each page's cursor comes from the last.
            while (more) more = (await fetchNextPage()).hasNextPage;
          }}
        />
      )}
      <div ref={endRef} id="activity-end" className="flex justify-center py-4">
        {isFetchingNextPage && <Spinner size="sm" />}
        {!isFetchingNextPage && !hasNextPage && days.length === 0 && (
          <span className="text-muted text-sm">
            {filterCount === 0 ? m.ca_feed_empty() : m.ca_feed_empty_filtered()}
          </span>
        )}
      </div>
    </div>
  );
}
