import {Resizable} from "@heroui-pro/react/resizable";
import {Button, buttonVariants, Chip, Spinner, Tabs, Tooltip} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";
import {createFileRoute, useNavigate} from "@tanstack/react-router";
import {
  ExternalLinkIcon,
  Maximize2Icon,
  Minimize2Icon,
  PresentationIcon,
  SheetIcon,
  TimerIcon,
} from "lucide-react";
import {useEffect, useEffectEvent, useState} from "react";
import {toast} from "sonner";
import {cn} from "tailwind-variants";
import {useMediaQuery} from "usehooks-ts";
import {z} from "zod";

import {Chat} from "@/components/chat";
import {IconTooltip} from "@/components/icon-button";
import {NotFoundPage} from "@/components/not-found-page";
import {Optional} from "@/components/optional";
import {PuzzlePageSkeleton, SheetSkeleton} from "@/components/page-skeletons";
import {PresencesWebSocket} from "@/components/presences-websocket";
import {PuzzleInfoPanel} from "@/components/puzzle-info-panel";
import {ReferenceDrawer} from "@/components/reference-drawer";
import {PuzzleSheet} from "@/components/sheet/sheet";
import {PuzzleWhiteboard} from "@/components/whiteboard/whiteboard";
import {useTitlePrefix} from "@/features/notifications/tab-title";
import {useIsReadOnly} from "@/hooks/use-is-read-only";
import {formatPuzzleTime, usePuzzleTimeTracker} from "@/hooks/use-puzzle-time";
import {track} from "@/lib/analytics";
import type {GoogleFileJob} from "@/lib/db/schema";
import {errorMessage} from "@/lib/errors";
import {isFocusShortcut, setFocusMode} from "@/lib/focus-mode";
import {client} from "@/lib/orpc";
import {choosePuzzleSheet, hasBothSheets} from "@/lib/puzzle-sheet";
import {sheetFailureText} from "@/lib/sheet-failure-reason";
import {usePuzzle} from "@/lib/usePuzzle";
import {findPuzzle, workspaceQueryOptions} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_workspace/$workspaceSlug/puzzles/$puzzleId")({
  // Which surface the left pane shows; in the URL so a shared link opens the same view.
  // On phones, chat and the puzzle's details are views too (on desktop they're always shown).
  validateSearch: z.object({view: z.enum(["sheet", "whiteboard", "chat", "info"]).optional()}),
  component: RouteComponent,
  // The puzzle comes with the workspace's state (the layout's loader, so usually cached): its name
  // for the tab's title from there, rather than a request the navigation would wait on. (A
  // failure is the layout's to handle.)
  loader: async ({context: {queryClient}, params: {workspaceSlug, puzzleId}}) => {
    const wire = await queryClient
      .ensureQueryData(workspaceQueryOptions(workspaceSlug))
      .catch(() => undefined);
    return {name: wire && findPuzzle(wire, puzzleId)?.name};
  },
  head: ({loaderData}) => ({
    meta: [
      {title: m.ws_puzzle_head_title({name: loaderData?.name ?? m.ws_puzzle_head_fallback()})},
    ],
  }),
  pendingComponent: PuzzlePageSkeleton,
});

/** The puzzle's Google Sheet, without the editor or preview part. */
const googleFileUrl = (puzzle: {googleSpreadsheetId: string | null}) =>
  `https://docs.google.com/spreadsheets/d/${puzzle.googleSpreadsheetId}`;

