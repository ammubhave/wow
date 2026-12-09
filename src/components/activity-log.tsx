import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {Link, useParams} from "@tanstack/react-router";
import {
  CheckIcon,
  FolderMinusIcon,
  FolderPlusIcon,
  LogInIcon,
  OctagonAlertIcon,
  PuzzleIcon,
} from "lucide-react";
import {useState} from "react";
import {cn} from "tailwind-variants";
import {useFormatter, useNow} from "use-intl";

import type {MergedEntry} from "@/lib/activity-merge";
import {formatAnswers} from "@/lib/answers";
import {displayUser} from "@/lib/deleted-user";
import {getPuzzleImportance} from "@/lib/puzzleImportances";
import {getPuzzleStatusOptions} from "@/lib/puzzleStatuses";
import {m} from "@/paraglide/messages";

import {UserHoverCard} from "./user-hover-card";

/**
 * "5 minutes ago"-style text that keeps itself current. The ticking clock lives here, not in the
 * caller, so only this text re-renders on each tick. Relative-time output is coarse (seconds only
 * for the first minute), so a 10s tick is plenty.
 */
export function RelativeTime({date}: {date: Date | string | number}) {
  const now = useNow({updateInterval: 10_000});
  const format = useFormatter();
  const at = new Date(date);
  // The server's clock can run a little ahead of this computer's: never say "in 4 seconds" for
  // something that already happened.
  if (at.getTime() > now.getTime() - 5_000) return m.ca_relative_time_just_now();
  return format.relativeTime(at, now);
}

type ActivityLogEntry = MergedEntry;

/** The entry's sentence ("Ann updated the status of Foo to Solved"), its names as links and cards. */
function ActivityLogSentence({
  activityItem,
  workspaceSlug,
}: {
  activityItem: ActivityLogEntry;
  workspaceSlug: string;
}) {
  const user = displayUser(activityItem.user);
  const userMarkup = ({children}: {children?: React.ReactNode}) =>
    user ? (
      <UserHoverCard user={user}>
        <span className="hover:text-muted text-foreground cursor-default font-medium">
          <bdi>{children}</bdi>
        </span>
      </UserHoverCard>
    ) : null;
  const userName = user?.name ?? "";
  if (activityItem.workspace_activity_log_entry?.subType === "join") {
    return (
      <ParaglideMessage
        message={m.ca_activity_joined}
        inputs={{userName}}
        markup={{user: userMarkup}}
      />
    );
  }
  const puzzleEntry = activityItem.puzzle_activity_log_entry;
  if (puzzleEntry) {
    const puzzleMarkup = ({children}: {children?: React.ReactNode}) =>
      puzzleEntry.puzzleId ? (
        <Link
          to="/$workspaceSlug/puzzles/$puzzleId"
          params={{workspaceSlug, puzzleId: puzzleEntry.puzzleId}}
          className="text-foreground font-medium">
          <bdi>{children}</bdi>
        </Link>
      ) : (
        <bdi className="text-foreground font-medium">{children}</bdi>
      );
    const puzzleName = puzzleEntry.puzzleName;
    if (puzzleEntry.subType === "create" || puzzleEntry.subType === "delete") {
      return (
        <ParaglideMessage
          message={
            puzzleEntry.subType === "create"
              ? m.ca_activity_puzzle_created
              : m.ca_activity_puzzle_deleted
          }
          inputs={{userName, puzzleName}}
          markup={{user: userMarkup, puzzle: puzzleMarkup}}
        />
      );
    }
    const field = puzzleEntry.field;
    if (field === null) {
      return (
        <ParaglideMessage
          message={
            puzzleEntry.subType === "updateStatus"
              ? m.ca_activity_puzzle_status
              : puzzleEntry.subType === "updateImportance"
                ? m.ca_activity_puzzle_importance
                : m.ca_activity_puzzle_answer
          }
          inputs={{userName, puzzleName}}
          markup={{user: userMarkup, puzzle: puzzleMarkup}}
        />
      );
    }
    if (activityItem.answer && puzzleEntry.subType === "updateStatus") {
      return (
        <ParaglideMessage
          message={
            field === "backsolved"
              ? m.ca_activity_puzzle_backsolved_answer
              : m.ca_activity_puzzle_solved_answer
          }
          inputs={{userName, puzzleName, value: formatAnswers(activityItem.answer)}}
          markup={{
            user: userMarkup,
            puzzle: puzzleMarkup,
            value: ({children}) => <bdi className="font-mono">{children}</bdi>,
          }}
        />
      );
    }
    const value =
      puzzleEntry.subType === "updateAnswer"
        ? formatAnswers(field)
        : puzzleEntry.subType === "updateStatus"
          ? (getPuzzleStatusOptions().find(option => option.value === field)?.label ?? field)
          : (getPuzzleImportance(field)?.label ?? field);
    return (
      <ParaglideMessage
        message={
          puzzleEntry.subType === "updateStatus"
            ? m.ca_activity_puzzle_status_to
            : puzzleEntry.subType === "updateImportance"
              ? m.ca_activity_puzzle_importance_to
              : m.ca_activity_puzzle_answer_to
        }
        inputs={{userName, puzzleName, value}}
        markup={{
          user: userMarkup,
          puzzle: puzzleMarkup,
          value: ({children}) =>
            puzzleEntry.subType === "updateAnswer" ? (
              <bdi className="font-mono">{children}</bdi>
            ) : (
              children
            ),
        }}
      />
    );
  }
  const roundEntry = activityItem.round_activity_log_entry;
  if (roundEntry) {
    return (
      <ParaglideMessage
        message={
          roundEntry.subType === "create"
            ? m.ca_activity_round_created
            : m.ca_activity_round_deleted
        }
        inputs={{userName, roundName: roundEntry.roundName}}
        markup={{
          user: userMarkup,
          round: ({children}) => <bdi className="text-foreground font-medium">{children}</bdi>,
        }}
      />
    );
  }
  return null;
}

