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
import {
  CAMERA_PRESETS,
  type CameraQuality,
  loadCameraQuality,
  loadScreenQuality,
  type Preset,
  SCREEN_PRESETS,
  type ScreenQuality,
  saveCameraQuality,
  saveScreenQuality,
} from "./video-quality";

/**
 * Keeps a captured video track at the chosen quality: what's captured (applyConstraints) and what
 * the encoder favours when short of bandwidth. Only the real camera or screen passes through here,
 * never the empty stand-in sent while it's off.
 */
const keepAt =
  <Q extends string>(quality$: Observable<Q>, presets: Record<Q, Preset>) =>
  (track: MediaStreamTrack) =>
    new Observable<MediaStreamTrack>(subscriber => {
      const subscription = quality$.subscribe(quality => {
        const preset = presets[quality];
        track.contentHint = preset.contentHint;
        track
          .applyConstraints(preset.constraints)
          .catch((error: unknown) => console.warn("Couldn't change the video quality", error));
      });
      subscriber.next(track);
      return subscription;
    });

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
    constraints: CAMERA_PRESETS.standard.constraints,
  });
  // Captured at up to the highest quality's frame rate; keepAt narrows it to the one chosen.
  readonly screenshare = getScreenshare({
    activateSource: false,
    video: {constraints: {frameRate: {max: 30}}},
  });
  /** How sharp and smooth your screen and camera are sent (see video-quality.ts). */
  readonly screenQuality$ = new BehaviorSubject<ScreenQuality>(loadScreenQuality());
  readonly cameraQuality$ = new BehaviorSubject<CameraQuality>(loadCameraQuality());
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
    this.camera.addTransform(keepAt(this.cameraQuality$, CAMERA_PRESETS));
    this.screenshare.video.addTransform(keepAt(this.screenQuality$, SCREEN_PRESETS));
    this.#subscriptions.push(
      callFailure$(this.partyTracks.session$).subscribe(failure => this.failed$.next(failure))
    );
  }

  /** Publishes all of this person's tracks; `onTrack` receives each one's id for presence. */
  publish(onTrack: (kind: TrackKind, track: VoiceTrack | undefined) => void) {
    // Each sends nothing while off (once the SFU has seen it): see sendWhile$.
    const push = (
      track: {broadcastTrack$: Observable<MediaStreamTrack>; isBroadcasting$: Observable<boolean>},
      encodings?: Observable<RTCRtpEncodingParameters[]>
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
      [
        "camera",
        push(this.camera, this.cameraQuality$.pipe(map(q => [CAMERA_PRESETS[q].encoding]))),
      ],
      [
        "screenVideo",
        push(
          this.screenshare.video,
          this.screenQuality$.pipe(map(q => [SCREEN_PRESETS[q].encoding]))
        ),
      ],
      ["screenAudio", push(this.screenshare.audio)],
    ];
    for (const [kind, metadata$] of pushes) {
      this.#subscriptions.push(
        metadata$.pipe(map(toVoiceTrack)).subscribe(track => onTrack(kind, track))
      );
    }
  }

  /** Changes (and remembers) how your screen is shared, from now on. */
  setScreenQuality(quality: ScreenQuality) {
    saveScreenQuality(quality);
    this.screenQuality$.next(quality);
  }

  /** Changes (and remembers) how your camera is sent, from now on. */
  setCameraQuality(quality: CameraQuality) {
    saveCameraQuality(quality);
    this.cameraQuality$.next(quality);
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