function RouteComponent() {
  const {workspaceSlug, puzzleId} = Route.useParams();
  const puzzle = usePuzzle({puzzleId});
  const navigate = useNavigate();
  // Phones get one view at a time (tabs) instead of side-by-side panels.
  const isWide = useMediaQuery("(min-width: 768px)");
  const {view} = Route.useSearch();

  // A solved puzzle's tab says so: "✓ Tide Tables | WOW".
  const isSolved = puzzle.data?.status === "solved" || puzzle.data?.status === "backsolved";
  useTitlePrefix(isSolved ? "✓ " : "", "page");

  // Focus mode: the sheet or whiteboard alone, without the app's header and footer or this page's
  // side panel. On desktop; only for this puzzle (another puzzle, or leaving, turns it off).
  const [focusedPuzzle, setFocusedPuzzle] = useState<string | null>(null);
  if (focusedPuzzle !== null && focusedPuzzle !== puzzleId) setFocusedPuzzle(null);
  const focus = isWide && focusedPuzzle === puzzleId;
  const toggleFocus = (via: "button" | "shortcut") => {
    track("puzzle_focus_toggled", {on: !focus, via});
    setFocusedPuzzle(focus ? null : puzzleId);
  };
  useEffect(() => setFocusMode(focus), [focus]);
  useEffect(() => () => setFocusMode(false), []);
  // Ctrl/⌘+Shift+F, before the sheet or whiteboard sees it (capture). Not Escape: the sheet and
  // the page's menus use it to cancel things.
  const onFocusShortcut = useEffectEvent(() => toggleFocus("shortcut"));
  useEffect(() => {
    if (!isWide) return () => {};
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isFocusShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      onFocusShortcut();
    };
    window.addEventListener("keydown", onKeyDown, {capture: true});
    return () => window.removeEventListener("keydown", onKeyDown, {capture: true});
  }, [isWide]);

  if (!puzzle.data || !puzzleId) {
    // Unknown or since-deleted puzzle: say so inside the workspace rather than a blank page.
    return <NotFoundPage className="min-h-0" />;
  }

  // Keyed so the form (and chat history) never carry over between puzzles: a touched form stops
  // following its default values, so it would otherwise keep showing, and on the next change
  // submit, the previous puzzle's fields.
  // Each panel keeps a failure to itself (see Optional), so the others go on working.
  const info = (
    <Optional key={puzzleId} area="puzzle details" retry>
      <PuzzleInfoPanel
        workspaceSlug={workspaceSlug}
        puzzle={puzzle.data}
        shareUrl={window.location.href}
        onDeleted={() => void navigate({to: "/$workspaceSlug", params: {workspaceSlug}})}
      />
    </Optional>
  );
  const chat = (
    <Optional key={puzzleId} area="puzzle chat" retry>
      <Chat puzzleId={puzzleId} />
    </Optional>
  );

  // The same tree at every width, only styled differently, so crossing the breakpoint (turning a
  // phone, resizing a window) never rebuilds it: rebuilt, the chat would lose what you were typing
  // and the sheet would load all over again. On a phone the side column covers the sheet, below
  // the tab bar, showing just the details or just the chat when that's the view (and nothing
  // otherwise: both stay mounted, so chat keeps its connection and history); the handles hide.
  const phone = !isWide;
  const sideView = phone && (view === "chat" || view === "info") ? view : null;
  // The panels' own inline styles (a flex share, touch handling for dragging) win over plain
  // classes, so a phone's overrides of them are `!important`. Its touch-action set back to auto
  // lets a phone pinch-zoom and pan as it would outside the panels, with nothing to drag.
  const phoneTouch = phone && "touch-auto!";

  return (
    // min-w-0: as a flex item it would otherwise grow to its widest content, not the screen.
    <main className={cn("flex flex-1 flex-col", phone && "min-h-0 min-w-0")}>
      <PresencesWebSocket workspaceSlug={workspaceSlug} puzzleId={puzzleId}>
        <div className={cn("flex flex-1", phone && "relative min-h-0 min-w-0")}>
          <Resizable
            orientation="horizontal"
            className={cn(
              phoneTouch,
              // Below the tab bar (h-10), over the sheet.
              phone &&
                "[&>#puzzle-side]:absolute [&>#puzzle-side]:inset-x-0 [&>#puzzle-side]:top-10 [&>#puzzle-side]:bottom-0",
              phone && !sideView && "[&>#puzzle-side]:hidden!",
              // Focus mode: the sheet alone, across the whole width.
              focus && "[&>#puzzle-side]:hidden! [&>.resizable__handle]:hidden!"
            )}>
            <Resizable.Panel defaultSize={75} className={cn("flex min-h-0 flex-col", phoneTouch)}>
              <Optional area="worksheet" retry>
                <WorksheetPane
                  puzzle={puzzle.data}
                  phone={phone}
                  focus={focus}
                  onToggleFocus={() => toggleFocus("button")}
                />
              </Optional>
            </Resizable.Panel>
            <Resizable.Handle type="drag" className={cn(phone && "hidden!")} />
            {/* Wide enough for an answer and tags; the info half tall enough, on a laptop, for its
                fields, guesses and the start of the notes (it scrolls for the rest). */}
            <Resizable.Panel id="puzzle-side" defaultSize={25} className={cn(phoneTouch)}>
              <Resizable
                orientation="vertical"
                className={cn(
                  phoneTouch,
                  sideView === "chat" && "[&>#puzzle-info]:hidden!",
                  sideView === "info" && "[&>#puzzle-chat]:hidden!"
                )}>
                <Resizable.Panel
                  id="puzzle-info"
                  defaultSize={55}
                  className={cn("flex", phoneTouch)}>
                  {info}
                </Resizable.Panel>
                <Resizable.Handle type="drag" className={cn(phone && "hidden!")} />
                <Resizable.Panel
                  id="puzzle-chat"
                  defaultSize={45}
                  className={cn("flex flex-col", phoneTouch)}>
                  {chat}
                </Resizable.Panel>
              </Resizable>
            </Resizable.Panel>
          </Resizable>
        </div>
      </PresencesWebSocket>
    </main>
  );
}

