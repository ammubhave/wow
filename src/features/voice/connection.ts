import {
  defer,
  distinctUntilChanged,
  fromEvent,
  map,
  NEVER,
  type Observable,
  of,
  startWith,
  switchMap,
  take,
  tap,
  timer,
} from "rxjs";

/** Why a call ended on its own: it never connected, or lost its connection for good. */
export type CallFailure = "connect" | "lost";

/** What partytracks' `session$` emits (sessionId is whatever the session request answered). */
type Session = {
  peerConnection: Pick<RTCPeerConnection, "connectionState"> & EventTarget;
  sessionId: unknown;
};

/** How long joining may take to connect: normally a second or two. */
export const CONNECT_TIMEOUT_MS = 20_000;
/** How long a connected call may stay disconnected (partytracks reconnecting) before it's over. */
export const RECONNECT_TIMEOUT_MS = 45_000;

/**
 * Emits once when a call has failed, from partytracks' `session$`. partytracks retries without
 * end and without telling anyone: a session request our proxy refused (rate limited, not
 * configured, signed out) either gives it no session id, which it carries on with regardless, or
 * fails and is retried forever. Either way the call would sit there silent.
 *
 * - No session id: failed straight away (nothing will ever connect).
 * - Not connected within CONNECT_TIMEOUT_MS of joining, or RECONNECT_TIMEOUT_MS of losing the
 *   connection: failed. So retries are bounded too: closing the engine stops them.
 */
export function callFailure$(
  session$: Observable<Session>,
  connectTimeout = CONNECT_TIMEOUT_MS,
  reconnectTimeout = RECONNECT_TIMEOUT_MS
): Observable<CallFailure> {
  return defer(() => {
    let connected = false;
    return session$.pipe(
      switchMap(({peerConnection, sessionId}) =>
        typeof sessionId === "string" && sessionId !== ""
          ? fromEvent(peerConnection, "connectionstatechange").pipe(
              map(() => peerConnection.connectionState),
              startWith(peerConnection.connectionState)
            )
          : of("noSession" as const)
      ),
      map(state => (state === "noSession" ? state : state === "connected" ? "up" : "down")),
      // Down until the first session arrives (its request can be what's failing).
      startWith("down" as const),
      // Timed from when the connection went down, however many states (and sessions, as
      // partytracks starts over) it goes through before coming back.
      distinctUntilChanged(),
      switchMap(state => {
        if (state === "noSession") return of<CallFailure>(connected ? "lost" : "connect");
        if (state === "up") {
          connected = true;
          return NEVER;
        }
        const wasConnected = connected;
        return timer(wasConnected ? reconnectTimeout : connectTimeout).pipe(
          map((): CallFailure => (wasConnected ? "lost" : "connect"))
        );
      }),
      take(1),
      tap({error: error => console.error("Watching the call connection failed", error)})
    );
  });
}
