import {
  Badge,
  Button,
  Chip,
  Dropdown,
  Input,
  Label,
  Popover,
  Separator,
  TextField,
} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronRightIcon,
  EllipsisIcon,
  HourglassIcon,
  ListOrderedIcon,
  SendIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {useEffect, useState} from "react";
import {toast} from "sonner";
import {cn} from "tailwind-variants";

import {IconButton} from "@/components/icon-button";
import {HelpLink} from "@/docs/components/help-link";
import {useIsReadOnly} from "@/hooks/use-is-read-only";
import {useWorkspace} from "@/hooks/use-workspace";
import {joinAnswers, normalizeAnswer, splitAnswers} from "@/lib/answers";
import {displayUser} from "@/lib/deleted-user";
import {endSide} from "@/lib/direction";
import {orpc} from "@/lib/orpc";
import {workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";
import type {WorkspaceRoomState} from "@/server/do/workspace";

type Guess = WorkspaceRoomState["guesses"][number];
type Status = "queued" | "submitted" | "correct" | "incorrect" | "partial" | "withdrawn";

const STATUS: Record<
  Status,
  {label: () => string; color: "default" | "accent" | "success" | "danger" | "warning"}
> = {
  queued: {label: () => m.ca_guess_status_queued(), color: "default"},
  submitted: {label: () => m.ca_guess_status_submitted(), color: "accent"},
  correct: {label: () => m.ca_guess_status_correct(), color: "success"},
  incorrect: {label: () => m.ca_guess_status_wrong(), color: "danger"},
  partial: {label: () => m.ca_guess_status_keep_going(), color: "warning"},
  withdrawn: {label: () => m.ca_guess_status_withdrawn(), color: "default"},
};
const isStatus = (value: string): value is Status => value in STATUS;
const statusOf = (guess: Guess): Status => (isStatus(guess.status) ? guess.status : "queued");

/** Still to be dealt with: waiting to be called in, or called in and waiting on the hunt. */
export const isPending = (guess: Guess) =>
  guess.status === "queued" || guess.status === "submitted";

/** Backoffs people pick from (minutes). */
const WAITS = [1, 2, 5, 10, 15, 30, 60];

const SECOND_MS = 1000;
/** The live data sends dates as strings over the socket (Dates on first load). */
const ms = (date: Date | string | null) => (date === null ? null : new Date(date).getTime());

/**
 * Now, ticking every 30 seconds for the "5 min ago"s, and each second while any of these guesses
 * is waiting out a backoff (its countdown).
 */
function useNow(guesses: Guess[]) {
  const [now, setNow] = useState(() => Date.now());
  const waiting = guesses.some(g => isPending(g) && (ms(g.retryAt) ?? 0) > now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), waiting ? SECOND_MS : 30 * SECOND_MS);
    return () => clearInterval(timer);
  }, [waiting]);
  return now;
}

function countdown(left: number) {
  const s = Math.ceil(left / SECOND_MS);
  return s >= 60
    ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
    : m.ca_guess_countdown_seconds({seconds: s});
}

const timeAgo = (at: Date | string, now: number) => {
  const minutes = Math.round((now - (ms(at) ?? now)) / 60_000);
  if (minutes < 1) return m.ca_relative_time_just_now();
  if (minutes < 60) return m.ca_guess_minutes_ago({minutes});
  const hours = Math.round(minutes / 60);
  return hours < 24
    ? m.ca_guess_hours_ago({hours})
    : m.ca_guess_days_ago({days: Math.round(hours / 24)});
};

/** Recording a verdict, and for a correct one, putting the answer on the puzzle too. */
function useGuessActions(workspaceSlug: string) {
  const workspace = useWorkspace();
  const {mutate: updateGuess} = useMutation(
    orpc.guesses.update.mutationOptions({meta: {invalidates: false}})
  );
  const {mutate: updatePuzzle} = useMutation(workspaceMutations.puzzles.update());
  const set = (guess: Guess, change: {status?: Status; retryAt?: number | null}) =>
    updateGuess(
      {workspaceSlug, id: guess.id, ...change},
      {onError: () => toast.error(m.ca_guess_update_error())}
    );
  const markCorrect = (guess: Guess) => {
    const puzzle = workspace.rounds.flatMap(r => r.puzzles).find(p => p.id === guess.puzzleId);
    set(guess, {status: "correct", retryAt: null});
    if (!puzzle) return;
    // One answer: this is it. Several: add it to those found so far (once).
    const found = splitAnswers(puzzle.answer);
    const answers =
      puzzle.answerCount <= 1
        ? [guess.answer]
        : found.some(a => normalizeAnswer(a) === normalizeAnswer(guess.answer))
          ? found
          : [...found, guess.answer];
    const isComplete = answers.length >= puzzle.answerCount;
    const isSolved = puzzle.status === "solved" || puzzle.status === "backsolved";
    updatePuzzle({
      workspaceSlug,
      id: puzzle.id,
      answer: joinAnswers(answers),
      ...(isComplete && !isSolved ? {status: "solved"} : {}),
    });
  };
  return {set, markCorrect};
}

