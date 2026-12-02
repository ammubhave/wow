import {describe, expect, it} from "vite-plus/test";

import {isChunkLoadError, mayReloadAgain, RELOAD_COOLDOWN_MS} from "./stale-chunks";

describe("chunk load errors", () => {
  it("recognizes each browser's failed dynamic import", () => {
    for (const message of [
      "Failed to fetch dynamically imported module: https://www.wafflehaus.io/assets/tos-fIfIkQX6.js",
      "error loading dynamically imported module: https://www.wafflehaus.io/assets/tos-fIfIkQX6.js",
      "Importing a module script failed.",
      "'text/html' is not a valid JavaScript MIME type.",
    ]) {
      expect(isChunkLoadError(new TypeError(message))).toBe(true);
    }
  });

  it("recognizes a chunk's stylesheet failing to load", () => {
    const error = new Error("Unable to preload CSS for /assets/rich-text-editor-DgElqQND.css");
    expect(isChunkLoadError(error)).toBe(true);
  });

  it("ignores other errors and non-errors", () => {
    expect(isChunkLoadError(new TypeError("Failed to fetch"))).toBe(false);
    expect(isChunkLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isChunkLoadError("Importing a module script failed.")).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError({message: 42})).toBe(false);
  });
});

describe("reload guard", () => {
  const now = 1_000_000_000;

  it("reloads when it hasn't yet", () => {
    expect(mayReloadAgain(null, now)).toBe(true);
  });

  it("doesn't reload again soon after the last time", () => {
    expect(mayReloadAgain(now - 1000, now)).toBe(false);
    expect(mayReloadAgain(now - RELOAD_COOLDOWN_MS + 1, now)).toBe(false);
  });

  it("reloads again once the cooldown has passed (another deploy)", () => {
    expect(mayReloadAgain(now - RELOAD_COOLDOWN_MS, now)).toBe(true);
    expect(mayReloadAgain(now - 60 * 60 * 1000, now)).toBe(true);
  });

  it("treats an unreadable timestamp as no reload", () => {
    expect(mayReloadAgain(Number.NaN, now)).toBe(true);
  });
});
