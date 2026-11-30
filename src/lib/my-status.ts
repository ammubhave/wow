import {useLocalStorage} from "usehooks-ts";
import {z} from "zod";

import {type PresenceStatus, presenceStatusSchema} from "@/lib/presence-status";
import {m} from "@/paraglide/messages";

/*
 * Your status (account menu, like Slack's): an emoji and a message, whether to show you as away,
 * and when to clear it. Kept in this browser and shared with the team through presence, so hover
 * cards and the online list show it, and your avatar dims while you're away.
 */

/** Your status as kept here: the shared part, and when it clears itself (null: never). */
export type MyStatus = PresenceStatus & {until: number | null};

const storedSchema = presenceStatusSchema.extend({until: z.number().nullable()});

/**
 * Ready-made statuses, one click each (with how long they last, in minutes, or "tomorrow"). Their
 * text is read when used (a getter), so it's in the language of the moment.
 */
export const STATUS_PRESETS: (PresenceStatus & {clearAfter: ClearAfter})[] = [
  {
    emoji: "🚶",
    get text() {
      return m.core_lib_status_preset_away();
    },
    away: true,
    clearAfter: "never",
  },
  {
    emoji: "☕",
    get text() {
      return m.core_lib_status_preset_break();
    },
    away: false,
    clearAfter: "30m",
  },
  {
    emoji: "🍽️",
    get text() {
      return m.core_lib_status_preset_food();
    },
    away: true,
    clearAfter: "1h",
  },
  {
    emoji: "😴",
    get text() {
      return m.core_lib_status_preset_sleeping();
    },
    away: true,
    clearAfter: "tomorrow",
  },
  {
    emoji: "🎧",
    get text() {
      return m.core_lib_status_preset_call();
    },
    away: false,
    clearAfter: "1h",
  },
  {
    emoji: "🧩",
    get text() {
      return m.core_lib_status_preset_puzzle();
    },
    away: false,
    clearAfter: "4h",
  },
];

export const CLEAR_AFTER = [
  {
    id: "never",
    get label() {
      return m.core_lib_status_clear_never();
    },
  },
  {
    id: "30m",
    get label() {
      return m.core_lib_status_clear_30m();
    },
  },
  {
    id: "1h",
    get label() {
      return m.core_lib_status_clear_1h();
    },
  },
  {
    id: "4h",
    get label() {
      return m.core_lib_status_clear_4h();
    },
  },
  {
    id: "tomorrow",
    get label() {
      return m.core_lib_status_clear_tomorrow();
    },
  },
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
