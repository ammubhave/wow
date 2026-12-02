/**
 * Voice activity: while unmuted, your mic only sends while you're speaking (as in Discord), so
 * a room of people listening quietly costs nothing (the SFU bills for every listener's copy of
 * every packet, silence included) and nobody hears your keyboard or fan between sentences.
 *
 * The gate follows the room's background level (its noise floor: the quietest moment lately) and opens a margin above it,
 * so a noisy room doesn't hold it open and a quiet one doesn't need you to shout.
 */

/** Tuning, per 10ms window of mic level (see level-meter.worklet.js). */
export const GATE = {
  /** Open once this many of the last `windowOf` windows were over the threshold (40ms of voice: a
   * key click, at most 20ms, spans three windows at most). */
  openAfter: 4,
  windowOf: 6,
  /** Stay open this many windows after the last loud one (600ms), so words aren't cut apart. */
  holdWindows: 60,
  /** The threshold: this far above the noise floor, kept between the two limits. */
  marginDb: 10,
  minThresholdDb: -55,
  maxThresholdDb: -35,
  /** The noise floor: the quietest window of the last 1.5 seconds (speech dips between syllables
   * and words well within that; a fan that starts up is part of the floor that quickly). */
  floorWindows: 150,
  lowestFloorDb: -90,
};

/** Decides, window by window, whether you're speaking. Pure, for tests. */
export class VoiceGate {
  open = false;
  #levels: number[] = [];
  #recent: boolean[] = [];
  #quietWindows = 0;

  /** Takes one window's level (dBFS) and returns whether the gate is open after it. */
  push(levelDb: number): boolean {
    const level = Math.max(Number.isFinite(levelDb) ? levelDb : -Infinity, GATE.lowestFloorDb);
    this.#levels.push(level);
    if (this.#levels.length > GATE.floorWindows) this.#levels.shift();
    let floor = level;
    for (const past of this.#levels) floor = Math.min(floor, past);
    const threshold = Math.min(
      GATE.maxThresholdDb,
      Math.max(GATE.minThresholdDb, floor + GATE.marginDb)
    );
    const loud = level > threshold;

    this.#recent.push(loud);
    if (this.#recent.length > GATE.windowOf) this.#recent.shift();
    this.#quietWindows = loud ? 0 : this.#quietWindows + 1;

    if (!this.open && this.#recent.filter(Boolean).length >= GATE.openAfter) this.open = true;
    else if (this.open && this.#quietWindows >= GATE.holdWindows) this.open = false;
    return this.open;
  }
}

/** What the mic should do: send (the gate is open, or can't be judged), and whether you're heard
 * speaking (the talking ring). */
export type VoiceState = {transmit: boolean; speaking: boolean};

/** If it can't hear the mic, it sends: being unheard is worse than sending silence. */
export const CANT_TELL: VoiceState = {transmit: true, speaking: false};
