import {Chip, Tooltip} from "@heroui/react";
import NumberFlow, {NumberFlowGroup} from "@number-flow/react";
import {TimerIcon} from "lucide-react";
import {useNow} from "use-intl";

import {useWorkspace} from "@/hooks/use-workspace";

/** In the viewer's own time zone. */
const timeFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** "2d 4h", "3h 12m", "8m". */
function formatDuration(ms: number) {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

/**
 * The hunt clock in the header, if the workspace set hunt times (they're optional): time until the
 * start, then time elapsed (and left, with an end time), then "Hunt over".
 */
export function HuntClock() {
  const {huntStartsAt, huntEndsAt} = useWorkspace();
  const now = useNow({updateInterval: 30_000}).getTime();
  if (!huntStartsAt && !huntEndsAt) return null;
  const start = huntStartsAt ? new Date(huntStartsAt).getTime() : undefined;
  const end = huntEndsAt ? new Date(huntEndsAt).getTime() : undefined;

  let label: string;
  if (start !== undefined && now < start) label = `Starts in ${formatDuration(start - now)}`;
  else if (end !== undefined && now >= end) label = "Hunt over";
  else if (end !== undefined) label = `${formatDuration(end - now)} left`;
  else label = `${formatDuration(now - start!)} in`;

  const details = [
    start !== undefined && `Starts ${timeFormat.format(start)}`,
    end !== undefined && `Ends ${timeFormat.format(end)}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Tooltip delay={300}>
      <Tooltip.Trigger>
        <Chip
          size="sm"
          variant="secondary"
          className="hidden shrink-0 gap-1 whitespace-nowrap tabular-nums sm:inline-flex">
          <TimerIcon className="size-3.5" />
          <Chip.Label>{label}</Chip.Label>
        </Chip>
      </Tooltip.Trigger>
      <Tooltip.Content>{details}</Tooltip.Content>
    </Tooltip>
  );
}

/** Milliseconds until the hunt starts, ticking every second; null without a start time or once it's started. */
function useTimeToStart() {
  const {huntStartsAt} = useWorkspace();
  const now = useNow({updateInterval: 1000}).getTime();
  if (!huntStartsAt) return null;
  const left = new Date(huntStartsAt).getTime() - now;
  return left > 0 ? left : null;
}

const TWO_DIGITS = {minimumIntegerDigits: 2};

function CountdownUnit({
  value,
  label,
  max,
  pad = true,
}: {
  value: number;
  label: string;
  max?: number;
  /** Two digits ("04"), as on a clock; days aren't padded. */
  pad?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-1">
      <NumberFlow
        value={value}
        trend={-1}
        format={pad ? TWO_DIGITS : undefined}
        // The tens digit of minutes and seconds only goes to 5, so it rolls 0 → 5, not via 9.
        digits={max === undefined ? undefined : {1: {max}}}
        className="text-foreground text-4xl font-semibold tabular-nums sm:text-5xl"
      />
      <span className="text-muted text-[11px] tracking-wider uppercase">{label}</span>
    </div>
  );
}

/**
 * A big countdown to the hunt's start, its digits rolling down each second (NumberFlow). On the
 * board before anything's been added, so it never takes room from puzzles.
 */
export function HuntCountdown({fallback}: {fallback?: React.ReactNode}) {
  const left = useTimeToStart();
  if (left === null) return fallback;
  const total = Math.floor(left / 1000);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return (
    <div
      role="timer"
      aria-label={`The hunt starts in ${formatDuration(left)}`}
      className="mb-3 flex flex-col items-center gap-3">
      <span className="text-muted text-xs font-medium tracking-wider uppercase">
        Hunt starts in
      </span>
      <NumberFlowGroup>
        <div className="flex items-start gap-4 sm:gap-6" aria-hidden="true">
          {days > 0 && (
            <CountdownUnit value={days} label={days === 1 ? "day" : "days"} pad={false} />
          )}
          <CountdownUnit value={hours} label="hours" />
          <CountdownUnit value={minutes} label="min" max={5} />
          <CountdownUnit value={seconds} label="sec" max={5} />
        </div>
      </NumberFlowGroup>
    </div>
  );
}
