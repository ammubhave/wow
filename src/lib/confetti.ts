import {accentHex, type AccentId} from "@/lib/workspace-theme";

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

/** The team's look (Settings › Look): its accent colors the confetti, and its emoji joins in. */
export type TeamLook = {accent?: AccentId; emoji?: string};

const DEFAULT_COLORS = ["#f54900", "#e7000b"];
/** `hex` mixed with white by `amount` (0–1). */
function lighten(hex: string, amount: number) {
  const channels = [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16));
  return `#${channels
    .map(c =>
      Math.round(c + (255 - c) * amount)
        .toString(16)
        .padStart(2, "0")
    )
    .join("")}`;
}

/** Emoji turned into confetti shapes, made once each. */
const emojiShapes = new Map<string, unknown>();

export async function celebrate(kind: Celebration = "puzzle", look: TeamLook = {}) {
  const confetti = await getConfetti();
  const big = kind !== "puzzle";
  const end = Date.now() + (big ? 2000 : 1000);
  const accent = look.accent && look.accent !== "default" ? accentHex(look.accent) : null;
  // The accent and a lighter shade of it (white would vanish on a light page).
  const base = accent ? [accent, lighten(accent, 0.45)] : DEFAULT_COLORS;
  const colors = kind === "meta" ? [...base, "#fbbf24"] : base;
  // The team's emoji flies too, among the paper (a little bigger, so it reads).
  let emoji: unknown;
  if (look.emoji) {
    emoji = emojiShapes.get(look.emoji);
    if (!emoji && typeof confetti.shapeFromText === "function") {
      emoji = confetti.shapeFromText({text: look.emoji, scalar: 2});
      emojiShapes.set(look.emoji, emoji);
    }
  }
  const shapes = emoji ? {shapes: ["square", "circle", emoji], scalar: 1.4} : {};
  const perFrame = big ? 4 : 2;
  const common = {colors, disableForReducedMotion: true, ...shapes};
  if (kind === "meta") {
    confetti({particleCount: 140, spread: 100, startVelocity: 45, origin: {y: 0.65}, ...common});
  }
  (function frame() {
    confetti({particleCount: perFrame, angle: 60, spread: 55, origin: {x: 0, y: 1}, ...common});
    confetti({particleCount: perFrame, angle: 120, spread: 55, origin: {x: 1, y: 1}, ...common});
    if (Date.now() < end) {
      requestAnimationFrame(frame);
    }
  })();
}
