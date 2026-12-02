import {useEffect, useRef, useState} from "react";
import type {Observable} from "rxjs";

import type {VoiceParticipant} from "@/server/voice";

import {callAudioContext, type Playing} from "./call-audio";
import levelMeterUrl from "./level-meter.worklet.js?url&no-inline";
import {CANT_TELL, type VoiceState, VoiceGate} from "./voice-activity";
import {useVoice} from "./voice-provider";
import {useUserVolume} from "./voice-settings";

/**
 * Follows the voice on `track` (see voice-activity.ts): `onChange` hears whether the mic should
 * send and whether you're speaking, each time either changes. Measured on the audio thread, so it
 * keeps up in a background tab. Whenever it can't judge (the audio context suspended, the meter
 * not loading or going quiet), the mic sends; and if the meter is out, a plain level check on the
 * page's own timer still shows whether you're talking. `gate` can be handed in, to change its
 * threshold as it runs or read its levels.
 */
export function watchVoice(
  track: MediaStreamTrack,
  onChange: (state: VoiceState) => void,
  gate = new VoiceGate()
) {
  const context = callAudioContext();
  // A context created outside a click starts suspended (hearing only silence) until resumed.
  void context.resume().catch(() => {});
  const source = context.createMediaStreamSource(new MediaStream([track]));
  // Since when the meter should have been posting: from the start, or the context last resuming
  // (a suspended context runs nothing).
  let expectedSince = Date.now();
  let state: VoiceState = CANT_TELL;
  let lastLevelAt = 0;
  let stopped = false;
  let meter: AudioWorkletNode | undefined;
  let fallback: ReturnType<typeof setInterval> | undefined;
  const report = (next: VoiceState) => {
    if (next.transmit === state.transmit && next.speaking === state.speaking) return;
    state = next;
    onChange(state);
  };
  const startFallback = () => {
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let lastLoudAt = 0;
    fallback = setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128));
      if (peak > 12) lastLoudAt = Date.now();
      report({transmit: true, speaking: Date.now() - lastLoudAt < 400});
    }, 100);
  };
  const judge = () => {
    if (context.state !== "running") {
      expectedSince = Date.now();
      report(CANT_TELL);
    }
    // The meter posts every 10ms and loads in milliseconds: out if it's been quiet for 2 seconds.
    else if (!fallback && Date.now() - Math.max(lastLevelAt, expectedSince) > 2000) {
      report(CANT_TELL);
      startFallback();
    }
  };
  onChange(state);
  void loadMeter(context)
    .then(() => {
      if (stopped) return;
      meter = new AudioWorkletNode(context, "wow-level-meter", {numberOfOutputs: 0});
      meter.port.onmessage = (event: MessageEvent<number>) => {
        lastLevelAt = Date.now();
        if (fallback || context.state !== "running") return;
        const open = gate.push(event.data);
        report({transmit: open, speaking: open});
      };
      source.connect(meter);
    })
    .catch((error: unknown) => console.error("Couldn't start the voice meter", error));
  context.addEventListener("statechange", judge);
  const watchdog = setInterval(judge, 1000);
  return () => {
    stopped = true;
    clearInterval(watchdog);
    clearInterval(fallback);
    context.removeEventListener("statechange", judge);
    source.disconnect();
    meter?.port.close();
    meter?.disconnect();
    if (state !== CANT_TELL) onChange(CANT_TELL);
  };
}

const meterLoads = new WeakMap<AudioContext, Promise<void>>();
function loadMeter(context: AudioContext) {
  let load = meterLoads.get(context);
  if (!load) {
    load = context.audioWorklet.addModule(levelMeterUrl);
    meterLoads.set(context, load);
  }
  return load;
}

/**
 * Plays a teammate's mic (and screen-share audio) while you're in their room, each at the volume
 * you've set for them (see ParticipantVolume).
 */
export function RemoteAudio({participant}: {participant: VoiceParticipant}) {
  const {engine, callAudio} = useVoice();
  const [volume] = useUserVolume(participant.user.id);
  const voiceVolume = volume.muted ? 0 : volume.voice;
  const screenVolume = volume.muted ? 0 : volume.screen;
  // Read when a track starts playing; changes after that go to setVolume.
  const volumesRef = useRef({voiceVolume, screenVolume});
  volumesRef.current = {voiceVolume, screenVolume};
  const micPlaying = useRef<Playing | null>(null);
  const screenPlaying = useRef<Playing | null>(null);
  const {mic, screenAudio} = participant.tracks;
  const micKey = mic && `${mic.sessionId}/${mic.trackName}`;
  const screenAudioKey =
    participant.screen && screenAudio && `${screenAudio.sessionId}/${screenAudio.trackName}`;

  useEffect(() => {
    if (!engine || !mic) return undefined;
    const playing = callAudio().play(engine.pull(mic), volumesRef.current.voiceVolume);
    micPlaying.current = playing;
    return () => {
      playing.stop();
      micPlaying.current = null;
    };
    // Re-pull only when the track itself changes.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, micKey]);

  useEffect(() => {
    if (!engine || !screenAudioKey || !screenAudio) return undefined;
    const playing = callAudio().play(engine.pull(screenAudio), volumesRef.current.screenVolume);
    screenPlaying.current = playing;
    return () => {
      playing.stop();
      screenPlaying.current = null;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, screenAudioKey]);

  useEffect(() => micPlaying.current?.setVolume(voiceVolume), [voiceVolume]);
  useEffect(() => screenPlaying.current?.setVolume(screenVolume), [screenVolume]);

  return null;
}

/** Shows a video track (a teammate's camera or screen, or your own preview). */
export function Video({
  track$,
  className,
  mirrored = false,
}: {
  track$: Observable<MediaStreamTrack>;
  className?: string;
  mirrored?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [hasTrack, setHasTrack] = useState(false);
  useEffect(() => {
    const subscription = track$.subscribe(track => {
      if (ref.current) ref.current.srcObject = new MediaStream([track]);
      setHasTrack(true);
    });
    return () => subscription.unsubscribe();
  }, [track$]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={className}
      style={{transform: mirrored ? "scaleX(-1)" : undefined, opacity: hasTrack ? 1 : 0}}
    />
  );
}
