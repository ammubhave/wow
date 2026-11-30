/*
 * Soft chimes for calls: a rising pair of notes when someone joins your call (or you join one), a
 * falling pair when someone leaves. Made with Web Audio, so there are no sound files to load. On by
 * default; anyone can turn them off (useCallSounds).
 */
import {useLocalStorage} from "usehooks-ts";

const STORAGE_KEY = "wow:call-sounds";

let context: AudioContext | null = null;

function chime(notes: number[]) {
  try {
    context ??= new AudioContext();
    // Browsers start audio suspended until the page has had a click; a call is joined by one.
    void context.resume();
    const start = context.currentTime + 0.01;
    notes.forEach((frequency, i) => {
      const at = start + i * 0.09;
      const oscillator = context!.createOscillator();
      const gain = context!.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.08, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
      oscillator.connect(gain).connect(context!.destination);
      oscillator.start(at);
      oscillator.stop(at + 0.25);
    });
  } catch {
    // No Web Audio: no sound.
  }
}

/** Someone (or you) joined the call. */
export const playJoinSound = () => chime([587.33, 880]);
/** Someone left the call. */
export const playLeaveSound = () => chime([880, 587.33]);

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
