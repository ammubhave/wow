// Smooths over cross-browser WebRTC differences (partytracks recommends it).
// oxlint-disable-next-line import/no-unassigned-import -- a polyfill, loaded with this lazy chunk.
import "webrtc-adapter";
import {
  createAudioSink,
  getCamera,
  getMic,
  getScreenshare,
  PartyTracks,
  type TrackMetadata,
} from "partytracks/client";
import {
  BehaviorSubject,
  combineLatest,
  distinctUntilChanged,
  map,
  Observable,
  of,
  ReplaySubject,
  type Subscription,
} from "rxjs";

import {apiUrl, liveApiAuthHeaders} from "@/lib/api-endpoint";
import type {VoiceTrack} from "@/server/voice";

import {type CallFailure, callFailure$, sendWhile$} from "./connection";

// Cost and quality: the SFU bills only for data sent out (past a free terabyte a month), so video
// is kept modest. Webcams are small tiles; screen shares need sharp text but few frames.
const CAMERA_ENCODINGS: RTCRtpEncodingParameters[] = [{maxBitrate: 400_000, maxFramerate: 20}];
const SCREEN_ENCODINGS: RTCRtpEncodingParameters[] = [{maxBitrate: 1_500_000, maxFramerate: 10}];

export type TrackKind = "mic" | "camera" | "screenVideo" | "screenAudio";

const toVoiceTrack = (metadata: TrackMetadata): VoiceTrack | undefined =>
  metadata.sessionId && metadata.trackName
    ? {sessionId: metadata.sessionId, trackName: metadata.trackName}
    : undefined;

/**
 * One person's connection to the SFU while in a call: their mic, camera and screen (all pushed up
 * front; muting or turning the camera off swaps in an empty track and pauses sending it, so
 * others' subscriptions stay valid; an unmuted mic also pauses between words, see
 * voice-activity.ts), plus pulling teammates' tracks.
 */
export class VoiceEngine {
  readonly partyTracks: PartyTracks;
  // Joining only listens: the mic isn't even opened (no permission prompt) until you unmute.
  readonly mic = getMic({broadcasting: false, activateSource: false});
  readonly camera = getCamera({
    broadcasting: false,
    constraints: {width: {ideal: 640}, height: {ideal: 360}, frameRate: {ideal: 20}},
  });
  readonly screenshare = getScreenshare({
    activateSource: false,
    video: {constraints: {frameRate: {max: 10}}},
  });
  /**
   * Emits (once) if the call can't connect, or lost its connection for good. partytracks itself
   * keeps retrying forever, unseen; whoever owns the engine should say so and close it.
   */
  readonly failed$ = new ReplaySubject<CallFailure>(1);
  readonly #audioSink: ReturnType<typeof createAudioSink>;
  // Whether you're speaking (or it can't tell), so the unmuted mic sends: see voice-activity.ts.
  readonly #voiceActive = new BehaviorSubject(true);
  readonly #subscriptions: Subscription[] = [];

  /** `iceServers`: see iceServersFor (undefined: partytracks fetches them). */
  constructor(workspaceSlug: string, audioElement: HTMLAudioElement, iceServers?: RTCIceServer[]) {
    // The extension's access token, kept current (see api-endpoint.ts); none on the website.
    this.partyTracks = new PartyTracks({
      prefix: apiUrl(`/api/voice/${workspaceSlug}`),
      headers: liveApiAuthHeaders(),
      iceServers,
    });
    this.#audioSink = createAudioSink({audioElement});
    this.#subscriptions.push(
      callFailure$(this.partyTracks.session$).subscribe(failure => this.failed$.next(failure))
    );
  }

  /** Publishes all of this person's tracks; `onTrack` receives each one's id for presence. */
  publish(onTrack: (kind: TrackKind, track: VoiceTrack | undefined) => void) {
    // Each sends nothing while off (once the SFU has seen it): see sendWhile$.
    const push = (
      track: {broadcastTrack$: Observable<MediaStreamTrack>; isBroadcasting$: Observable<boolean>},
      encodings?: RTCRtpEncodingParameters[]
    ) =>
      this.partyTracks.push(track.broadcastTrack$, {
        sendEncodings$: sendWhile$(this.partyTracks.session$, track.isBroadcasting$, encodings),
      });
    // The mic sends while unmuted and you're speaking.
    const mic = {
      broadcastTrack$: this.mic.broadcastTrack$,
      isBroadcasting$: combineLatest([
        this.mic.isBroadcasting$,
        this.#voiceActive.pipe(distinctUntilChanged()),
      ]).pipe(map(([unmuted, speaking]) => unmuted && speaking)),
    };
    const pushes: [TrackKind, Observable<TrackMetadata>][] = [
      ["mic", push(mic)],
      ["camera", push(this.camera, CAMERA_ENCODINGS)],
      ["screenVideo", push(this.screenshare.video, SCREEN_ENCODINGS)],
      ["screenAudio", push(this.screenshare.audio)],
    ];
    for (const [kind, metadata$] of pushes) {
      this.#subscriptions.push(
        metadata$.pipe(map(toVoiceTrack)).subscribe(track => onTrack(kind, track))
      );
    }
  }

  /** Opens or closes the unmuted mic's sending, as you start and stop speaking (see watchVoice). */
  setVoiceActive(active: boolean) {
    this.#voiceActive.next(active);
  }

  /** A teammate's track (re-pulled automatically if the connection is repaired). */
  pull(track: VoiceTrack) {
    return this.partyTracks.pull(of({location: "remote", ...track}));
  }

  /** Plays a pulled audio track; unsubscribe the result to stop. */
  play(track$: Observable<MediaStreamTrack>) {
    return this.#audioSink.attach(track$);
  }

  /** Hangs up: stops publishing and releases the mic, camera and screen. */
  close() {
    for (const subscription of this.#subscriptions) subscription.unsubscribe();
    this.mic.disableSource();
    this.camera.disableSource();
    this.screenshare.disableSource();
    this.#audioSink.cleanup();
  }
}
