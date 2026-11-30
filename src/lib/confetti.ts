let confettiMod: Promise<any> | null = null;

function getConfetti() {
  if (!confettiMod) confettiMod = import("canvas-confetti").then(m => m.default ?? m);
  return confettiMod;
}

/**
 * How big a solve is: a puzzle gets a short stream from the bottom corners; finishing a round a
 * longer, thicker one; a meta that too plus a burst from the middle, in gold. None at all for
 * reduced motion.
 */
export type Celebration = "puzzle" | "round" | "meta";

export async function celebrate(kind: Celebration = "puzzle") {
  const confetti = await getConfetti();
  const big = kind !== "puzzle";
  const end = Date.now() + (big ? 2000 : 1000);
  const colors = kind === "meta" ? ["#f54900", "#e7000b", "#fbbf24"] : ["#f54900", "#e7000b"];
  const perFrame = big ? 4 : 2;
  if (kind === "meta") {
    confetti({
      particleCount: 140,
      spread: 100,
      startVelocity: 45,
      origin: {y: 0.65},
      colors,
      disableForReducedMotion: true,
    });
  }
  (function frame() {
    confetti({
      particleCount: perFrame,
      angle: 60,
      spread: 55,
      origin: {x: 0, y: 1},
      colors,
      disableForReducedMotion: true,
    });
    confetti({
      particleCount: perFrame,
      angle: 120,
      spread: 55,
      origin: {x: 1, y: 1},
      colors,
      disableForReducedMotion: true,
    });
    if (Date.now() < end) {
      requestAnimationFrame(frame);
    }
  })();
}
