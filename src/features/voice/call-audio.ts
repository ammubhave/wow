import type {Observable} from "rxjs";

let context: AudioContext | undefined;

/**
 * The page's one audio context for calls: it hears your mic (voice activity, the settings' meter)
 * and plays teammates. Created on first use; it starts suspended unless that's inside a click (see
 * CallAudio.unlock).
 */
export function callAudioContext() {
  context ??= new AudioContext();
  return context;
}

/** Whether this browser can choose where audio plays (Chrome and Edge, and Firefox; not Safari). */
export const canChooseOutput =
  typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;

/** Plays audio from `element` on the speakers chosen in the settings ("" for the default). */
export function setOutputDevice(element: HTMLMediaElement, deviceId: string) {
  if (!canChooseOutput) return;
  // A device that's gone (unplugged headphones) is refused: play on the default instead.
  element.setSinkId(deviceId).catch(() => {
    if (deviceId !== "") element.setSinkId("").catch(() => {});
  });
}

/** One sound playing in a call (a teammate's mic or screen), at its own volume. */
export type Playing = {setVolume: (percent: number) => void; stop: () => void};

/**
 * Plays a call, each teammate's mic and screen at its own volume, and can silence all of it
 * (deafen).
 *
 * At 100% (everyone, unless you've changed someone), a track plays straight from a media element,
 * as partytracks' own sink did: that's what Chrome's echo canceller is sure to hear, so people on
 * laptop speakers don't send the call back into it. Only a track you've turned up or down (up to
 * 200%, past what an element's volume allows) goes through Web Audio, into a second element.
 *
 * Both elements are unlocked in the join click (Safari and iOS only play audio started by one),
 * and both follow the chosen speakers (setSinkId).
 */
export class CallAudio {
  readonly #direct: HTMLAudioElement;
  readonly #directStream = new MediaStream();
  readonly #adjusted = new Audio();
  readonly #context = callAudioContext();
  readonly #mix = this.#context.createGain();

  constructor(element: HTMLAudioElement) {
    this.#direct = element;
    element.srcObject = this.#directStream;
    const output = this.#context.createMediaStreamDestination();
    this.#mix.connect(output);
    this.#adjusted.srcObject = output.stream;
    // iOS suspends the context in the background (or for a phone call): adjusted voices go quiet
    // until it runs again, so try as soon as the page is back. Once unlocked, a resume needs no
    // click.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.#context.state !== "running") {
        void this.#context.resume().catch(() => {});
      }
    });
  }

  /** Lets audio play. Call it inside a click: anywhere else, Safari keeps it silent. */
  unlock() {
    void this.#context.resume().catch(() => {});
    void this.#direct.play().catch(() => {});
    void this.#adjusted.play().catch(() => {});
  }

  /** Deafened: nobody in the call is heard (your own mic is muted separately). */
  setDeafened(deafened: boolean) {
    this.#direct.muted = deafened;
    this.#adjusted.muted = deafened;
  }

  setOutputDevice(deviceId: string) {
    setOutputDevice(this.#direct, deviceId);
    setOutputDevice(this.#adjusted, deviceId);
  }

  /** Plays a pulled track (a new one replaces the last, as when partytracks re-pulls it). */
  play(track$: Observable<MediaStreamTrack>, percent: number): Playing {
    let volume = percent;
    let track: MediaStreamTrack | undefined;
    let unroute: (() => void) | undefined;
    const gain = this.#context.createGain();
    gain.gain.value = volume / 100;
    gain.connect(this.#mix);
    const route = () => {
      unroute?.();
      unroute = undefined;
      if (track)
        unroute = volume === 100 ? this.#playDirect(track) : this.#playAdjusted(track, gain);
    };
    const subscription = track$.subscribe(next => {
      track = next;
      route();
    });
    return {
      setVolume: next => {
        const moves = (next === 100) !== (volume === 100);
        volume = next;
        gain.gain.value = next / 100;
        if (moves) route();
      },
      stop: () => {
        subscription.unsubscribe();
        track = undefined;
        route();
        gain.disconnect();
      },
    };
  }

  #playDirect(track: MediaStreamTrack) {
    this.#directStream.addTrack(track);
    this.#replay();
    return () => {
      this.#directStream.removeTrack(track);
      this.#replay();
    };
  }

  // Setting the stream again makes the element pick up added and removed tracks (as partytracks
  // did); it plays again once it can.
  #replay() {
    this.#direct.addEventListener("canplay", () => void this.#direct.play().catch(() => {}), {
      once: true,
    });
    this.#direct.srcObject = this.#directStream;
  }

  #playAdjusted(track: MediaStreamTrack, gain: GainNode) {
    const stream = new MediaStream([track]);
    // Chrome only passes a remote WebRTC track into Web Audio while a media element is playing it
    // too: a muted one does (and plays nothing itself).
    const holder = new Audio();
    holder.muted = true;
    holder.srcObject = stream;
    void holder.play().catch(() => {});
    const source = this.#context.createMediaStreamSource(stream);
    source.connect(gain);
    return () => {
      source.disconnect();
      holder.srcObject = null;
    };
  }
}
