import {KPIGroup} from "@heroui-pro/react";
import {KPI} from "@heroui-pro/react/kpi";
import {Avatar, Button, buttonVariants, Card, Chip} from "@heroui/react";
import {useQuery} from "@tanstack/react-query";
import {createFileRoute, Link} from "@tanstack/react-router";
import {DownloadIcon, HeartIcon, XIcon} from "lucide-react";
import {useEffect, useRef, useState} from "react";
import {toast} from "sonner";
import {cn} from "tailwind-variants";
import {useNow} from "use-intl";

import {CountUp} from "@/components/count-up";
import {IconButton} from "@/components/icon-button";
import {Page, READING_WIDTH} from "@/components/page";
import {RecapSkeleton} from "@/components/page-skeletons";
import {TeamStatsSection} from "@/components/team-stats";
import {userAvatarSrc, userInitials} from "@/components/user-hover-card";
import {HelpLink} from "@/docs/components/help-link";
import {computeRecap, HOUR, isSolve, type Standing, type User} from "@/features/awards/compute";
import {computeTeamStats} from "@/features/awards/team-stats";
import {formatPuzzleTime, myTimesQueryOptions, useMyPuzzleTimes} from "@/hooks/use-puzzle-time";
import {useWorkspace} from "@/hooks/use-workspace";
import {track} from "@/lib/analytics";
import {authClient} from "@/lib/auth-client";
import {intlLocale} from "@/lib/direction";
import {orpc} from "@/lib/orpc";
import {SUPPORT_URL, trackSupportClick} from "@/lib/support";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_workspace/$workspaceSlug/_home/recap")({
  // Fetched before the page shows (and on link hover), so it opens whole; prefetching (unlike
  // ensuring) leaves a failure to the page, as before.
  loader: ({context: {queryClient}, params: {workspaceSlug}}) =>
    Promise.all([
      queryClient.prefetchQuery(orpc.workspaces.recap.queryOptions({input: {workspaceSlug}})),
      queryClient.prefetchQuery(myTimesQueryOptions(workspaceSlug)),
    ]),
  pendingComponent: RecapSkeleton,
  component: RouteComponent,
  head: () => ({meta: [{title: m.ws_recap_head_title()}]}),
});

/**
 * "Chip in for WOW" after the hunt (any amount, no suggestion). Dismissable (remembered in this
 * browser, per workspace).
 */
function SupportCard({
  workspaceSlug,
  teamName,
  solves,
  solvers,
  onShare,
}: {
  workspaceSlug: string;
  teamName: string;
  solves: number;
  solvers: number;
  onShare: () => void;
}) {
  const key = `wow:support-dismissed:${workspaceSlug}`;
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!dismissed) track("support_prompt_shown", {place: "recap", solves, solvers});
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once per visit, not on every update.
  }, [dismissed]);
  if (dismissed) return null;
  const dismiss = () => {
    setDismissed(true);
    track("support_prompt_dismissed", {place: "recap"});
    try {
      localStorage.setItem(key, "1");
    } catch {
      // Not remembered (private window): it comes back next visit, which is fine.
    }
  };
  return (
    <Card className="border-accent/30 bg-accent/5 border">
      <Card.Header className="flex-row items-start gap-3">
        <HeartIcon className="text-accent mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Card.Title>{m.ws_recap_support_title()}</Card.Title>
          <Card.Description>
            {m.ws_recap_support_description({team: teamName, count: solves})}
          </Card.Description>
        </div>
        <IconButton
          size="sm"
          variant="ghost"
          label={m.ws_recap_support_dismiss()}
          onPress={dismiss}>
          <XIcon />
        </IconButton>
      </Card.Header>
      <Card.Footer className="flex-wrap gap-2 ps-8">
        <a
          href={SUPPORT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants({size: "sm"})}
          onClick={() => trackSupportClick("recap", {solves, solvers})}>
          <HeartIcon />
          {m.ws_recap_support_chip_in()}
        </a>
        <Button size="sm" variant="secondary" onPress={onShare}>
          <DownloadIcon />
          {m.ws_recap_support_save_image()}
        </Button>
      </Card.Footer>
    </Card>
  );
}

/** The card's "how long" figure: the number big, its unit in the label ("3" "hours of hunting"). */
function spanStat(span: number | null | undefined): [string, string] {
  if (!span) return ["—", m.ws_recap_span_none_label()];
  const hours = Math.round(span / HOUR);
  if (hours < 1) {
    const minutes = Math.max(1, Math.round(span / 60_000));
    return [String(minutes), m.ws_recap_span_minutes_label({count: minutes})];
  }
  return [String(hours), m.ws_recap_span_hours_label({count: hours})];
}

