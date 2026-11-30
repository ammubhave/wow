import {Chip, Tooltip} from "@heroui/react";
import NumberFlow, {NumberFlowGroup} from "@number-flow/react";
import {TimerIcon} from "lucide-react";
import {useNow} from "use-intl";

import {useWorkspace} from "@/hooks/use-workspace";
import {intlLocale} from "@/lib/direction";
import {m} from "@/paraglide/messages";

/** In the viewer's own time zone. */
const timeFormat = new Intl.DateTimeFormat(intlLocale(), {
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
  if (days > 0) return m.ca_hunt_clock_duration_days({days, hours});
  if (hours > 0) return m.ca_hunt_clock_duration_hours({hours, minutes: mins});
  return m.ca_hunt_clock_duration_minutes({minutes: mins});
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
  if (start !== undefined && now < start)
    label = m.ca_hunt_clock_starts_in({duration: formatDuration(start - now)});
  else if (end !== undefined && now >= end) label = m.ca_hunt_clock_over();
  else if (end !== undefined) label = m.ca_hunt_clock_left({duration: formatDuration(end - now)});
  else label = m.ca_hunt_clock_elapsed({duration: formatDuration(now - start!)});

  const details = [
    start !== undefined && m.ca_hunt_clock_starts_at({time: timeFormat.format(start)}),
    end !== undefined && m.ca_hunt_clock_ends_at({time: timeFormat.format(end)}),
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
      aria-label={m.ca_hunt_countdown_aria({duration: formatDuration(left)})}
      className="mb-3 flex flex-col items-center gap-3">
      <span className="text-muted text-xs font-medium tracking-wider uppercase">
        {m.ca_hunt_countdown_title()}
      </span>
      <NumberFlowGroup>
        <div className="flex items-start gap-4 sm:gap-6" aria-hidden="true">
          {days > 0 && (
            <CountdownUnit
              value={days}
              label={m.ca_hunt_countdown_days({count: days})}
              pad={false}
            />
          )}
          <CountdownUnit value={hours} label={m.ca_hunt_countdown_hours()} />
          <CountdownUnit value={minutes} label={m.ca_hunt_countdown_minutes()} max={5} />
          <CountdownUnit value={seconds} label={m.ca_hunt_countdown_seconds()} max={5} />
        </div>
      </NumberFlowGroup>
    </div>
  );
}
