import {ChartTooltip, KPIGroup} from "@heroui-pro/react";
import {AreaChart} from "@heroui-pro/react/area-chart";
import {KPI} from "@heroui-pro/react/kpi";
import {TrendChip} from "@heroui-pro/react/trend-chip";
import {Card} from "@heroui/react";
import {Link} from "@tanstack/react-router";
import {StarIcon} from "lucide-react";
import {useState} from "react";
import {cn} from "tailwind-variants";

import {CountUp} from "@/components/count-up";
import {
  formatDuration,
  RECENT_HOURS,
  type PacePoint,
  type TeamStats,
  type TimedSolve,
} from "@/features/awards/team-stats";
import {intlLocale} from "@/lib/direction";
import {m} from "@/paraglide/messages";

const hoverTime = new Intl.DateTimeFormat(intlLocale(), {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});
const dayTick = new Intl.DateTimeFormat(intlLocale(), {weekday: "short", hour: "numeric"});
const hourTick = new Intl.DateTimeFormat(intlLocale(), {hour: "numeric", minute: "2-digit"});

const rate = (n: number) =>
  n >= 10 ? Math.round(n).toString() : n >= 1 ? n.toFixed(1) : n.toFixed(2);

/** The recent solve rate against the whole hunt's: up or down past 15%, or level. */
function trendOf(recent: number, overall: number | null) {
  if (overall === null || overall === 0) return "neutral";
  if (recent > overall * 1.15) return "up";
  if (recent < overall * 0.85) return "down";
  return "neutral";
}

/** How many quickest and longest solves to list. */
const LIST = 5;

/**
 * The team's pace on the Stats page: solve rate, time from unlock to solve, unlocks against solves
 * over the hunt, and how each round is going.
 */
