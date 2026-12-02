/*
 * How sharp and smooth your shared screen and camera are, and what that costs. The SFU bills for
 * every copy of a video it sends out (past a free terabyte a month), so each extra megabit is paid
 * once per person watching: the defaults are kept modest, and the higher settings say so.
 */

export const SCREEN_QUALITIES = ["text", "smooth", "high"] as const;
export type ScreenQuality = (typeof SCREEN_QUALITIES)[number];

export const CAMERA_QUALITIES = ["standard", "hd"] as const;
export type CameraQuality = (typeof CAMERA_QUALITIES)[number];

export type Preset = {
  /** Applied to the captured track (applyConstraints), so the browser captures no more than this. */
  constraints: MediaTrackConstraints;
  /** The sender's limits, which are what the SFU's bill follows. */
  encoding: RTCRtpEncodingParameters;
  /** Tells the encoder what to keep when it's short of bandwidth: sharp text, or frames. */
  contentHint: "detail" | "motion";
};

export const SCREEN_PRESETS: Record<ScreenQuality, Preset> = {
  // Sharp text at full resolution, but few frames: a sheet or a PDF barely moves.
  text: {
    constraints: {frameRate: {max: 10}},
    encoding: {maxBitrate: 1_500_000, maxFramerate: 10},
    contentHint: "detail",
  },
  smooth: {
    constraints: {width: {max: 1280}, height: {max: 720}, frameRate: {max: 30}},
    encoding: {maxBitrate: 2_500_000, maxFramerate: 30},
    contentHint: "motion",
  },
  high: {
    constraints: {width: {max: 1920}, height: {max: 1080}, frameRate: {max: 30}},
    encoding: {maxBitrate: 4_000_000, maxFramerate: 30},
    contentHint: "motion",
  },
};

export const CAMERA_PRESETS: Record<CameraQuality, Preset> = {
  // Webcams are mostly small tiles.
  standard: {
    constraints: {width: {ideal: 640}, height: {ideal: 360}, frameRate: {ideal: 20}},
    encoding: {maxBitrate: 400_000, maxFramerate: 20},
    contentHint: "motion",
  },
  hd: {
    constraints: {width: {ideal: 1280}, height: {ideal: 720}, frameRate: {ideal: 30}},
    encoding: {maxBitrate: 1_200_000, maxFramerate: 30},
    contentHint: "motion",
  },
};

/** Megabits a second, for the notes about cost. */
export const megabits = (preset: Preset) => (preset.encoding.maxBitrate ?? 0) / 1_000_000;

const SCREEN_KEY = "wow:screen-quality";
const CAMERA_KEY = "wow:camera-quality";

function load<T extends string>(key: string, options: readonly T[], fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    return options.find(option => option === saved) ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked (a private window, say): the choice lasts for this call only.
  }
}

export const loadScreenQuality = () => load(SCREEN_KEY, SCREEN_QUALITIES, "text");
export const saveScreenQuality = (quality: ScreenQuality) => save(SCREEN_KEY, quality);
export const loadCameraQuality = () => load(CAMERA_KEY, CAMERA_QUALITIES, "standard");
export const saveCameraQuality = (quality: CameraQuality) => save(CAMERA_KEY, quality);