const busiestFormat = new Intl.DateTimeFormat(intlLocale(), {weekday: "long", hour: "numeric"});

/** How often the live leaderboard refreshes. */
const LIVE_REFRESH_MS = 60_000;
const MEDALS = ["🥇", "🥈", "🥉"];
/** Places shown per award; you're shown too, wherever you are. */
const TOP = 3;

function StandingRow({
  place,
  user,
  stat,
  isMe,
}: {
  place: number;
  user: User;
  stat: string;
  isMe: boolean;
}) {
  return (
    <li className={cn("flex min-w-0 items-center gap-2 px-2 py-1 text-sm", isMe && "bg-accent/10")}>
      <span className="w-6 shrink-0 text-center tabular-nums">
        {MEDALS[place - 1] ?? (
          <span className="text-muted text-xs">{m.ws_recap_place({place})}</span>
        )}
      </span>
      <Avatar size="sm" className="size-5 shrink-0">
        <Avatar.Image src={userAvatarSrc(user)} alt="" />
        <Avatar.Fallback>{userInitials(user.name)}</Avatar.Fallback>
      </Avatar>
      <span className={cn("min-w-0 truncate", isMe && "font-semibold")}>
        {isMe ? m.ws_recap_you() : user.name}
      </span>
      <span className="text-muted ms-auto shrink-0 text-xs tabular-nums">{stat}</span>
    </li>
  );
}

/**
 * Every award as a race: the top three (and you, wherever you are). During the hunt it's the
 * live leaderboard; afterwards, the final standings behind each award.
 */
function Standings({
  standings,
  me,
  isLive,
  isOver,
}: {
  standings: Standing[];
  me: string | undefined;
  isLive: boolean;
  /** The hunt has ended (before it starts, the standings are only "so far"). */
  isOver: boolean;
}) {
  return (
    <section aria-label={m.ws_recap_standings_aria()} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">
          {isLive
            ? m.ws_recap_standings_live()
            : isOver
              ? m.ws_recap_standings_final()
              : m.ws_recap_standings_so_far()}
        </h2>
        <span className="flex items-center gap-3">
          {isLive && (
            <span className="text-muted text-xs">{m.ws_recap_updates_every_minute()}</span>
          )}
          <HelpLink slug="guides/leaderboard">{m.ws_recap_how_awards_work()}</HelpLink>
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {standings.map(standing => {
          const mine = standing.ranked.findIndex(entry => entry.user.id === me);
          return (
            <Card key={standing.title}>
              <Card.Header className="flex-row items-center gap-2">
                <span className="text-2xl leading-none" aria-hidden="true">
                  {standing.emoji}
                </span>
                <Card.Title>{standing.title}</Card.Title>
              </Card.Header>
              <Card.Content>
                {standing.ranked.length === 0 ? (
                  <p className="text-muted text-sm">{m.ws_recap_no_one_yet()}</p>
                ) : (
                  <ol className="flex flex-col gap-0.5">
                    {standing.ranked.slice(0, TOP).map((entry, i) => (
                      <StandingRow
                        key={entry.user.id}
                        place={i + 1}
                        user={entry.user}
                        stat={standing.short(entry.value)}
                        isMe={entry.user.id === me}
                      />
                    ))}
                    {mine >= TOP && (
                      <StandingRow
                        place={mine + 1}
                        user={standing.ranked[mine]!.user}
                        stat={standing.short(standing.ranked[mine]!.value)}
                        isMe
                      />
                    )}
                  </ol>
                )}
              </Card.Content>
            </Card>
          );
        })}
      </div>
    </section>
  );
}