/**
 * Your time on this puzzle, ticking each second while it counts (this tab is in front of you) and
 * dimmed while it's paused. Also what records it (see `usePuzzleTimeTracker`).
 */
function PuzzleTimer({puzzleId}: {puzzleId: string}) {
  const {workspaceSlug} = Route.useParams();
  const {seconds, isCounting} = usePuzzleTimeTracker(workspaceSlug, puzzleId);
  return (
    // At the end of the bar (the tooltip trigger doesn't pass layout classes through).
    <div data-tour="timer" className="flex shrink-0">
      <Tooltip delay={300}>
        <Tooltip.Trigger>
          <Chip
            size="sm"
            variant="secondary"
            aria-label={m.ws_puzzle_timer_aria({
              time: seconds === undefined ? m.ws_puzzle_timer_loading() : formatPuzzleTime(seconds),
            })}
            className={cn("gap-1 tabular-nums transition-opacity", !isCounting && "opacity-60")}>
            <TimerIcon className="size-3.5" />
            <Chip.Label>{seconds === undefined ? "–:––" : formatPuzzleTime(seconds)}</Chip.Label>
          </Chip>
        </Tooltip.Trigger>
        <Tooltip.Content>{m.ws_puzzle_timer_tooltip()}</Tooltip.Content>
      </Tooltip>
    </div>
  );
}

/**
 * The puzzle's working surface: its sheet and a shared whiteboard, switched from a tab bar. The
 * sheet is the puzzle's Google Sheet if it has one; otherwise (including when its Google Sheet
 * couldn't be made) it's the built-in spreadsheet (see puzzle-sheet.ts). Both stay mounted once
 * opened, so
 * switching never reloads the sheet; the whiteboard only loads (and connects) when first opened.
 */
