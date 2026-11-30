import {m} from "@/paraglide/messages";

const puzzleStatuses: {
  id: "active" | "solved" | "warning" | "stuck";
  readonly groupLabel: string;
  dotColor: string;
  bgColor?: string;
  bgColorNoHover?: string;
  values: {value: string | null; readonly label: string}[];
}[] = [
  {
    id: "active",
    get groupLabel() {
      return m.core_lib_puzzle_status_group_active();
    },
    dotColor: "bg-accent",
    values: [
      {
        value: null,
        get label() {
          return m.core_lib_puzzle_status_none();
        },
      },
      {
        value: "active",
        get label() {
          return m.core_lib_puzzle_status_active();
        },
      },
    ],
  },
  {
    id: "solved",
    get groupLabel() {
      return m.core_lib_puzzle_status_group_solved();
    },
    dotColor: "bg-success",
    bgColor: "bg-success-soft hover:bg-success-soft/50",
    bgColorNoHover: "bg-success-soft",
    values: [
      {
        value: "solved",
        get label() {
          return m.core_lib_puzzle_status_solved();
        },
      },
      {
        value: "backsolved",
        get label() {
          return m.core_lib_puzzle_status_backsolved();
        },
      },
    ],
  },
  {
    id: "warning",
    get groupLabel() {
      return m.core_lib_puzzle_status_group_warning();
    },
    dotColor: "bg-warning",
    bgColor: "bg-warning-soft hover:bg-warning-soft/50",
    bgColorNoHover: "bg-warning-soft",
    values: [
      {
        value: "needs_eyes",
        get label() {
          return m.core_lib_puzzle_status_needs_eyes();
        },
      },
      {
        value: "extraction",
        get label() {
          return m.core_lib_puzzle_status_extraction();
        },
      },
    ],
  },
  {
    id: "stuck",
    get groupLabel() {
      return m.core_lib_puzzle_status_group_stuck();
    },
    dotColor: "bg-danger",
    bgColor: "bg-danger-soft hover:bg-danger-soft/50",
    bgColorNoHover: "bg-danger-soft",
    values: [
      {
        value: "stuck",
        get label() {
          return m.core_lib_puzzle_status_stuck();
        },
      },
      {
        value: "pending",
        get label() {
          return m.core_lib_puzzle_status_pending();
        },
      },
      {
        value: "very_stuck",
        get label() {
          return m.core_lib_puzzle_status_very_stuck();
        },
      },
    ],
  },
];

export function getPuzzleStatusGroups() {
  return puzzleStatuses;
}

export function getPuzzleStatusOptions() {
  return puzzleStatuses.flatMap(group => group.values);
}

function findStatusGroup(status: string | null) {
  for (const group of puzzleStatuses) {
    if (group.values.some(v => v.value === status)) {
      return group;
    }
  }
  return null;
}

export function getBgColorClassNamesForPuzzleStatus(status: string | null) {
  const group = findStatusGroup(status);
  if (group) {
    return group.bgColor;
  }
  return undefined;
}

export function getBgColorClassNamesForPuzzleStatusNoHover(status: string | null) {
  const group = findStatusGroup(status);
  if (group) {
    return group.bgColorNoHover;
  }
  return undefined;
}

/**
 * A small dot in the status's colour, beside it in status menus so they read at a glance. None for
 * "None".
 */
/** The status's dot colour class, or null for "None". */
export function statusDotColor(status: string | null) {
  return (status === null ? null : findStatusGroup(status)?.dotColor) ?? null;
}

export function StatusDot({status}: {status: string | null}) {
  const group = status === null ? null : findStatusGroup(status);
  return (
    <span
      aria-hidden
      className={`size-2 shrink-0 rounded-full ${group?.dotColor ?? "bg-transparent"}`}
    />
  );
}