export function TeamStatsSection({
  stats,
  workspaceSlug,
  isLive,
}: {
  stats: TeamStats;
  workspaceSlug: string;
  isLive: boolean;
}) {
  if (stats.puzzles === 0) return null;
  const quickest = stats.timed.filter(solve => !solve.isBacksolve).slice(0, LIST);
  const longest = stats.timed
    .filter(solve => !solve.isBacksolve)
    .toReversed()
    .slice(0, LIST);
  return (
    <section aria-label={m.cn_team_stats_heading()} className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{m.cn_team_stats_heading()}</h2>
      <Card>
        <Card.Content className="flex flex-col gap-4">
          {/* Each value at the top of its tile, under its title: centered (HeroUI's default), a value
              with a caption under it sat higher than one without (Still open). */}
          <KPIGroup>
            <KPI>
              <KPI.Header>
                <KPI.Title>{m.cn_team_stats_per_hour()}</KPI.Title>
              </KPI.Header>
              <KPI.Content className="items-start">
                <div className="flex flex-col">
                  <span className="text-2xl font-semibold tabular-nums">
                    {stats.perHour === null ? "—" : <CountUp value={stats.perHour} format={rate} />}
                  </span>
                  {isLive && stats.recentPerHour !== null && (
                    // HeroUI's trend chip: up (green) or down (red) against the pace over the hunt.
                    <TrendChip
                      size="sm"
                      trend={trendOf(stats.recentPerHour, stats.perHour)}
                      className="mt-1 w-fit tabular-nums">
                      {m.cn_team_stats_recent_rate({
                        rate: rate(stats.recentPerHour),
                        hours: RECENT_HOURS,
                      })}
                    </TrendChip>
                  )}
                </div>
              </KPI.Content>
            </KPI>
            <KPIGroup.Separator />
            <KPI>
              <KPI.Header>
                <KPI.Title>{m.cn_team_stats_median_title()}</KPI.Title>
              </KPI.Header>
              <KPI.Content className="items-start">
                <div className="flex flex-col">
                  <span className="text-2xl font-semibold tabular-nums">
                    {stats.medianTook === null ? "—" : formatDuration(stats.medianTook)}
                  </span>
                  <span className="text-muted text-xs">{m.cn_team_stats_median_caption()}</span>
                </div>
              </KPI.Content>
            </KPI>
            <KPIGroup.Separator />
            <KPI>
              <KPI.Header>
                <KPI.Title>{m.cn_team_stats_solved()}</KPI.Title>
              </KPI.Header>
              <KPI.Content className="items-start">
                <div className="flex flex-col">
                  <span className="text-2xl font-semibold tabular-nums">
                    <CountUp value={stats.solved} />
                    <span className="text-muted text-base font-normal">
                      {m.cn_team_stats_of_total({total: stats.puzzles})}
                    </span>
                  </span>
                  <span className="text-muted text-xs tabular-nums">
                    {m.cn_team_stats_forward_backsolved({
                      forward: stats.forward,
                      backsolved: stats.backsolved,
                    })}
                  </span>
                </div>
              </KPI.Content>
            </KPI>
            <KPIGroup.Separator />
            <KPI>
              <KPI.Header>
                <KPI.Title>{m.cn_team_stats_still_open()}</KPI.Title>
              </KPI.Header>
              <KPI.Content className="items-start">
                <span className="text-2xl font-semibold tabular-nums">
                  <CountUp value={stats.open} />
                </span>
              </KPI.Content>
            </KPI>
          </KPIGroup>
          <PaceChart pace={stats.pace} />
        </Card.Content>
      </Card>

      {(quickest.length > 0 || stats.metas.length > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {quickest.length > 0 && (
            <SolveList
              title={m.cn_team_stats_quickest()}
              solves={quickest}
              workspaceSlug={workspaceSlug}
            />
          )}
          {longest.length > 1 && (
            <SolveList
              title={m.cn_team_stats_longest()}
              solves={longest}
              workspaceSlug={workspaceSlug}
            />
          )}
          {stats.metas.length > 0 && (
            <SolveList
              title={m.cn_team_stats_metas_order()}
              solves={stats.metas}
              workspaceSlug={workspaceSlug}
            />
          )}
        </div>
      )}

      {stats.rounds.length > 1 && (
        <Card>
          <Card.Header>
            <Card.Title>{m.cn_team_stats_by_round()}</Card.Title>
          </Card.Header>
          <Card.Content className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-muted text-left text-xs">
                  <th className="py-1 pe-3 font-normal">{m.cn_team_stats_round()}</th>
                  <th className="py-1 pe-3 text-right font-normal">{m.cn_team_stats_solved()}</th>
                  <th className="py-1 text-right font-normal">{m.cn_team_stats_median_time()}</th>
                </tr>
              </thead>
              <tbody>
                {stats.rounds.map(round => (
                  <tr key={round.id} className="border-separator border-t">
                    <td className="max-w-0 truncate py-1.5 pe-3">
                      <bdi>{round.name}</bdi>
                    </td>
                    <td dir="ltr" className="py-1.5 pe-3 text-right whitespace-nowrap tabular-nums">
                      {round.solved}/{round.total}
                    </td>
                    <td className="text-muted py-1.5 text-right whitespace-nowrap tabular-nums">
                      {round.medianTook === null ? "—" : formatDuration(round.medianTook)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card.Content>
        </Card>
      )}

      {stats.timeline && stats.timeline.bars.length > 1 && (
        <HuntTimeline timeline={stats.timeline} workspaceSlug={workspaceSlug} />
      )}
    </section>
  );
}

/**
 * The hunt at a glance: a bar per puzzle, from when it was added to when it was solved (green;
 * metas gold), or on to now while it's open. Long hunts scroll inside the card.
 */
function HuntTimeline({
  timeline,
  workspaceSlug,
}: {
  timeline: NonNullable<TeamStats["timeline"]>;
  workspaceSlug: string;
}) {
  const {bars, start, end} = timeline;
  const span = end - start;
  const at = (time: number) => `${((time - start) / span) * 100}%`;
  const spansDays = span > 20 * 3_600_000;
  const ticks = Array.from({length: 5}, (_, i) => start + (span * i) / 4);
  return (
    <Card>
      <Card.Header>
        <Card.Title>{m.cn_team_stats_timeline_title()}</Card.Title>
        <Card.Description>{m.cn_team_stats_timeline_description()}</Card.Description>
      </Card.Header>
      <Card.Content className="flex flex-col gap-1">
        <div className="text-muted grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-x-3 text-[10px]">
          <span />
          <div className="relative h-4">
            {ticks.map((tick, i) => (
              <span
                key={tick}
                className={cn(
                  "absolute whitespace-nowrap tabular-nums",
                  i === 0 ? "" : i === ticks.length - 1 ? "-translate-x-full" : "-translate-x-1/2"
                )}
                style={{left: at(tick)}}
                dir="auto">
                {(spansDays ? dayTick : hourTick).format(tick)}
              </span>
            ))}
          </div>
        </div>
        <ul
          className="flex max-h-96 flex-col gap-1 overflow-y-auto"
          aria-label={m.cn_team_stats_timeline_title()}>
          {bars.map(bar => {
            const until = bar.solvedAt ?? end;
            const label =
              bar.solvedAt === null
                ? m.cn_team_stats_bar_open({
                    name: bar.name,
                    duration: formatDuration(end - bar.unlockedAt),
                  })
                : m.cn_team_stats_bar_solved({
                    name: bar.name,
                    duration: formatDuration(bar.solvedAt - bar.unlockedAt),
                  });
            return (
              <li
                key={bar.puzzleId}
                className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-center gap-x-3 text-xs">
                <Link
                  to="/$workspaceSlug/puzzles/$puzzleId"
                  params={{workspaceSlug, puzzleId: bar.puzzleId}}
                  dir="auto"
                  className="truncate hover:underline rtl:text-right">
                  {bar.name}
                </Link>
                <div className="bg-default/40 relative h-2.5 rounded-full" title={label}>
                  <span
                    aria-label={label}
                    className={cn(
                      "absolute inset-y-0 min-w-1 rounded-full",
                      bar.solvedAt === null
                        ? "bg-accent/50"
                        : bar.isMeta
                          ? "bg-warning"
                          : "bg-success"
                    )}
                    style={{
                      left: at(bar.unlockedAt),
                      width: `calc(${at(until)} - ${at(bar.unlockedAt)})`,
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </Card.Content>
    </Card>
  );
}

function SolveList({
  title,
  solves,
  workspaceSlug,
}: {
  title: string;
  solves: TimedSolve[];
  workspaceSlug: string;
}) {
  return (
    <Card>
      <Card.Header>
        <Card.Title>{title}</Card.Title>
      </Card.Header>
      <Card.Content>
        <ol className="flex flex-col gap-1.5 text-sm">
          {solves.map(solve => (
            <li key={solve.puzzleId} className="flex items-center gap-2">
              {solve.isMeta && (
                <StarIcon
                  className="text-warning size-3.5 shrink-0"
                  aria-label={m.cn_team_stats_meta()}
                />
              )}
              <Link
                to="/$workspaceSlug/puzzles/$puzzleId"
                params={{workspaceSlug, puzzleId: solve.puzzleId}}
                className="min-w-0 flex-1 truncate hover:underline">
                {solve.name}
              </Link>
              <span
                className="text-muted shrink-0 tabular-nums"
                title={m.cn_team_stats_solve_times({
                  unlocked: hoverTime.format(solve.unlockedAt),
                  solved: hoverTime.format(solve.solvedAt),
                })}>
                {formatDuration(solve.took)}
              </span>
            </li>
          ))}
        </ol>
      </Card.Content>
    </Card>
  );
}

/** Puzzles unlocked and solved over the hunt: the gap between the lines is the open work. */
/** How long the pace lines take to draw themselves in, left to right, when the page opens. */
const DRAW_IN_MS = 1200;

function PaceChart({pace}: {pace: PacePoint[]}) {
  // Drawn in once; later updates (a live hunt) just change, rather than redrawing from the left.
  // Recharts skips the animation for reduced motion.
  const [drawIn, setDrawIn] = useState(true);
  if (pace.length < 2) return null;
  const start = pace[0]!.time;
  const span = pace.at(-1)!.time - start;
  const spansDays = span > 20 * 3_600_000;
  const ticks = Array.from({length: 5}, (_, i) => start + (span * i) / 4);
  return (
    <div className="flex flex-col gap-1">
      <div className="text-muted flex flex-wrap items-center gap-4 text-xs">
        <span>{m.cn_team_stats_pace_caption()}</span>
        <span className="flex items-center gap-1.5">
          <span className="bg-accent inline-block h-0.5 w-3" aria-hidden="true" />
          {m.cn_team_stats_unlocked()}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="bg-success inline-block h-0.5 w-3" aria-hidden="true" />
          {m.cn_team_stats_solved()}
        </span>
      </div>
      <AreaChart data={pace} height={180} margin={{top: 8, right: 8, bottom: 0, left: -16}}>
        <defs>
          <linearGradient id="pace-solved-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--color-success)" stopOpacity={0.25} />
            <stop offset="100%" stopColor="var(--color-success)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <AreaChart.Grid vertical={false} />
        <AreaChart.XAxis
          dataKey="time"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          ticks={ticks}
          tickFormatter={(time: number) => (spansDays ? dayTick : hourTick).format(time)}
          tickMargin={8}
          minTickGap={24}
        />
        <AreaChart.YAxis allowDecimals={false} width={40} />
        <AreaChart.Area
          dataKey="unlocked"
          name={m.cn_team_stats_unlocked()}
          type="stepAfter"
          dot={false}
          fill="transparent"
          stroke="var(--accent)"
          strokeWidth={2}
          isAnimationActive={drawIn}
          animationDuration={DRAW_IN_MS}
        />
        <AreaChart.Area
          dataKey="solved"
          name={m.cn_team_stats_solved()}
          type="stepAfter"
          dot={false}
          fill="url(#pace-solved-fill)"
          stroke="var(--color-success)"
          strokeWidth={2}
          isAnimationActive={drawIn}
          animationDuration={DRAW_IN_MS}
          onAnimationEnd={() => setDrawIn(false)}
        />
        <AreaChart.Tooltip content={<PaceTooltip pace={pace} />} />
      </AreaChart>
    </div>
  );
}

function PaceTooltip({
  pace,
  active,
  label,
}: {
  pace: PacePoint[];
  // Filled in by Recharts.
  active?: boolean;
  label?: unknown;
}) {
  const point = pace.findLast(p => p.time === Number(label));
  if (!active || !point) return null;
  return (
    <ChartTooltip>
      <ChartTooltip.Header>{hoverTime.format(point.time)}</ChartTooltip.Header>
      <ChartTooltip.Item>
        <ChartTooltip.Indicator color="var(--accent)" />
        <ChartTooltip.Label>{m.cn_team_stats_unlocked()}</ChartTooltip.Label>
        <ChartTooltip.Value>{point.unlocked}</ChartTooltip.Value>
      </ChartTooltip.Item>
      <ChartTooltip.Item>
        <ChartTooltip.Indicator color="var(--color-success)" />
        <ChartTooltip.Label>{m.cn_team_stats_solved()}</ChartTooltip.Label>
        <ChartTooltip.Value>{point.solved}</ChartTooltip.Value>
      </ChartTooltip.Item>
      <ChartTooltip.Item>
        <ChartTooltip.Label>{m.cn_team_stats_open()}</ChartTooltip.Label>
        <ChartTooltip.Value>{point.unlocked - point.solved}</ChartTooltip.Value>
      </ChartTooltip.Item>
    </ChartTooltip>
  );
}