export function ActivityLogItem({
  activityItem,
  showIcon = true,
  relativeTime = false,
  truncate = false,
}: {
  activityItem: MergedEntry;
  showIcon?: boolean;
  relativeTime?: boolean;
  /** On one line, cut off with "…" when it doesn't fit, and shown in full on hover. */
  truncate?: boolean;
}) {
  const {workspaceSlug} = useParams({from: "/_workspace/$workspaceSlug"});
  const format = useFormatter();
  // The whole sentence, as a native tooltip, only while it's cut off. (A tooltip component would
  // wrap the text's own links and name card in a button.)
  const [fullText, setFullText] = useState<string>();
  return (
    <div className={cn("flex items-center gap-x-4", truncate && "min-w-0")}>
      {showIcon && (
        <div className="relative flex size-6 flex-none items-center justify-center">
          <div
            className={cn(
              "size-5 rounded-full flex items-center justify-center *:size-3",
              (activityItem.round_activity_log_entry?.subType === "create" ||
                activityItem.puzzle_activity_log_entry?.subType === "create") &&
                "bg-accent text-accent-foreground",
              (activityItem.round_activity_log_entry?.subType === "delete" ||
                activityItem.puzzle_activity_log_entry?.subType === "delete") &&
                "bg-danger text-danger-foreground",
              (activityItem.puzzle_activity_log_entry?.subType === "updateStatus" ||
                activityItem.puzzle_activity_log_entry?.subType === "updateImportance") &&
                "bg-default text-default-foreground",
              activityItem.puzzle_activity_log_entry?.subType === "updateAnswer" &&
                "bg-success text-success-foreground",
              activityItem.workspace_activity_log_entry?.subType === "join" &&
                "bg-accent-soft text-accent-soft-foreground"
            )}>
            {(activityItem.round_activity_log_entry?.subType === "create" ||
              activityItem.puzzle_activity_log_entry?.subType === "create") && (
              <FolderPlusIcon aria-hidden="true" />
            )}
            {(activityItem.round_activity_log_entry?.subType === "delete" ||
              activityItem.puzzle_activity_log_entry?.subType === "delete") && (
              <FolderMinusIcon aria-hidden="true" />
            )}
            {activityItem.puzzle_activity_log_entry?.subType === "updateStatus" &&
              (activityItem.puzzle_activity_log_entry.field === "solved" ||
              activityItem.puzzle_activity_log_entry.field === "backsolved" ||
              activityItem.puzzle_activity_log_entry.field === "obsolete" ? (
                <CheckIcon aria-hidden="true" />
              ) : activityItem.puzzle_activity_log_entry.field === "stuck" ||
                activityItem.puzzle_activity_log_entry.field === "very_stuck" ||
                activityItem.puzzle_activity_log_entry.field === "pending" ? (
                <OctagonAlertIcon aria-hidden="true" />
              ) : (
                <PuzzleIcon aria-hidden="true" />
              ))}
            {(activityItem.puzzle_activity_log_entry?.subType === "updateImportance" ||
              activityItem.puzzle_activity_log_entry?.subType === "updateAnswer") && (
              <PuzzleIcon aria-hidden="true" />
            )}
            {activityItem.workspace_activity_log_entry?.subType === "join" && (
              <LogInIcon className="rtl:-scale-x-100" aria-hidden="true" />
            )}
          </div>
        </div>
      )}
      <p
        className={cn("text-muted flex-auto py-0.5 text-xs/5", truncate && "min-w-0 truncate")}
        title={truncate ? fullText : undefined}
        onPointerEnter={
          truncate
            ? event => {
                const text = event.currentTarget;
                setFullText(
                  text.scrollWidth > text.clientWidth ? text.textContent.trim() : undefined
                );
              }
            : undefined
        }>
        <ActivityLogSentence activityItem={activityItem} workspaceSlug={workspaceSlug} />{" "}
      </p>
      <time
        dateTime={activityItem.activity_log_entry.createdAt.toString()}
        className="text-muted flex-none py-0.5 text-xs/5 tabular-nums">
        {relativeTime ? (
          <RelativeTime date={activityItem.activity_log_entry.createdAt} />
        ) : (
          // Arrives as an ISO string over the workspace websocket (JSON), despite the Date type.
          format.dateTime(new Date(activityItem.activity_log_entry.createdAt), {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "numeric",
          })
        )}
      </time>
    </div>
  );
}
