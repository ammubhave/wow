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
 * Plays a call: each teammate's mic and screen through its own gain (so each has its own volume,
 * up to 200%, which an audio element's volume can't go past), all into one mix you can silence
 * (deafen). The mix plays through a single audio element, as partytracks' own sink did: the page
 * unlocks it in the join click (Safari and iOS only play audio started by one), it can be sent to
 * the chosen speakers (setSinkId), and Chrome's echo canceller hears what it plays.
 */
export class CallAudio {
  readonly #element: HTMLAudioElement;
  readonly #context = callAudioContext();
  readonly #mix = this.#context.createGain();

  constructor(element: HTMLAudioElement) {
    this.#element = element;
    const output = this.#context.createMediaStreamDestination();
    this.#mix.connect(output);
    element.srcObject = output.stream;
    // iOS suspends the context in the background (or for a phone call): the call goes quiet until
    // it runs again, so try as soon as the page is back. Once unlocked, a resume needs no click.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.#context.state !== "running") {
        void this.#context.resume().catch(() => {});
      }
    });
  }

  /** Lets audio play. Call it inside a click: anywhere else, Safari keeps it silent. */
  unlock() {
    void this.#context.resume().catch(() => {});
    void this.#element.play().catch(() => {});
  }

  /** Deafened: nobody in the call is heard (your own mic is muted separately). */
  setDeafened(deafened: boolean) {
    this.#mix.gain.value = deafened ? 0 : 1;
  }

  setOutputDevice(deviceId: string) {
    setOutputDevice(this.#element, deviceId);
  }

  /** Plays a pulled track (a new one replaces the last, as when partytracks re-pulls it). */
  play(track$: Observable<MediaStreamTrack>, percent: number): Playing {
    const gain = this.#context.createGain();
    gain.gain.value = percent / 100;
    gain.connect(this.#mix);
    let current: {source: MediaStreamAudioSourceNode; holder: HTMLAudioElement} | undefined;
    const release = () => {
      current?.source.disconnect();
      if (current) current.holder.srcObject = null;
      current = undefined;
    };
    const subscription = track$.subscribe(track => {
      release();
      const stream = new MediaStream([track]);
      // Chrome only passes a remote WebRTC track into Web Audio while a media element is playing
      // it too: a muted one does (and plays nothing itself).
      const holder = new Audio();
      holder.muted = true;
      holder.srcObject = stream;
      void holder.play().catch(() => {});
      const source = this.#context.createMediaStreamSource(stream);
      source.connect(gain);
      current = {source, holder};
    });
    return {
      setVolume: next => {
        gain.gain.value = next / 100;
      },
      stop: () => {
        subscription.unsubscribe();
        release();
        gain.disconnect();
      },
    };
  }
}