function WorksheetPane({
  puzzle,
  phone,
  focus,
  onToggleFocus,
}: {
  puzzle: {
    id: string;
    name: string;
    link: string | null;
    googleSpreadsheetId: string | null;
    googleFileJob: GoogleFileJob | null;
  };
  /** On phones, chat and the details panel become tabs here too (shown over this pane). */
  phone: boolean;
  /** Whether focus mode is on (see RouteComponent), and the button that turns it on and off. */
  focus: boolean;
  onToggleFocus: () => void;
}) {
  const navigate = useNavigate({from: Route.fullPath});
  const isReadOnly = useIsReadOnly();
  // A Google Sheet made for this puzzle is shown even if the workspace has since
  // disconnected Drive (it still opens for anyone with access); other puzzles get the built-in one.
  // Which one you picked, when the puzzle has both.
  const [pickedSheet, setPickedSheet] = useState<"google" | "builtIn">();
  // Working in the built-in sheet because the Google one failed: stay there when Google's file
  // turns up (a teammate's retry), rather than the sheet you're typing in vanishing.
  if (
    pickedSheet === undefined &&
    puzzle.googleFileJob?.builtInFallback &&
    !puzzle.googleSpreadsheetId
  ) {
    setPickedSheet("builtIn");
  }
  const sheet = choosePuzzleSheet(puzzle, pickedSheet);
  const bothSheets = hasBothSheets(puzzle);
  const defaultView = "sheet";
  const requested = Route.useSearch().view ?? defaultView;
  // Chat and details are only views on phones; a phone link opened on desktop shows the sheet.
  const view = !phone && (requested === "chat" || requested === "info") ? defaultView : requested;
  // Mount the whiteboard the first time it's shown, then keep it (and its connection) around.
  const [whiteboardOpened, setWhiteboardOpened] = useState(view === "whiteboard");
  if (view === "whiteboard" && !whiteboardOpened) setWhiteboardOpened(true);

  return (
    <>
      <div className="border-separator flex h-10 shrink-0 items-center border-b px-2">
        <Tabs
          selectedKey={view}
          className={cn(phone && "min-w-0 flex-1")}
          onSelectionChange={key => {
            const next = VIEWS.find(v => v === key) ?? "sheet";
            track("puzzle_view_switched", {view: next, phone});
            void navigate({search: prev => ({...prev, view: next}), replace: true});
          }}>
          <Tabs.ListContainer>
            <Tabs.List
              data-tour="puzzle-views"
              aria-label={m.ws_puzzle_views_aria()}
              className={cn(phone ? "w-full" : "w-fit")}>
              <Tabs.Tab id="sheet" className={cn("h-7 px-3 text-xs", phone && "flex-1")}>
                {/* Phones: words only, so all four tabs fit next to the timer. */}
                {!phone && <SheetIcon className="me-1.5 size-3.5" />}
                <span>{m.ws_puzzle_view_sheet()}</span>
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="whiteboard" className={cn("h-7 px-3 text-xs", phone && "flex-1")}>
                {!phone && <PresentationIcon className="me-1.5 size-3.5" />}
                <span>{m.ws_puzzle_view_whiteboard()}</span>
                <Tabs.Indicator />
              </Tabs.Tab>
              {phone && (
                <>
                  <Tabs.Tab id="chat" className="h-7 flex-1 px-3 text-xs">
                    <span>{m.ws_puzzle_view_chat()}</span>
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="info" className="h-7 flex-1 px-3 text-xs">
                    <span>{m.ws_puzzle_view_info()}</span>
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </>
              )}
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
        {/* Reference tables (Morse, braille, semaphore, elements…), beside the sheet. */}
        <span className="ms-auto flex items-center gap-1">
          <Optional area="reference drawer">
            <ReferenceDrawer />
          </Optional>
          <Optional area="puzzle timer">
            <PuzzleTimer puzzleId={puzzle.id} />
          </Optional>
          {!phone && (
            <Optional area="focus mode button">
              <IconTooltip
                label={focus ? m.ws_puzzle_focus_exit_tooltip() : m.ws_puzzle_focus_tooltip()}>
                <Button
                  size="sm"
                  variant={focus ? "secondary" : "ghost"}
                  isIconOnly={!focus}
                  aria-label={focus ? m.ws_puzzle_focus_exit() : m.ws_puzzle_focus()}
                  aria-pressed={focus}
                  onPress={onToggleFocus}>
                  {focus ? <Minimize2Icon /> : <Maximize2Icon />}
                  {/* Spelled out while on, so it's plain how to get back. */}
                  {focus && m.ws_puzzle_focus_exit()}
                </Button>
              </IconTooltip>
            </Optional>
          )}
        </span>
      </div>
      <div className={cn("flex min-h-0 flex-1 flex-col", view !== "sheet" && "hidden")}>
        {sheet.kind === "google" ? (
          <>
            {bothSheets && (
              <SheetNotice
                text={m.ws_puzzle_google_sheet_also_builtin()}
                action={m.ws_puzzle_show_builtin_sheet()}
                onAction={() => setPickedSheet("builtIn")}
              />
            )}
            <WorksheetFrame
              // A new puzzle gets a fresh frame (and loading state), and so does archiving.
              key={`${puzzle.id}${isReadOnly ? ":read-only" : ""}`}
              title={m.ws_puzzle_sheet_frame_title({name: puzzle.name})}
              src={
                // Archived: Google's read-only preview, since WOW can't stop edits inside Google's own
                // editor (anyone with access to the file could still change it there).
                isReadOnly
                  ? `${googleFileUrl(puzzle)}/preview`
                  : `${googleFileUrl(puzzle)}/edit?widget=true&chrome=false&rm=embedded`
              }
              openHref={`${googleFileUrl(puzzle)}/${isReadOnly ? "preview" : "edit"}`}
            />
          </>
        ) : sheet.kind === "creating" ? (
          // Its Google file is being made (it appears here once the room has its id).
          <GoogleSheetCreating />
        ) : (
          <>
            {sheet.failed ? (
              <GoogleSheetFailedNotice puzzleId={puzzle.id} detail={sheet.failed.detail} />
            ) : sheet.retrying ? (
              <SheetNotice text={m.ws_puzzle_google_sheet_retrying()} />
            ) : bothSheets ? (
              <SheetNotice
                text={m.ws_puzzle_google_sheet_ready()}
                action={m.ws_puzzle_show_google_sheet()}
                onAction={() => setPickedSheet("google")}
              />
            ) : null}
            <PuzzleSheet key={puzzle.id} puzzleId={puzzle.id} />
          </>
        )}
      </div>
      {whiteboardOpened && (
        <div
          className={cn(
            // Fills exactly what the panel has: a computed height overflowed the page.
            "flex min-h-0 flex-1 flex-col",
            view !== "whiteboard" && "hidden"
          )}>
          <Optional area="whiteboard" retry>
            <PuzzleWhiteboard puzzleId={puzzle.id} />
          </Optional>
        </div>
      )}
    </>
  );
}

