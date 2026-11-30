import {Avatar} from "@heroui/react";
import {useQuery} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import {createContext, use} from "react";

import {userAvatarSrc, userInitials} from "@/components/user-hover-card";
import {useMountedAt} from "@/lib/arrivals";
import {authClient} from "@/lib/auth-client";
import {workspaceQueryOptions} from "@/lib/workspace-mutations";

/**
 * When the board opened. A new row mounts after its puzzle was added, so changes are compared with
 * this rather than with the row's own mount.
 */
export const BoardOpenedAtContext = createContext<number | null>(null);

/** Older changes don't flash, so a row scrolled back into view doesn't replay one. */
const RECENT_MS = 10_000;

const CHANGES = new Set(["create", "updateStatus", "updateAnswer", "updateImportance"]);

/**
 * On a board row: when a teammate adds or changes the puzzle (status, answer, importance) or adds
 * the round, the cell glows briefly and their avatar pops up beside the name, so the board feels
 * alive. Reads just this row's latest change from the workspace cache, so a row re-renders only for
 * its own.
 */
export function TeammateChangeFlash(target: {puzzleId: string} | {roundId: string}) {
  const {workspaceSlug} = useParams({from: "/_workspace/$workspaceSlug"});
  const me = authClient.useSession().data?.user.id;
  const mountedAt = useMountedAt();
  const openedAt = use(BoardOpenedAtContext) ?? mountedAt;
  const puzzleId = "puzzleId" in target ? target.puzzleId : undefined;
  const roundId = "roundId" in target ? target.roundId : undefined;
  const change = useQuery({
    ...workspaceQueryOptions(workspaceSlug),
    select: wire => {
      const entry = wire.activityLogEntries.find(e =>
        puzzleId !== undefined
          ? e.puzzle_activity_log_entry?.puzzleId === puzzleId &&
            CHANGES.has(e.puzzle_activity_log_entry.subType)
          : e.round_activity_log_entry?.roundId === roundId &&
            e.round_activity_log_entry?.subType === "create"
      );
      return (
        entry && {
          id: entry.activity_log_entry.id,
          createdAt: entry.activity_log_entry.createdAt,
          user: entry.user,
        }
      );
    },
  }).data;
  // Only changes made while you're watching, by someone else.
  if (!change?.user || change.user.id === me) return null;
  const at = new Date(change.createdAt).getTime();
  if (at < openedAt || mountedAt - at > RECENT_MS) return null;
  return (
    <>
      <span
        key={`${change.id}-glow`}
        aria-hidden
        className="animate-teammate-glow bg-accent/25 pointer-events-none absolute inset-0"
      />
      <span
        key={`${change.id}-who`}
        className="animate-teammate-badge bg-foreground/80 text-background pointer-events-none absolute end-1 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-full py-0.5 ps-0.5 pe-2 text-[10px]"
        aria-live="polite">
        <Avatar size="sm" className="size-4 text-[7px]">
          <Avatar.Image src={userAvatarSrc(change.user)} alt="" />
          <Avatar.Fallback>{userInitials(change.user.name)}</Avatar.Fallback>
        </Avatar>
        {change.user.name.split(" ")[0]}
      </span>
    </>
  );
}