function RouteComponent() {
  const {workspaceSlug} = Route.useParams();
  const workspace = useWorkspace();
  const me = authClient.useSession().data?.user.id;
  const cardRef = useRef<HTMLDivElement>(null);
  // "Now" for the page: moves on each minute, so it turns live when the hunt starts and stops
  // when it ends while open, and the team stats (rates, the chart's end) keep up.
  const now = useNow({updateInterval: LIVE_REFRESH_MS}).getTime();
  const huntStartsAt = workspace.huntStartsAt ? new Date(workspace.huntStartsAt).getTime() : null;
  const huntEndsAt = workspace.huntEndsAt ? new Date(workspace.huntEndsAt).getTime() : null;
  // During the hunt (not before it starts, nor after it ends) this is a live leaderboard.
  const isOver = huntEndsAt !== null && now >= huntEndsAt;
  const isLive = !isOver && !(huntStartsAt !== null && now < huntStartsAt);
  // Always "Stats", like its tab: the team's pace, the awards race and (after the hunt) the recap.
  const pageTitle = m.ws_recap_title();
  const {data} = useQuery({
    ...orpc.workspaces.recap.queryOptions({input: {workspaceSlug}}),
    refetchInterval: isLive ? LIVE_REFRESH_MS : false,
  });
  const myTimes = useMyPuzzleTimes(workspaceSlug);
  const puzzles = workspace.rounds.flatMap(round => round.puzzles);
  const solvedNow = new Set(puzzles.filter(p => isSolve(p.status)).map(p => p.id));
  const metaIds = new Set(puzzles.filter(p => p.isMetaPuzzle).map(p => p.id));

  if (!data) return <RecapSkeleton />;
  const recap = computeRecap(data, solvedNow, metaIds, huntStartsAt);
  const teamStats = computeTeamStats({
    events: data.events,
    puzzles: workspace.rounds.flatMap(round =>
      round.puzzles.map(puzzle => ({...puzzle, roundId: round.id}))
    ),
    rounds: workspace.rounds,
    huntStartsAt,
    huntEndsAt,
    now,
  });
  const you = recap.you(me);
  const puzzleNames = new Map(puzzles.map(p => [p.id, p.name]));
  // Most time first (as the server sorts them), skipping deleted puzzles.
  const myTopPuzzles = (myTimes ?? []).filter(t => puzzleNames.has(t.puzzleId)).slice(0, 5);
  const teamName = workspace.teamName || workspace.name;

  const download = async () => {
    if (!cardRef.current) return;
    try {
      const {toPng} = await import("html-to-image");
      const url = await toPng(cardRef.current, {pixelRatio: 2, cacheBust: true});
      const link = document.createElement("a");
      link.download = m.ws_recap_image_filename({team: teamName});
      link.href = url;
      link.click();
      track("recap_image_saved");
    } catch {
      toast.error(m.ws_recap_image_failed_toast());
    }
  };

  const card = (
    <>
      {/* The shareable card. */}
      <div
        ref={cardRef}
        className="relative overflow-hidden p-6 text-white md:p-8"
        style={{
          background:
            // Darkened from the accent, so the white text reads on light accents like Gold too.
            "radial-gradient(120% 120% at 0% 0%, color-mix(in oklab, var(--accent) 80%, black 20%) 0%, color-mix(in oklab, var(--accent) 65%, black 35%) 40%, color-mix(in oklab, var(--accent) 40%, black 60%) 100%)",
        }}>
        <p className="text-sm font-medium tracking-wide text-white/75">{workspace.eventName}</p>
        <h2 className="mt-1 text-3xl font-bold md:text-4xl">
          {workspace.theme.emoji && <span className="me-2">{workspace.theme.emoji}</span>}
          {teamName}
        </h2>
        <dl className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-4">
          {[
            [String(recap.solves), m.ws_recap_stat_puzzles_solved({count: recap.solves})],
            [String(recap.metas), m.ws_recap_stat_metas({count: recap.metas})],
            [String(recap.solvers), m.ws_recap_stat_solvers({count: recap.solvers})],
            spanStat(recap.span),
          ].map(([value, label]) => (
            <div key={label} className="flex flex-col">
              <dt className="order-2 text-xs text-white/75">{label}</dt>
              <dd className="order-1 text-3xl font-bold tabular-nums">
                {value && /^\d+$/.test(value) ? <CountUp value={Number(value)} /> : value}
              </dd>
            </div>
          ))}
        </dl>
        {recap.awards.length > 0 && (
          <ul className="mt-6 flex flex-col gap-2">
            {recap.awards.slice(0, 3).map(award => (
              <li key={award.title} className="flex items-center gap-2 text-sm">
                <span className="text-lg">{award.emoji}</span>
                <span className="font-semibold">{award.title}:</span>
                <span className="truncate text-white/85">{award.user.name}</span>
              </li>
            ))}
          </ul>
        )}
        {recap.busiest && (
          <p className="mt-4 text-xs text-white/70">
            {m.ws_recap_busiest_hour({
              time: busiestFormat.format(recap.busiest.at),
              count: recap.busiest.count,
            })}
          </p>
        )}
        <p className="absolute end-6 bottom-4 text-xs font-semibold text-white/60">
          www.wafflehaus.io
        </p>
      </div>
    </>
  );
  const yourHunt = (
    <>
      {you && (you.helped > 0 || you.boardUpdates > 0 || you.activeSeconds > 0) && (
        <Card>
          <Card.Header className="gap-3">
            <Card.Title>{m.ws_recap_your_hunt()}</Card.Title>
            <KPIGroup>
              <KPI>
                <KPI.Header>
                  <KPI.Title>{m.ws_recap_kpi_helped()}</KPI.Title>
                </KPI.Header>
                <KPI.Content>
                  <KPI.Value value={you.helped} />
                </KPI.Content>
              </KPI>
              <KPIGroup.Separator />
              <KPI>
                <KPI.Header>
                  <KPI.Title>{m.ws_recap_kpi_time()}</KPI.Title>
                </KPI.Header>
                <KPI.Content>
                  {/* Minutes under an hour; hours (to a tenth) above. */}
                  {you.activeSeconds < 3600 ? (
                    <KPI.Value
                      value={Math.round(you.activeSeconds / 60)}
                      style="unit"
                      unit="minute"
                    />
                  ) : (
                    <KPI.Value
                      value={you.activeSeconds / 3600}
                      style="unit"
                      unit="hour"
                      maximumFractionDigits={1}
                    />
                  )}
                </KPI.Content>
              </KPI>
              <KPIGroup.Separator />
              <KPI>
                <KPI.Header>
                  <KPI.Title>{m.ws_recap_kpi_board_updates()}</KPI.Title>
                </KPI.Header>
                <KPI.Content>
                  <KPI.Value value={you.boardUpdates} />
                </KPI.Content>
              </KPI>
            </KPIGroup>
            {you.awards.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {you.awards.map(award => (
                  <Chip key={award.title} size="sm" variant="soft" color="accent">
                    <span aria-hidden="true">{award.emoji}</span>
                    <Chip.Label>{award.title}</Chip.Label>
                  </Chip>
                ))}
              </div>
            )}
          </Card.Header>
          {myTopPuzzles.length > 0 && (
            <Card.Content>
              <p className="text-muted mb-2 text-xs">{m.ws_recap_top_puzzles()}</p>
              <ol className="flex flex-col gap-1.5 text-sm">
                {myTopPuzzles.map(t => (
                  <li key={t.puzzleId} className="flex items-center gap-3">
                    <Link
                      to="/$workspaceSlug/puzzles/$puzzleId"
                      params={{workspaceSlug, puzzleId: t.puzzleId}}
                      className="min-w-0 flex-1 truncate hover:underline">
                      {puzzleNames.get(t.puzzleId)}
                    </Link>
                    <span className="text-muted tabular-nums">{formatPuzzleTime(t.seconds)}</span>
                  </li>
                ))}
              </ol>
            </Card.Content>
          )}
        </Card>
      )}
    </>
  );
  const teamStatsSection = (
    <TeamStatsSection stats={teamStats} workspaceSlug={workspaceSlug} isLive={isLive} />
  );
  const standings = (
    <Standings standings={recap.standings} me={me} isLive={isLive} isOver={isOver} />
  );
  // After the hunt (or, with no end date set, once the team has really used WOW), ask the team to
  // chip in: the moment they're most glad they had it.
  const askForSupport = isOver || (!workspace.huntEndsAt && recap.solves >= 10);
  const support = (
    <SupportCard
      workspaceSlug={workspaceSlug}
      teamName={teamName}
      solves={recap.solves}
      solvers={recap.solvers}
      onShare={() => void download()}
    />
  );

  return (
    <Page
      title={pageTitle}
      headerClassName={READING_WIDTH}
      actions={
        <>
          {isLive && (
            <Chip color="success" variant="soft">
              <span className="bg-success size-1.5 animate-pulse rounded-full" aria-hidden="true" />
              <Chip.Label>{m.ws_recap_live()}</Chip.Label>
            </Chip>
          )}
          <Button variant="outline" onPress={() => void download()}>
            <DownloadIcon />
            {m.ws_recap_save_as_image()}
          </Button>
        </>
      }>
      <div className={cn(READING_WIDTH, "flex flex-col gap-6")}>
        {isLive ? (
          <>
            {teamStatsSection}
            {standings}
            {yourHunt}
            {card}
            {askForSupport && support}
          </>
        ) : (
          <>
            {card}
            {askForSupport && support}
            {teamStatsSection}
            {yourHunt}
            {standings}
          </>
        )}
      </div>
    </Page>
  );
}
