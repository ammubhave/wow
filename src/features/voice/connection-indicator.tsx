import {Button, Popover} from "@heroui/react";
import {SignalHighIcon, SignalIcon, SignalLowIcon, SignalMediumIcon} from "lucide-react";
import {useEffect, useState} from "react";
import {type Observable, ReplaySubject, share} from "rxjs";
import {cn} from "tailwind-variants";

import {IconTooltip} from "@/components/icon-button";
import {m} from "@/paraglide/messages";

import {type CallStats, callStats$, type Signal, signalOf} from "./call-stats";
import type {VoiceEngine} from "./engine";

/** One poll per call however many indicators show it (the call bar and the pop-out window). */
const polls = new WeakMap<VoiceEngine, Observable<CallStats>>();
function statsOf(engine: VoiceEngine) {
  let stats$ = polls.get(engine);
  if (!stats$) {
    stats$ = callStats$(engine.partyTracks.session$).pipe(
      share({connector: () => new ReplaySubject(1), resetOnRefCountZero: true})
    );
    polls.set(engine, stats$);
  }
  return stats$;
}

/** The call's connection stats, read while this is shown (and only then). */
function useCallStats(engine: VoiceEngine) {
  const [stats, setStats] = useState<CallStats>();
  useEffect(() => {
    const subscription = statsOf(engine).subscribe(setStats);
    return () => subscription.unsubscribe();
  }, [engine]);
  return stats;
}

const ICONS: Record<Signal, typeof SignalIcon> = {
  good: SignalHighIcon,
  fair: SignalMediumIcon,
  poor: SignalLowIcon,
  unknown: SignalIcon,
};
const COLORS: Record<Signal, string> = {
  good: "text-success",
  fair: "text-warning",
  poor: "text-danger",
  unknown: "text-muted",
};
const NAMES: Record<Signal, () => string> = {
  good: m.core_voice_connection_good,
  fair: m.core_voice_connection_fair,
  poor: m.core_voice_connection_poor,
  unknown: m.core_voice_connection_unknown,
};

/** Signal bars for the call's connection; pressing them shows ping, loss and bitrates. */
export function ConnectionIndicator({engine}: {engine: VoiceEngine}) {
  const stats = useCallStats(engine);
  const signal = signalOf(stats);
  const Icon = ICONS[signal];
  const label = m.core_voice_connection({quality: NAMES[signal]()});
  const rows: [string, string][] = stats
    ? [
        [
          m.core_voice_stat_ping(),
          stats.pingMs === undefined ? "–" : m.core_voice_stat_ms({value: stats.pingMs}),
        ],
        [m.core_voice_stat_loss(), m.core_voice_stat_percent({value: stats.lossPercent})],
        [m.core_voice_stat_jitter(), m.core_voice_stat_ms({value: stats.jitterMs})],
        [m.core_voice_stat_sending(), m.core_voice_stat_kbps({value: stats.sendKbps})],
        [m.core_voice_stat_receiving(), m.core_voice_stat_kbps({value: stats.receiveKbps})],
      ]
    : [];
  return (
    <Popover>
      <IconTooltip label={label}>
        <Button isIconOnly size="sm" variant="ghost" aria-label={label}>
          <Icon className={cn(COLORS[signal])} />
        </Button>
      </IconTooltip>
      <Popover.Content placement="top" className="w-56">
        <Popover.Dialog aria-label={label} className="flex flex-col gap-2 p-3">
          <p className="text-sm font-medium">{label}</p>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs">
            {rows.map(([name, value]) => (
              <div key={name} className="contents">
                <dt className="text-muted">{name}</dt>
                <dd className="text-end tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
