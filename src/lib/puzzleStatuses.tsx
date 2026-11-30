const puzzleStatuses = [
  {
    groupLabel: "Active",
    dotColor: "bg-accent",
    values: [
      {value: null, label: "None"},
      {value: "active", label: "Active"},
    ],
  },
  {
    groupLabel: "Solved",
    dotColor: "bg-success",
    bgColor: "bg-success-soft hover:bg-success-soft/50",
    bgColorNoHover: "bg-success-soft",
    values: [
      {value: "solved", label: "Solved"},
      {value: "backsolved", label: "Backsolved"},
    ],
  },
  {
    groupLabel: "Warning",
    dotColor: "bg-warning",
    bgColor: "bg-warning-soft hover:bg-warning-soft/50",
    bgColorNoHover: "bg-warning-soft",
    values: [
      {value: "needs_eyes", label: "Needs eyes"},
      {value: "extraction", label: "Extraction"},
    ],
  },
  {
    groupLabel: "Stuck",
    dotColor: "bg-danger",
    bgColor: "bg-danger-soft hover:bg-danger-soft/50",
    bgColorNoHover: "bg-danger-soft",
    values: [
      {value: "stuck", label: "Stuck"},
      {value: "pending", label: "Pending"},
      {value: "very_stuck", label: "Very stuck"},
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
