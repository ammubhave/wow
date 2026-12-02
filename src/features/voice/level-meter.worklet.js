// The mic's loudness, measured on the audio thread and posted (in dBFS) every 10ms for the voice
// gate (voice-activity.ts). The audio thread keeps running in a background tab, where the page's
// own timers slow to once a second or less: too slow to open the mic before your first word.
// Loaded as a plain file (no imports, no build step): it runs in its own scope.
/* global AudioWorkletProcessor, registerProcessor, sampleRate */

class LevelMeter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sum = 0;
    this.count = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) this.sum += channel[i] * channel[i];
      this.count += channel.length;
    } else {
      // No input (the track ended or isn't flowing yet): silence.
      this.count += 128;
    }
    if (this.count >= sampleRate / 100) {
      this.port.postMessage(10 * Math.log10(this.sum / this.count + 1e-12));
      this.sum = 0;
      this.count = 0;
    }
    return true;
  }
}

registerProcessor("wow-level-meter", LevelMeter);
