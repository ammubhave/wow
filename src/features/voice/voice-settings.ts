/*
 * Voice & video settings (see voice-settings-dialog.tsx), kept per device in this browser like
 * call sounds: which mic, speakers and camera, how your mic opens (voice activity or push to talk),
 * the mic's processing, and how loud each teammate is. A running call follows every change.
 */
import {useCallback} from "react";
import {useLocalStorage} from "usehooks-ts";

import {MANUAL_THRESHOLD} from "./voice-activity";

const SETTINGS_KEY = "wow:voice-settings";
const VOLUMES_KEY = "wow:voice-volumes";

export type InputMode = "voiceActivity" | "pushToTalk";

/** A push-to-talk key: where it is (`KeyboardEvent.code`, the same whatever the layout) and what
 * it said when recorded, to show. */
export type TalkKey = {code: string; label: string};

export type VoiceSettings = {
  /** Device ids; "" is the system's default. */
  inputDevice: string;
  outputDevice: string;
  camera: string;
  inputMode: InputMode;
  pushToTalkKey: TalkKey;
  /** Voice activity: follow the room's noise (on), or open at `thresholdDb` (off). */
  autoSensitivity: boolean;
  thresholdDb: number;
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  /** Sounds when you mute, unmute, deafen and undeafen (join and leave chimes have their own). */
  muteSounds: boolean;
};

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  inputDevice: "",
  outputDevice: "",
  camera: "",
  inputMode: "voiceActivity",
  // Top left of most keyboards, out of the way of typing, and what many games use.
  pushToTalkKey: {code: "Backquote", label: "`"},
  autoSensitivity: true,
  thresholdDb: MANUAL_THRESHOLD.default,
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  muteSounds: true,
};

/** Whatever was saved, over the defaults: a setting added later (or a damaged entry) gets its
 * default rather than undefined. */
function parseSettings(value: string | null): VoiceSettings {
  try {
    const saved: unknown = JSON.parse(value ?? "null");
    if (typeof saved !== "object" || saved === null) return DEFAULT_VOICE_SETTINGS;
    const settings: VoiceSettings = {...DEFAULT_VOICE_SETTINGS};
    for (const [key, setting] of Object.entries(saved)) {
      if (key in settings && typeof setting === typeof settings[key as keyof VoiceSettings]) {
        Object.assign(settings, {[key]: setting});
      }
    }
    return settings;
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

/** The settings, and a function that changes some of them (kept in step across tabs). */
export function useVoiceSettings() {
  const [settings, setSettings] = useLocalStorage(SETTINGS_KEY, DEFAULT_VOICE_SETTINGS, {
    deserializer: parseSettings,
  });
  const update = useCallback(
    (changes: Partial<VoiceSettings>) => setSettings(current => ({...current, ...changes})),
    [setSettings]
  );
  return [settings, update] as const;
}

/** For code outside React: the settings right now. */
export function readVoiceSettings(): VoiceSettings {
  try {
    return parseSettings(localStorage.getItem(SETTINGS_KEY));
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

/** The mic's processing, as getUserMedia constraints. */
export const micProcessing = (settings: VoiceSettings) => ({
  noiseSuppression: settings.noiseSuppression,
  echoCancellation: settings.echoCancellation,
  autoGainControl: settings.autoGainControl,
});

/** How loud a teammate is to you, in percent (0-200), for their voice and their screen's sound,
 * and whether you've muted them. */
export type UserVolume = {voice: number; screen: number; muted: boolean};

export const DEFAULT_USER_VOLUME: UserVolume = {voice: 100, screen: 100, muted: false};
export const MAX_USER_VOLUME = 200;

/** One teammate's volume (by user id, so it follows them across calls and tabs). */
export function useUserVolume(userId: string) {
  const [volumes, setVolumes] = useLocalStorage<Record<string, Partial<UserVolume>>>(
    VOLUMES_KEY,
    {}
  );
  const volume: UserVolume = {...DEFAULT_USER_VOLUME, ...volumes[userId]};
  const update = useCallback(
    (changes: Partial<UserVolume>) =>
      setVolumes(current => {
        const next: UserVolume = {...DEFAULT_USER_VOLUME, ...current[userId], ...changes};
        const {[userId]: _, ...others} = current;
        // Back to the defaults: forget them, so the list only holds people you've changed.
        const isDefault =
          next.voice === DEFAULT_USER_VOLUME.voice &&
          next.screen === DEFAULT_USER_VOLUME.screen &&
          next.muted === DEFAULT_USER_VOLUME.muted;
        return isDefault ? others : {...others, [userId]: next};
      }),
    [setVolumes, userId]
  );
  return [volume, update] as const;
}
