import {Subject} from "rxjs";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {type CallStats, callStats$, signalOf, summarizeStats} from "./call-stats";

const pair = {
  type: "candidate-pair",
  id: "pair",
  state: "succeeded",
  nominated: true,
  currentRoundTripTime: 0.0423,
};
const transport = {type: "transport", id: "t", selectedCandidatePairId: "pair"};

function report({sent = 0, received = 0, lost = 0, packets = 0, jitter = 0.004} = {}) {
  return [
    transport,
    pair,
    // An unused pair: never the one measured.
    {type: "candidate-pair", id: "other", currentRoundTripTime: 2},
    {type: "outbound-rtp", id: "o1", bytesSent: sent / 2},
    {type: "outbound-rtp", id: "o2", bytesSent: sent / 2},
    {
      type: "inbound-rtp",
      id: "i1",
      bytesReceived: received,
      packetsLost: lost,
      packetsReceived: packets,
      jitter,
    },
    {
      type: "inbound-rtp",
      id: "i2",
      bytesReceived: 0,
      packetsLost: 0,
      packetsReceived: 0,
      jitter: 0.001,
    },
  ];
}

describe("summarizeStats", () => {
  it("reads ping from the pair in use, and reports no rates on the first sample", () => {
    const stats = summarizeStats(report({sent: 1000, received: 1000}), 0, undefined);
    expect(stats.pingMs).toBe(42);
    expect(stats.jitterMs).toBe(4);
    expect(stats.sendKbps).toBe(0);
    expect(stats.receiveKbps).toBe(0);
    expect(stats.lossPercent).toBe(0);
  });

  it("works out bitrates and loss since the last sample", () => {
    const first = summarizeStats(
      report({sent: 0, received: 0, lost: 10, packets: 1000}),
      0,
      undefined
    );
    const second = summarizeStats(
      report({sent: 500_000, received: 250_000, lost: 20, packets: 1490}),
      2000,
      first.totals
    );
    // 500kB in 2s is 2000 kbit/s.
    expect(second.sendKbps).toBe(2000);
    expect(second.receiveKbps).toBe(1000);
    // 10 lost of 500 expected.
    expect(second.lossPercent).toBe(2);
  });

  it("finds the pair Firefox marks as selected, with no transport stats", () => {
    const stats = summarizeStats(
      [{type: "candidate-pair", id: "p", selected: true, currentRoundTripTime: 0.1}],
      0,
      undefined
    );
    expect(stats.pingMs).toBe(100);
  });

  it("has no ping before the connection has measured one", () => {
    expect(summarizeStats([], 0, undefined).pingMs).toBeUndefined();
  });

  it("doesn't go negative when a stream goes away", () => {
    const first = summarizeStats(report({received: 100_000, packets: 100}), 0, undefined);
    const second = summarizeStats(report({received: 0, packets: 0}), 2000, first.totals);
    expect(second.receiveKbps).toBe(0);
    expect(second.lossPercent).toBe(0);
  });
});

const stats = (pingMs: number | undefined, lossPercent = 0, jitterMs = 0): CallStats => ({
  pingMs,
  lossPercent,
  jitterMs,
  sendKbps: 0,
  receiveKbps: 0,
  totals: {at: 0, bytesSent: 0, bytesReceived: 0, packetsLost: 0, packetsReceived: 0},
});

describe("signalOf", () => {
  it("grades the connection by its worst measure", () => {
    expect(signalOf(undefined)).toBe("unknown");
    expect(signalOf(stats(undefined))).toBe("unknown");
    expect(signalOf(stats(40))).toBe("good");
    expect(signalOf(stats(250))).toBe("fair");
    expect(signalOf(stats(40, 3))).toBe("fair");
    expect(signalOf(stats(40, 0, 45))).toBe("fair");
    expect(signalOf(stats(40, 8))).toBe("poor");
    expect(signalOf(stats(500))).toBe("poor");
  });
});

describe("callStats$", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reads the connection's stats straight away, then every interval, and stops when unsubscribed", async () => {
    const getStats = vi.fn(async () => new Map(report().map(s => [s.id, s])));
    const session$ = new Subject<{peerConnection: {getStats: typeof getStats}}>();
    const seen: CallStats[] = [];
    const subscription = callStats$(session$, 2000).subscribe(s => seen.push(s));
    session$.next({peerConnection: {getStats}});
    await vi.advanceTimersByTimeAsync(0);
    expect(getStats).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(getStats).toHaveBeenCalledTimes(3);
    subscription.unsubscribe();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(getStats).toHaveBeenCalledTimes(3);
  });
});
