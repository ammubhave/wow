import {useLocalStorage} from "usehooks-ts";
import {z} from "zod";

import {type PresenceStatus, presenceStatusSchema} from "@/lib/presence-status";

/*
 * Your status (account menu, like Slack's): an emoji and a message, whether to show you as away,
 * and when to clear it. Kept in this browser and shared with the team through presence, so hover
 * cards and the online list show it, and your avatar dims while you're away.
 */

/** Your status as kept here: the shared part, and when it clears itself (null: never). */
export type MyStatus = PresenceStatus & {until: number | null};

const storedSchema = presenceStatusSchema.extend({until: z.number().nullable()});

/** Ready-made statuses, one click each (with how long they last, in minutes, or "tomorrow"). */
export const STATUS_PRESETS: (PresenceStatus & {clearAfter: ClearAfter})[] = [
  {emoji: "🚶", text: "Away", away: true, clearAfter: "never"},
  {emoji: "☕", text: "On a break", away: false, clearAfter: "30m"},
  {emoji: "🍽️", text: "Getting food", away: true, clearAfter: "1h"},
  {emoji: "😴", text: "Sleeping", away: true, clearAfter: "tomorrow"},
  {emoji: "🎧", text: "On a call", away: false, clearAfter: "1h"},
  {emoji: "🧩", text: "Deep in a puzzle", away: false, clearAfter: "4h"},
];

export const CLEAR_AFTER = [
  {id: "never", label: "Do not clear"},
  {id: "30m", label: "30 minutes"},
  {id: "1h", label: "1 hour"},
  {id: "4h", label: "4 hours"},
  {id: "tomorrow", label: "Tomorrow morning"},
] as const;
export type ClearAfter = (typeof CLEAR_AFTER)[number]["id"];

/** When a status set now with this "clear after" ends (null: never). */
export function clearTime(clearAfter: ClearAfter, now = Date.now()): number | null {
  const minutes = {"30m": 30, "1h": 60, "4h": 240}[clearAfter as "30m" | "1h" | "4h"];
  if (minutes) return now + minutes * 60_000;
  if (clearAfter === "tomorrow") {
    const morning = new Date(now);
    morning.setDate(morning.getDate() + 1);
    morning.setHours(8, 0, 0, 0);
    return morning.getTime();
  }
  return null;
}

/** Your status in this browser (null once it has cleared itself), and the switch for it. */
export function useMyStatus() {
  const [stored, setStored] = useLocalStorage<MyStatus | null>("wow:status", null, {
    // Anything else (an old value, a hand edit) reads as no status.
    deserializer: raw => {
      try {
        return storedSchema.nullable().catch(null).parse(JSON.parse(raw));
      } catch {
        return null;
      }
    },
  });
  const current = stored && (stored.until === null || stored.until > Date.now()) ? stored : null;
  return [current, setStored] as const;
}

/** The part of a status the team sees. */
export const sharedStatus = (status: MyStatus | null): PresenceStatus | null =>
  status && {emoji: status.emoji, text: status.text, away: status.away};

/** Whether someone with this status shows as away (dimmed). */
export const isOut = (status: PresenceStatus | null | undefined) => status?.away === true;