/** A guess: its answer, where it stands, and what to do next. */
function GuessRow({
  guess,
  workspaceSlug,
  now,
  puzzleName,
}: {
  guess: Guess;
  workspaceSlug: string;
  now: number;
  /** Shown (as a link) in the workspace-wide queue. */
  puzzleName?: string;
}) {
  const {set, markCorrect} = useGuessActions(workspaceSlug);
  const isReadOnly = useIsReadOnly();
  const status = statusOf(guess);
  const retryAt = ms(guess.retryAt);
  const waitLeft = isPending(guess) && retryAt !== null ? retryAt - now : 0;
  return (
    // Two lines, so the guess itself keeps the full width (the side panel is narrow): the guess
    // and where it stands, then who and when, with what to do next.
    <li className="flex min-w-0 flex-col gap-1 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className={cn(
            "font-mono text-sm font-semibold break-all uppercase",
            status === "withdrawn" && "text-muted line-through",
            status === "incorrect" && "text-muted"
          )}>
          {guess.answer}
        </span>
        {/* Where it stands, on the right edge (the guess is read first, on the left). */}
        <Chip size="sm" variant="soft" color={STATUS[status].color} className="ms-auto">
          {STATUS[status].label()}
        </Chip>
        {waitLeft > 0 && (
          <span
            className="text-warning flex shrink-0 items-center gap-1 text-xs tabular-nums"
            title={m.ca_guess_backoff_title()}>
            <HourglassIcon className="size-3" aria-hidden="true" />
            {countdown(waitLeft)}
          </span>
        )}
        {status === "queued" && retryAt !== null && waitLeft <= 0 && (
          <span className="text-success shrink-0 text-xs font-medium">{m.ca_guess_ready()}</span>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-muted min-w-0 flex-1 truncate text-xs">
          {puzzleName && (
            <>
              <Link
                to="/$workspaceSlug/puzzles/$puzzleId"
                params={{workspaceSlug, puzzleId: guess.puzzleId}}
                className="text-foreground hover:underline">
                {puzzleName}
              </Link>
              {" · "}
            </>
          )}
          {displayUser({id: guess.createdBy, name: guess.createdByName}).name} ·{" "}
          {timeAgo(guess.createdAt, now)}
        </span>
        {/* Archived: the guesses stay as they were, so no verdicts to record. */}
        {!isReadOnly && status === "queued" && waitLeft <= 0 && (
          <Button
            size="sm"
            variant="secondary"
            onPress={() => set(guess, {status: "submitted", retryAt: null})}>
            <SendIcon className="rtl:-scale-x-100" />
            {m.ca_guess_mark_submitted()}
          </Button>
        )}
        {!isReadOnly && status === "submitted" && (
          <Button size="sm" variant="secondary" onPress={() => markCorrect(guess)}>
            <CheckIcon />
            {m.ca_guess_mark_correct()}
          </Button>
        )}
        {!isReadOnly && (
          <Dropdown>
            <IconButton
              size="sm"
              variant="ghost"
              label={m.ca_guess_more_actions({answer: guess.answer})}>
              <EllipsisIcon />
            </IconButton>
            <Dropdown.Popover placement="bottom end">
              <Dropdown.Menu
                aria-label={m.ca_guess_update_menu({answer: guess.answer})}
                onAction={key => {
                  const action = String(key);
                  if (action === "correct") markCorrect(guess);
                  else if (isStatus(action)) set(guess, {status: action, retryAt: null});
                }}>
                <Dropdown.Item id="submitted" textValue={m.ca_guess_status_submitted()}>
                  <Label>{m.ca_guess_status_submitted()}</Label>
                </Dropdown.Item>
                <Dropdown.Item id="correct" textValue={m.ca_guess_status_correct()}>
                  <Label>{m.ca_guess_status_correct()}</Label>
                </Dropdown.Item>
                <Dropdown.Item id="incorrect" textValue={m.ca_guess_status_wrong()}>
                  <Label>{m.ca_guess_status_wrong()}</Label>
                </Dropdown.Item>
                <Dropdown.Item id="partial" textValue={m.ca_guess_status_keep_going()}>
                  <Label>{m.ca_guess_keep_going_partial()}</Label>
                </Dropdown.Item>
                <Separator />
                <Dropdown.SubmenuTrigger>
                  <Dropdown.Item id="wait" textValue={m.ca_guess_back_off_text()}>
                    <Label>{m.ca_guess_back_off()}</Label>
                    <Dropdown.SubmenuIndicator />
                  </Dropdown.Item>
                  <Dropdown.Popover>
                    <Dropdown.Menu
                      aria-label={m.ca_guess_wait_menu()}
                      onAction={key =>
                        set(guess, {
                          status: "queued",
                          retryAt: Date.now() + Number(String(key).slice(5)) * 60_000,
                        })
                      }>
                      {WAITS.map(minutes => (
                        <Dropdown.Item
                          key={minutes}
                          id={`wait-${minutes}`}
                          textValue={m.ca_guess_wait_text({minutes})}>
                          <Label>
                            {minutes === 60
                              ? m.ca_guess_wait_hour()
                              : m.ca_guess_wait_minutes({count: minutes})}
                          </Label>
                        </Dropdown.Item>
                      ))}
                    </Dropdown.Menu>
                  </Dropdown.Popover>
                </Dropdown.SubmenuTrigger>
                <Dropdown.Item id="queued" textValue={m.ca_guess_back_to_queue()}>
                  <Label>{m.ca_guess_back_to_queue()}</Label>
                </Dropdown.Item>
                <Dropdown.Item id="withdrawn" textValue={m.ca_guess_withdraw()}>
                  <Label>{m.ca_guess_withdraw()}</Label>
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        )}
      </div>
    </li>
  );
}

