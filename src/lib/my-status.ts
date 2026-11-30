import {useLocalStorage} from "usehooks-ts";

import type {PresenceStatus} from "@/lib/presence-status";

/*
 * Your status (account menu): away, on a break or sleeping, or none while you're active. Kept in
 * this browser and shared with the team through presence, so hover cards and the online list
 * show it, and your avatar dims while you're away or asleep.
 */

export const STATUS_LABELS: Record<PresenceStatus, {label: string; emoji: string}> = {
  away: {label: "Away", emoji: "🚶"},
  break: {label: "On a break", emoji: "☕"},
  sleeping: {label: "Sleeping", emoji: "😴"},
};

/** Your status in this browser, and the switch for it (kept in step across tabs). */
export function useMyStatus() {
  return useLocalStorage<PresenceStatus | null>("wow:status", null);
}

/** Whether someone with this status is out (dimmed): away or asleep, not just on a break. */
export const isOut = (status: PresenceStatus | null | undefined) =>
  status === "away" || status === "sleeping";
