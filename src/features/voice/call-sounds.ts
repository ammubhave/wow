/*
 * Soft chimes for calls: a rising pair of notes when someone joins your call (or you join one), a
 * falling pair when someone leaves. Made with Web Audio, so there are no sound files to load. On by
 * default; anyone can turn them off (useCallSounds). Shorter blips answer your own mute and deafen
 * (their own switch, in Voice & video settings). Do not disturb silences them all.
 */
import {useLocalStorage} from "usehooks-ts";

import {isDoNotDisturb} from "@/lib/do-not-disturb";

import {readVoiceSettings} from "./voice-settings";

const STORAGE_KEY = "wow:call-sounds";

let context: AudioContext | null = null;
let sinkId = "";

/** Out of the speakers chosen in the settings, where the browser can (Chrome and Edge). */
function followOutputDevice(audio: AudioContext) {
  const wanted = readVoiceSettings().outputDevice;
  const withSink = audio as AudioContext & {setSinkId?: (id: string) => Promise<void>};
  if (wanted === sinkId || typeof withSink.setSinkId !== "function") return;
  sinkId = wanted;
  withSink.setSinkId(wanted).catch(() => {});
}

type ChimeOptions = {gap?: number; length?: number; type?: OscillatorType};

function chime(notes: number[], {gap = 0.09, length = 0.22, type = "sine"}: ChimeOptions = {}) {
  try {
    context ??= new AudioContext();
    followOutputDevice(context);
    // Browsers start audio suspended until the page has had a click; a call is joined by one.
    void context.resume();
    const start = context.currentTime + 0.01;
    notes.forEach((frequency, i) => {
      const at = start + i * gap;
      const oscillator = context!.createOscillator();
      const gain = context!.createGain();
      oscillator.type = type;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.08, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
      oscillator.connect(gain).connect(context!.destination);
      oscillator.start(at);
      oscillator.stop(at + length + 0.03);
    });
  } catch {
    // No Web Audio: no sound.
  }
}

/** Someone (or you) joined the call. */
export const playJoinSound = () => chime([587.33, 880]);
/** Someone left the call. */
export const playLeaveSound = () => chime([880, 587.33]);

// Quick and low, so they don't sound like someone arriving: muting falls, unmuting rises, and
// deafening does the same an octave down.
const TOGGLES = {
  mute: [659.25, 440],
  unmute: [440, 659.25],
  deafen: [329.63, 220],
  undeafen: [220, 329.63],
} as const;

/** You muted, unmuted, deafened or undeafened (if those sounds are on, and not Do not disturb). */
export function playToggleSound(kind: keyof typeof TOGGLES) {
  if (!readVoiceSettings().muteSounds || isDoNotDisturb()) return;
  chime([...TOGGLES[kind]], {gap: 0.06, length: 0.12, type: "triangle"});
}

/** Whether call sounds are on (they are by default), and the switch for them. */
export function useCallSounds() {
  return useLocalStorage(STORAGE_KEY, true);
}

/** For code outside React: whether call sounds are on. */
export function callSoundsOn() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "true") !== false;
  } catch {
    return true;
  }
}
