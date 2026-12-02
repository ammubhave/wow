import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {
  CAMERA_PRESETS,
  loadCameraQuality,
  loadScreenQuality,
  SCREEN_PRESETS,
  saveScreenQuality,
} from "./video-quality";

function fakeStorage() {
  const items = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
  });
  return items;
}

afterEach(() => vi.unstubAllGlobals());

describe("video quality", () => {
  it("defaults to today's settings: sharp, slow screens and small cameras", () => {
    fakeStorage();
    expect(loadScreenQuality()).toBe("text");
    expect(loadCameraQuality()).toBe("standard");
    expect(SCREEN_PRESETS.text.encoding).toEqual({maxBitrate: 1_500_000, maxFramerate: 10});
    expect(SCREEN_PRESETS.text.contentHint).toBe("detail");
    expect(CAMERA_PRESETS.standard.encoding).toEqual({maxBitrate: 400_000, maxFramerate: 20});
  });

  it("remembers a choice", () => {
    const items = fakeStorage();
    saveScreenQuality("high");
    expect(loadScreenQuality()).toBe("high");
    items.set("wow:screen-quality", "nonsense");
    expect(loadScreenQuality()).toBe("text");
  });

  it("falls back to the default when storage is blocked", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(() => saveScreenQuality("smooth")).not.toThrow();
    expect(loadScreenQuality()).toBe("text");
  });

  it("only ever adds bitrate going up a level", () => {
    expect(SCREEN_PRESETS.smooth.encoding.maxBitrate).toBeGreaterThan(
      SCREEN_PRESETS.text.encoding.maxBitrate!
    );
    expect(SCREEN_PRESETS.high.encoding.maxBitrate).toBeGreaterThan(
      SCREEN_PRESETS.smooth.encoding.maxBitrate!
    );
  });
});
