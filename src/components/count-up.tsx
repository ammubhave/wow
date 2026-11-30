import {useEffect, useRef, useState} from "react";

const whole = (n: number) => String(Math.round(n));

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A number that counts up to its value when it first shows (from 0), and on to a new value when it
 * changes, easing out over `duration`. Plain text, so it's in a "Save as image" capture like any
 * other (unlike NumberFlow's shadow DOM). Just the value, for reduced motion.
 */
export function CountUp({
  value,
  format = whole,
  duration = 900,
}: {
  value: number;
  format?: (n: number) => string;
  duration?: number;
}) {
  const [shown, setShown] = useState(0);
  const current = useRef(0);
  useEffect(() => {
    if (prefersReducedMotion()) return undefined;
    const from = current.current;
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const progress = Math.min(1, (now - start) / duration);
      const next = from + (value - from) * (1 - (1 - progress) ** 3);
      current.current = next;
      setShown(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  const reduced = typeof window !== "undefined" && prefersReducedMotion();
  return <>{format(reduced ? value : shown)}</>;
}
