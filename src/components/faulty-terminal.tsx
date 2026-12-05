import {useEffect, useRef} from "react";

import {Optional} from "./optional";

// Inspired by React Bits' Faulty Terminal (https://reactbits.dev/backgrounds/faulty-terminal): a
// flickering CRT of glyphs with glitches. Redone as a light 2D canvas (no WebGL): dim glyphs in the
// accent colour, a brightness that drifts like a failing screen, now and then a band of rows that
// tears sideways, and scanlines over it all. Behind the error page, faded at the centre so the text
// stays readable. One still frame for reduced motion.

const GLYPHS = Array.from("01ABCDEF#$%&*+=<>/\\|{}[]?!:;");
const CELL_W = 11;
const CELL_H = 18;
const FRAME_MS = 70;
/** Share of glyphs swapped each frame. */
const CHURN = 0.04;

const pick = <T,>(items: readonly T[]) => items[Math.floor(Math.random() * items.length)]!;

/** The accent colour as RGB (any CSS colour, oklch too, by painting it). */
function accentRgb(element: Element): [number, number, number] {
  const probe = document.createElement("canvas").getContext("2d", {willReadFrequently: true});
  const color = getComputedStyle(element).getPropertyValue("--accent").trim();
  if (!probe || !color) return [244, 159, 30];
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r = 244, g = 159, b = 30] = probe.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

/** The flickering terminal behind a page; nothing, should it fail (it's decoration). */
export function FaultyTerminal({className}: {className?: string}) {
  return (
    <Optional area="faulty-terminal">
      <FaultyTerminalCanvas className={className} />
    </Optional>
  );
}

function FaultyTerminalCanvas({className}: {className?: string}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return undefined;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const [r, g, b] = accentRgb(canvas);
    let columns = 0;
    let rows = 0;
    let grid: string[] = [];
    let timer = 0;
    let frame = 0;

    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      const {width, height} = canvas.getBoundingClientRect();
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      columns = Math.ceil(width / CELL_W);
      rows = Math.ceil(height / CELL_H);
      grid = Array.from({length: columns * rows}, () => pick(GLYPHS));
    };

    const draw = () => {
      frame++;
      const {width, height} = canvas.getBoundingClientRect();
      context.clearRect(0, 0, width, height);
      context.font = `${CELL_H - 4}px ui-monospace, monospace`;
      context.textBaseline = "top";
      // A band of rows that tears sideways, now and then.
      const tearAt = Math.random() < 0.08 ? Math.floor(Math.random() * rows) : -1;
      const tearRows = 1 + Math.floor(Math.random() * 3);
      const tearShift = (Math.random() - 0.5) * 40;
      // The whole screen's brightness wavers, with the odd flicker.
      const flicker = Math.random() < 0.04 ? 0.4 : 1;
      for (let row = 0; row < rows; row++) {
        const shift = row >= tearAt && row < tearAt + tearRows ? tearShift : 0;
        for (let column = 0; column < columns; column++) {
          const index = row * columns + column;
          if (!reduced && Math.random() < CHURN) grid[index] = pick(GLYPHS);
          // Slow rolling bands of brightness, like a screen losing its signal.
          const wave =
            0.5 +
            0.5 * Math.sin(row * 0.35 + frame * 0.07) * Math.cos(column * 0.11 - frame * 0.03);
          const alpha = (0.05 + wave * 0.22) * flicker;
          context.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
          context.fillText(grid[index]!, column * CELL_W + shift, row * CELL_H);
        }
      }
    };

    resize();
    draw();
    const observer = new ResizeObserver(() => {
      resize();
      draw();
    });
    observer.observe(canvas);
    if (!reduced) timer = window.setInterval(draw, FRAME_MS);
    return () => {
      window.clearInterval(timer);
      observer.disconnect();
    };
  }, []);

  return (
    <div aria-hidden className={className}>
      <canvas ref={canvasRef} className="absolute inset-0 size-full" />
      {/* Scanlines, and a fade at the centre so the message reads. */}
      <div className="absolute inset-0 bg-[repeating-linear-gradient(to_bottom,transparent_0,transparent_2px,rgb(0_0_0/0.18)_3px)]" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,var(--background)_25%,transparent_75%)]" />
    </div>
  );
}
