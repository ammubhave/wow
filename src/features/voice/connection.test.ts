import {BehaviorSubject, Subject} from "rxjs";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {type CallFailure, callFailure$, PRIME_MS, sendWhile$} from "./connection";

/** A peer connection whose state the test sets. */
class FakePeerConnection extends EventTarget {
  connectionState: RTCPeerConnectionState = "new";
  set(state: RTCPeerConnectionState) {
    this.connectionState = state;
    this.dispatchEvent(new Event("connectionstatechange"));
  }
}

function watch() {
  const session$ = new Subject<{peerConnection: FakePeerConnection; sessionId: unknown}>();
  const failures: CallFailure[] = [];
  const subscription = callFailure$(session$, 20_000, 45_000).subscribe(f => failures.push(f));
  return {session$, failures, subscription};
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("callFailure$", () => {
  it("fails straight away when the session request gave no session id", () => {
    const {session$, failures} = watch();
    // What partytracks makes of a JSON error (a 429 from the proxy, say): no sessionId.
    session$.next({peerConnection: new FakePeerConnection(), sessionId: undefined});
    expect(failures).toEqual(["connect"]);
  });

  it("fails when the session request never succeeds", () => {
    const {failures} = watch();
    vi.advanceTimersByTime(19_999);
    expect(failures).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(failures).toEqual(["connect"]);
  });

  it("is fine once connected, however long the call", () => {
    const {session$, failures} = watch();
    const pc = new FakePeerConnection();
    session$.next({peerConnection: pc, sessionId: "s1"});
    pc.set("connecting");
    vi.advanceTimersByTime(5000);
    pc.set("connected");
    vi.advanceTimersByTime(1000 * 60 * 60 * 24);
    expect(failures).toEqual([]);
  });

  it("gives partytracks time to repair a dropped connection, but not forever", () => {
    const {session$, failures} = watch();
    const pc = new FakePeerConnection();
    session$.next({peerConnection: pc, sessionId: "s1"});
    pc.set("connected");
    pc.set("failed");
    vi.advanceTimersByTime(30_000);
    // Repaired with a new session: the clock stops.
    const repaired = new FakePeerConnection();
    session$.next({peerConnection: repaired, sessionId: "s2"});
    repaired.set("connecting");
    repaired.set("connected");
    vi.advanceTimersByTime(100_000);
    expect(failures).toEqual([]);
    // Down again, through new sessions that never connect: still one clock.
    repaired.set("disconnected");
    vi.advanceTimersByTime(20_000);
    const another = new FakePeerConnection();
    session$.next({peerConnection: another, sessionId: "s3"});
    another.set("connecting");
    vi.advanceTimersByTime(24_999);
    expect(failures).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(failures).toEqual(["lost"]);
  });

  it("fails once", () => {
    const {session$, failures} = watch();
    session$.next({peerConnection: new FakePeerConnection(), sessionId: undefined});
    session$.next({peerConnection: new FakePeerConnection(), sessionId: undefined});
    vi.advanceTimersByTime(100_000);
    expect(failures).toEqual(["connect"]);
  });
});

/** A pushed track's encodings, given its connection and whether it is broadcasting. */
function track(encodings?: RTCRtpEncodingParameters[]) {
  const session$ = new Subject<{peerConnection: FakePeerConnection; sessionId: unknown}>();
  const broadcasting$ = new BehaviorSubject(false);
  const sent: RTCRtpEncodingParameters[][] = [];
  const subscription = sendWhile$(session$, broadcasting$, encodings).subscribe(e => sent.push(e));
  const active = () => sent.at(-1)?.every(encoding => encoding.active);
  return {session$, broadcasting$, sent, active, subscription};
}

describe("sendWhile$", () => {
  it("sends an idle track until the SFU has had it for a while, then pauses it", () => {
    const {session$, active} = track();
    expect(active()).toBe(true);
    const pc = new FakePeerConnection();
    session$.next({peerConnection: pc, sessionId: "s1"});
    vi.advanceTimersByTime(60_000);
    // Not connected yet: nothing has reached the SFU, so keep sending.
    expect(active()).toBe(true);
    pc.set("connected");
    vi.advanceTimersByTime(PRIME_MS - 1);
    expect(active()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(active()).toBe(false);
  });

  it("sends while broadcasting, and pauses again when it stops", () => {
    const {session$, broadcasting$, active} = track();
    const pc = new FakePeerConnection();
    pc.connectionState = "connected";
    session$.next({peerConnection: pc, sessionId: "s1"});
    vi.advanceTimersByTime(PRIME_MS);
    expect(active()).toBe(false);
    broadcasting$.next(true);
    expect(active()).toBe(true);
    broadcasting$.next(false);
    expect(active()).toBe(false);
  });

  it("sends again for a while on a new connection (a new session's track is new to the SFU)", () => {
    const {session$, active} = track();
    const first = new FakePeerConnection();
    session$.next({peerConnection: first, sessionId: "s1"});
    first.set("connected");
    vi.advanceTimersByTime(PRIME_MS);
    expect(active()).toBe(false);
    // A blip on the same connection changes nothing: the SFU still has the track.
    first.set("disconnected");
    first.set("connected");
    expect(active()).toBe(false);

    const second = new FakePeerConnection();
    session$.next({peerConnection: second, sessionId: "s2"});
    expect(active()).toBe(true);
    second.set("connected");
    vi.advanceTimersByTime(PRIME_MS);
    expect(active()).toBe(false);
  });

  it("keeps the track's other encoding settings", () => {
    const {sent} = track([{maxBitrate: 400_000, maxFramerate: 20}]);
    expect(sent).toEqual([[{maxBitrate: 400_000, maxFramerate: 20, active: true}]]);
  });
});

describe("sendWhile$ with changing encodings", () => {
  it("sends each new setting, still paused while the track is off", () => {
    const session$ = new Subject<{peerConnection: FakePeerConnection; sessionId: unknown}>();
    const broadcasting$ = new BehaviorSubject(false);
    const encodings$ = new BehaviorSubject<RTCRtpEncodingParameters[]>([{maxBitrate: 1}]);
    const sent: RTCRtpEncodingParameters[][] = [];
    sendWhile$(session$, broadcasting$, encodings$).subscribe(e => sent.push(e));
    const pc = new FakePeerConnection();
    pc.connectionState = "connected";
    session$.next({peerConnection: pc, sessionId: "s1"});
    vi.advanceTimersByTime(PRIME_MS);
    expect(sent.at(-1)).toEqual([{maxBitrate: 1, active: false}]);
    encodings$.next([{maxBitrate: 2}]);
    expect(sent.at(-1)).toEqual([{maxBitrate: 2, active: false}]);
    broadcasting$.next(true);
    expect(sent.at(-1)).toEqual([{maxBitrate: 2, active: true}]);
    encodings$.next([{maxBitrate: 3}]);
    expect(sent.at(-1)).toEqual([{maxBitrate: 3, active: true}]);
    // Nothing new: nothing sent (each send is a setParameters call).
    const count = sent.length;
    broadcasting$.next(true);
    expect(sent).toHaveLength(count);
  });
});