/**
 * A puzzle's guesses: queue one (warned if it's been tried), and every guess so far with where it
 * stands, newest first.
 */
export function PuzzleGuesses({
  workspaceSlug,
  puzzleId,
}: {
  workspaceSlug: string;
  puzzleId: string;
}) {
  const workspace = useWorkspace();
  const isReadOnly = useIsReadOnly();
  const guesses = workspace.guesses.filter(g => g.puzzleId === puzzleId);
  const now = useNow(guesses);
  const [answer, setAnswer] = useState("");
  // Collapsed while the puzzle has no guesses (it's rarely needed), open once it has some; and
  // whichever way you last toggled it, after that.
  const [opened, setOpened] = useState<boolean | null>(null);
  const isOpen = opened ?? guesses.length > 0;
  const waiting = guesses.filter(isPending).length;
  const {mutate: add, isPending: isAdding} = useMutation(
    orpc.guesses.add.mutationOptions({meta: {invalidates: false}})
  );
  const typed = normalizeAnswer(answer);
  const tried = typed ? guesses.find(g => normalizeAnswer(g.answer) === typed) : undefined;
  const submit = () => {
    if (!answer.trim()) return;
    add(
      {workspaceSlug, puzzleId, answer},
      {onSuccess: () => setAnswer(""), onError: () => toast.error(m.ca_guess_queue_error())}
    );
  };
  // Archived with no guesses: nothing to show, and none can be queued.
  if (isReadOnly && guesses.length === 0) return null;
  return (
    <section
      className="flex flex-col gap-1.5 p-3"
      aria-label={m.ca_guess_guesses()}
      data-tour="guesses">
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setOpened(!isOpen)}
          className="text-muted hover:text-foreground -my-1 flex w-full items-center gap-1 py-1 text-start text-xs font-medium">
          <ChevronRightIcon
            className={cn("size-3.5 transition-transform", isOpen ? "rotate-90" : "rtl:rotate-180")}
            aria-hidden="true"
          />
          {m.ca_guess_guesses()}
          {/* No count while there are none: a "(0)" says nothing the collapsed section doesn't. */}
          {guesses.length > 0 && <span className="tabular-nums">({guesses.length})</span>}
          {waiting > 0 && (
            <Chip size="sm" variant="soft" color="accent" className="ms-auto">
              {m.ca_guess_waiting_count({count: waiting})}
            </Chip>
          )}
        </button>
      </h3>
      {isOpen && (
        <>
          {/* Archived: the guesses so far, but no new ones. */}
          {!isReadOnly && (
            <form
              className="flex items-start gap-2"
              onSubmit={event => {
                event.preventDefault();
                submit();
              }}>
              <TextField
                aria-label={m.ca_guess_queue_a_guess()}
                value={answer}
                onChange={setAnswer}
                variant="secondary"
                className="min-w-0 flex-1">
                <Input
                  placeholder={m.ca_guess_queue_a_guess()}
                  className="font-mono uppercase placeholder:font-sans placeholder:normal-case"
                />
              </TextField>
              <Button type="submit" variant="secondary" isDisabled={!answer.trim() || isAdding}>
                {m.ca_guess_queue()}
              </Button>
            </form>
          )}
          {!isReadOnly && tried && (
            <p className="text-warning flex items-center gap-1.5 text-xs">
              <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden="true" />
              {tried.status === "queued" || tried.status === "submitted"
                ? m.ca_guess_already_guessed({
                    status: STATUS[statusOf(tried)].label().toLowerCase(),
                  })
                : m.ca_guess_already_guessed_answer({
                    status: STATUS[statusOf(tried)].label().toLowerCase(),
                    answer: tried.answer,
                  })}
            </p>
          )}
          {guesses.length > 0 && (
            <ul className="divide-separator flex flex-col divide-y">
              {guesses.map(guess => (
                <GuessRow key={guess.id} guess={guess} workspaceSlug={workspaceSlug} now={now} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/**
 * The workspace's guess queue, in the header: every guess waiting to be called in (oldest first, so
 * none is forgotten) or waiting on the hunt's reply, for whoever is calling answers in. Shown only
 * while there's at least one.
 */
export function GuessQueueButton({workspaceSlug}: {workspaceSlug: string}) {
  const workspace = useWorkspace();
  const pending = workspace.guesses
    .filter(isPending)
    .toSorted((a, b) => (ms(a.createdAt) ?? 0) - (ms(b.createdAt) ?? 0));
  const now = useNow(pending);
  const names = new Map(workspace.rounds.flatMap(r => r.puzzles).map(p => [p.id, p.name]));
  const queued = pending.filter(g => g.status === "queued");
  const submitted = pending.filter(g => g.status === "submitted");
  // Only there while something is waiting: an empty queue needs no button in the header.
  if (pending.length === 0) return null;
  return (
    <Popover>
      <Badge.Anchor>
        <IconButton
          size="sm"
          variant="ghost"
          label={
            pending.length > 0
              ? m.ca_guess_queue_title_count({count: pending.length})
              : m.ca_guess_queue_title()
          }>
          <ListOrderedIcon />
        </IconButton>
        {queued.length > 0 && (
          <Badge color="accent" size="sm" placement={`top-${endSide()}`}>
            {queued.length}
          </Badge>
        )}
      </Badge.Anchor>
      <Popover.Content placement="bottom end" className="w-[min(26rem,calc(100vw-2rem))]">
        <Popover.Dialog
          aria-label={m.ca_guess_queue_title()}
          className="flex max-h-[70vh] flex-col gap-3 p-3">
          <div>
            <h2 className="text-sm font-semibold">{m.ca_guess_queue_title()}</h2>
            <p className="text-muted text-xs">{m.ca_guess_queue_help()}</p>
            <HelpLink slug="guides/guess-queue">{m.ca_guess_queue_help_link()}</HelpLink>
          </div>
          {pending.length === 0 ? (
            <p className="text-muted py-4 text-center text-sm">{m.ca_guess_none_waiting()}</p>
          ) : (
            <div className="flex min-h-0 flex-col gap-3 overflow-auto">
              {[
                [m.ca_guess_to_submit(), queued],
                [m.ca_guess_waiting_on_hunt(), submitted],
              ].map(
                ([title, list]) =>
                  typeof title === "string" &&
                  Array.isArray(list) &&
                  list.length > 0 && (
                    <section key={title}>
                      <h3 className="text-muted text-[11px] font-semibold tracking-wide uppercase">
                        {title}
                      </h3>
                      <ul className="divide-separator flex flex-col divide-y">
                        {list.map(guess => (
                          <GuessRow
                            key={guess.id}
                            guess={guess}
                            workspaceSlug={workspaceSlug}
                            now={now}
                            puzzleName={names.get(guess.puzzleId) ?? m.ca_guess_deleted_puzzle()}
                          />
                        ))}
                      </ul>
                    </section>
                  )
              )}
            </div>
          )}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