const VIEWS = ["sheet", "whiteboard", "chat", "info"] as const;

/** A new puzzle's Google file is being made; it opens here when the room has its id. */
function GoogleSheetCreating() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <Spinner aria-label={m.ws_puzzle_google_sheet_creating_aria()} />
      <p className="text-muted text-sm">{m.ws_puzzle_google_sheet_creating()}</p>
      <p className="text-muted text-xs">{m.ws_puzzle_google_sheet_creating_hint()}</p>
    </div>
  );
}

/** A line above the sheet: what's going on with its Google Sheet, and what you can do. */
function SheetNotice({
  text,
  detail,
  action,
  onAction,
  isPending,
}: {
  text: string;
  detail?: string;
  action?: string;
  onAction?: () => void;
  isPending?: boolean;
}) {
  return (
    // An <output> (a live status), so a screen reader hears it change, e.g. when a retry starts.
    <output className="border-separator bg-surface-secondary flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-xs">
      <span className="min-w-0 flex-1">
        {text}
        {detail && <span className="text-muted block">{detail}</span>}
      </span>
      {action && onAction && (
        <Button size="sm" variant="secondary" isPending={isPending} onPress={onAction}>
          {action}
        </Button>
      )}
    </output>
  );
}

/**
 * The Google file couldn't be made: the built-in sheet below took over, so the team can carry on.
 * Says why, with a way to try Google again.
 */
function GoogleSheetFailedNotice({puzzleId, detail}: {puzzleId: string; detail?: string}) {
  const {workspaceSlug} = Route.useParams();
  const isReadOnly = useIsReadOnly();
  const retry = useMutation({
    mutationFn: () => client.puzzles.retrySheet({workspaceSlug, id: puzzleId}),
    // The room broadcasts the job going back to "creating".
    meta: {invalidates: false},
    onError: error =>
      toast.error(errorMessage(error, m.ws_puzzle_google_sheet_create_failed_toast())),
  });
  return (
    <SheetNotice
      text={m.ws_puzzle_google_sheet_fallback()}
      detail={detail && sheetFailureText(detail)}
      action={isReadOnly ? undefined : m.ws_puzzle_try_again()}
      onAction={() => retry.mutate()}
      isPending={retry.isPending}
    />
  );
}

/** Google can be slow to answer; after this long, offer a retry or a new tab. */
const SLOW_SHEET_MS = 15_000;

/**
 * The Google Sheet, with a placeholder until it has loaded (instead of a blank white
 * frame), and a way out if it's slow.
 */
function WorksheetFrame({title, src, openHref}: {title: string; src: string; openHref: string}) {
  // When the current load started (a retry starts a new one, with a fresh frame).
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (loaded) return undefined;
    const timer = setTimeout(() => setSlow(true), startedAt + SLOW_SHEET_MS - Date.now());
    return () => clearTimeout(timer);
  }, [loaded, startedAt]);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- trusted Google Sheets editor that needs scripts, same-origin storage, popups (sign-in, share) and top navigation; any sandbox would break it. */}
      <iframe
        key={startedAt}
        title={title}
        src={src}
        allow="fullscreen; geolocation; microphone; camera; payment"
        onLoad={() => setLoaded(true)}
        className="h-full w-full flex-1"
      />
      {!loaded && (
        <div className="bg-background absolute inset-0 flex flex-col">
          {/* The sheet's outline (instead of a blank frame or a spinner), and a word on it. */}
          <SheetSkeleton />
          <div className="absolute inset-x-0 top-1/3 flex flex-col items-center gap-3 p-6 text-center">
            <p className="text-muted bg-background px-2 text-sm">
              {slow ? m.ws_puzzle_sheet_slow() : m.ws_puzzle_sheet_loading()}
            </p>
            {slow && (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    setSlow(false);
                    setStartedAt(Date.now());
                  }}>
                  {m.ws_puzzle_sheet_retry()}
                </Button>
                <a
                  href={openHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants({size: "sm", variant: "ghost"})}>
                  {m.ws_puzzle_sheet_open_new_tab()}
                  <ExternalLinkIcon />
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
