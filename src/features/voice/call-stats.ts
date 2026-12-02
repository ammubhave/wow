import {filter, from, interval, type Observable, scan, startWith, switchMap} from "rxjs";

/** The parts of an RTCStatsReport entry these read (all optional: browsers differ). */
type Stat = {
  type: string;
  id: string;
  timestamp?: number;
  state?: string;
  nominated?: boolean;
  selected?: boolean;
  selectedCandidatePairId?: string;
  currentRoundTripTime?: number;
  bytesSent?: number;
  bytesReceived?: number;
  packetsLost?: number;
  packetsReceived?: number;
  jitter?: number;
};

/** What getStats() resolves to (an RTCStatsReport), as far as these read it. */
type StatsReport = {values: () => Iterable<unknown>};

/** Running totals from one getStats(), to work out rates against the next. */
export type StatsTotals = {
  at: number;
  bytesSent: number;
  bytesReceived: number;
  packetsLost: number;
  packetsReceived: number;
};

/** How the call's connection is doing, for the signal bars. */
export type CallStats = {
  /** Round trip to the SFU, in milliseconds (undefined until the connection has measured one). */
  pingMs: number | undefined;
  /** Share of incoming packets lost since the last sample, 0 to 100. */
  lossPercent: number;
  /** The worst jitter among incoming streams, in milliseconds. */
  jitterMs: number;
  /** Kilobits a second sent and received since the last sample. */
  sendKbps: number;
  receiveKbps: number;
  totals: StatsTotals;
};

export type Signal = "good" | "fair" | "poor" | "unknown";

/** The candidate pair the connection is using (the transport says; Firefox marks it instead). */
function selectedPair(stats: Stat[]) {
  const byId = new Map(stats.map(stat => [stat.id, stat]));
  for (const stat of stats) {
    if (stat.type !== "transport" || !stat.selectedCandidatePairId) continue;
    const pair = byId.get(stat.selectedCandidatePairId);
    if (pair) return pair;
  }
  return stats.find(
    stat =>
      stat.type === "candidate-pair" &&
      (stat.selected === true || (stat.nominated === true && stat.state === "succeeded"))
  );
}

/**
 * Reads one getStats() report against the previous sample's totals: ping from the candidate pair
 * in use, loss and jitter from incoming streams, and bitrates both ways. Rates need two samples:
 * the first one reports zero.
 */
export function summarizeStats(
  report: Iterable<Stat>,
  now: number,
  previous: StatsTotals | undefined
): CallStats {
  const stats = [...report];
  const totals: StatsTotals = {
    at: now,
    bytesSent: 0,
    bytesReceived: 0,
    packetsLost: 0,
    packetsReceived: 0,
  };
  let jitter = 0;
  for (const stat of stats) {
    if (stat.type === "outbound-rtp") totals.bytesSent += stat.bytesSent ?? 0;
    if (stat.type === "inbound-rtp") {
      totals.bytesReceived += stat.bytesReceived ?? 0;
      totals.packetsLost += Math.max(0, stat.packetsLost ?? 0);
      totals.packetsReceived += stat.packetsReceived ?? 0;
      jitter = Math.max(jitter, stat.jitter ?? 0);
    }
  }
  const rtt = selectedPair(stats)?.currentRoundTripTime;
  const seconds = previous ? (now - previous.at) / 1000 : 0;
  // A stream that ended drops out of the totals: count from zero rather than going negative.
  const delta = (key: keyof Omit<StatsTotals, "at">) =>
    previous ? Math.max(0, totals[key] - previous[key]) : 0;
  const kbps = (bytes: number) => (seconds > 0 ? Math.round((bytes * 8) / 1000 / seconds) : 0);
  const lost = delta("packetsLost");
  const expected = lost + delta("packetsReceived");
  return {
    pingMs: rtt === undefined ? undefined : Math.round(rtt * 1000),
    lossPercent: expected > 0 ? Math.round((lost / expected) * 1000) / 10 : 0,
    jitterMs: Math.round(jitter * 1000),
    sendKbps: kbps(delta("bytesSent")),
    receiveKbps: kbps(delta("bytesReceived")),
    totals,
  };
}

/** Good, fair or poor, from the worst of ping, loss and jitter (roughly where calls get choppy). */
export function signalOf(stats: CallStats | undefined): Signal {
  if (!stats || stats.pingMs === undefined) return "unknown";
  const {pingMs, lossPercent, jitterMs} = stats;
  if (pingMs > 400 || lossPercent > 5 || jitterMs > 60) return "poor";
  if (pingMs > 200 || lossPercent > 2 || jitterMs > 30) return "fair";
  return "good";
}

/** How often the call's stats are read: getStats() is local, but not free. */
export const STATS_INTERVAL_MS = 2000;

/**
 * The call's stats every STATS_INTERVAL_MS, from whichever connection the call is on (a repaired
 * connection starts its totals afresh). Reads the browser's own counters: nothing is sent.
 */
export function callStats$(
  session$: Observable<{peerConnection: {getStats: () => Promise<StatsReport>}}>,
  intervalMs = STATS_INTERVAL_MS
): Observable<CallStats> {
  return session$.pipe(
    switchMap(({peerConnection}) =>
      interval(intervalMs).pipe(
        startWith(0),
        switchMap(() => from(peerConnection.getStats())),
        scan<StatsReport, CallStats | undefined>(
          (last, report) =>
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- stats entries are plain objects with these fields.
            summarizeStats(report.values() as Iterable<Stat>, Date.now(), last?.totals),
          undefined
        )
      )
    ),
    filter(stats => stats !== undefined)
  );
}
