import {Subject} from "rxjs";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {type CallFailure, callFailure$} from "./connection";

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
