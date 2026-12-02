import {describe, expect, it} from "vite-plus/test";

import {GATE, VoiceGate} from "./voice-activity";

/** Feeds `count` windows at `levelDb`, returning the gate's state after each. */
function feed(gate: VoiceGate, levelDb: number, count: number) {
  return Array.from({length: count}, () => gate.push(levelDb));
}

describe("VoiceGate", () => {
  it("opens on speech within 40ms and stays open through a short pause", () => {
    const gate = new VoiceGate();
    feed(gate, -70, 100);
    expect(feed(gate, -25, 4)).toEqual([false, false, false, true]);
    expect(feed(gate, -70, GATE.holdWindows - 1).every(Boolean)).toBe(true);
    expect(gate.push(-70)).toBe(false);
  });

  it("ignores fast typing (clicks up to three windows long)", () => {
    const gate = new VoiceGate();
    feed(gate, -70, 100);
    for (let i = 0; i < 20; i++) {
      expect(feed(gate, -15, 3).some(Boolean)).toBe(false);
      feed(gate, -70, 7);
    }
  });

  it("settles under a fan that starts up within 2.2 seconds (1.5s of floor, then the hold)", () => {
    const gate = new VoiceGate();
    feed(gate, -80, 300);
    const states = feed(gate, -45, 400);
    expect(states.slice(220).some(Boolean)).toBe(false);
  });

  it("stays shut in steady background noise, and still opens for speech over it", () => {
    const gate = new VoiceGate();
    // A fan at -45dBFS, there from the start.
    feed(gate, -45, 100);
    expect(feed(gate, -45, 1000).some(Boolean)).toBe(false);
    expect(feed(gate, -28, 4).at(-1)).toBe(true);
  });

  it("opens for quiet speech in a silent room, but not for the hiss under it", () => {
    const gate = new VoiceGate();
    expect(feed(gate, -80, 200).some(Boolean)).toBe(false);
    expect(feed(gate, -60, 50).some(Boolean)).toBe(false);
    expect(feed(gate, -45, 4).at(-1)).toBe(true);
  });

  it("treats digital silence (-Infinity) as quiet", () => {
    const gate = new VoiceGate();
    expect(feed(gate, -Infinity, 50).some(Boolean)).toBe(false);
    expect(feed(gate, -30, 4).at(-1)).toBe(true);
  });

  it("with a manual threshold, opens only above it, however quiet the room", () => {
    const gate = new VoiceGate();
    gate.manualThresholdDb = -30;
    feed(gate, -80, 200);
    // Well over the noise floor, but under the threshold: shut.
    expect(feed(gate, -40, 50).some(Boolean)).toBe(false);
    expect(feed(gate, -25, 4).at(-1)).toBe(true);
    expect(gate.thresholdDb).toBe(-30);
  });

  it("with a manual threshold, a steady noise over it keeps the gate open", () => {
    const gate = new VoiceGate();
    gate.manualThresholdDb = -60;
    // Automatic would settle under this fan; a threshold set by hand is the person's call.
    expect(feed(gate, -45, 1000).at(-1)).toBe(true);
  });

  it("goes back to following the noise floor when the manual threshold is cleared", () => {
    const gate = new VoiceGate();
    gate.manualThresholdDb = -60;
    feed(gate, -45, 300);
    gate.manualThresholdDb = null;
    expect(feed(gate, -45, 300).at(-1)).toBe(false);
  });

  it("reports the last level and threshold, for a meter", () => {
    const gate = new VoiceGate();
    feed(gate, -70, 200);
    gate.push(-20);
    expect(gate.levelDb).toBe(-20);
    // A floor of -70 puts it at -60, kept to the lowest allowed.
    expect(gate.thresholdDb).toBe(GATE.minThresholdDb);
  });
});
