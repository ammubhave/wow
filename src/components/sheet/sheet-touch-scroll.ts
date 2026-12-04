/**
 * One-finger scrolling for the built-in sheet on phones and tablets.
 *
 * Univer's desktop UI (the one WOW runs everywhere) treats a finger like a mouse: dragging selects a
 * range, so a sheet on a phone could hardly be scrolled (only by catching the thin scrollbars). Its
 * touch scrolling lives in a separate mobile UI. So here a touch that moves scrolls the sheet, and
 * keeps gliding a little after the finger lifts. Univer doesn't see a touch on the grid until it's
 * clearly a tap: then it gets the touch's pointerdown (late) and pointerup, and selects the cell (a
 * double tap edits it). A scroll never reaches it, so the selection stays where it was. Two fingers
 * are left alone.
 *
 * Only on the sheet's grid (its largest canvas): the formula bar and other editors are canvases too.
 */

/** How far a finger moves before it's a scroll rather than a tap, in CSS pixels. */
const SLOP_PX = 6;
/** Momentum: how much speed is kept each frame, and the speed at which it stops (px per frame). */
const FRICTION = 0.94;
const MIN_SPEED = 0.4;
/** A finger held still this long before lifting has stopped: no momentum. */
const STILL_MS = 80;

export function enableTouchScroll(
  container: HTMLElement,
  /** Scrolls the sheet by this many screen pixels (positive: further down / right). */
  scrollBy: (dx: number, dy: number) => void
): () => void {
  let pointerId: number | null = null;
  let last = {x: 0, y: 0, time: 0};
  let start = {x: 0, y: 0};
  let scrolling = false;
  let velocity = {x: 0, y: 0};
  let glide = 0;
  /** The held-back pointerdown, handed to Univer if the touch turns out to be a tap. */
  let down: PointerEvent | null = null;
  let replaying = false;

  const stopGlide = () => {
    if (glide) cancelAnimationFrame(glide);
    glide = 0;
  };

  const isGrid = (target: EventTarget | null) => {
    if (!(target instanceof HTMLCanvasElement) || !container.contains(target)) return false;
    let largest: HTMLCanvasElement | null = null;
    let largestArea = 0;
    for (const canvas of container.querySelectorAll("canvas")) {
      const area = canvas.clientWidth * canvas.clientHeight;
      if (area > largestArea) {
        largest = canvas;
        largestArea = area;
      }
    }
    return target === largest;
  };

  const onDown = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || replaying) return;
    stopGlide();
    // A second finger: not a one-finger scroll (Univer gets the rest of it).
    if (pointerId !== null) {
      pointerId = null;
      return;
    }
    if (!event.isPrimary || !isGrid(event.target)) return;
    pointerId = event.pointerId;
    down = event;
    event.stopImmediatePropagation();
    start = {x: event.clientX, y: event.clientY};
    last = {x: event.clientX, y: event.clientY, time: event.timeStamp};
    scrolling = false;
    velocity = {x: 0, y: 0};
  };

  const onMove = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || event.pointerId !== pointerId) return;
    // Univer never sees the finger move, so it never stretches the selection.
    event.stopImmediatePropagation();
    event.preventDefault();
    if (!scrolling) {
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < SLOP_PX) return;
      scrolling = true;
    }
    const dx = last.x - event.clientX;
    const dy = last.y - event.clientY;
    const dt = Math.max(1, event.timeStamp - last.time);
    // Per 16ms frame, smoothed a little so one jittery sample doesn't decide the glide.
    velocity = {
      x: velocity.x * 0.2 + (dx / dt) * 16 * 0.8,
      y: velocity.y * 0.2 + (dy / dt) * 16 * 0.8,
    };
    last = {x: event.clientX, y: event.clientY, time: event.timeStamp};
    if (dx !== 0 || dy !== 0) scrollBy(dx, dy);
  };

  const onUp = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || event.pointerId !== pointerId) return;
    pointerId = null;
    const held = down;
    down = null;
    if (!scrolling) {
      // A tap: Univer gets its pointerdown now, then this pointerup as usual.
      if (held && event.type === "pointerup") replayDown(held);
      return;
    }
    // Univer never saw this touch begin, so it needn't see it end.
    event.stopImmediatePropagation();
    if (event.type === "pointercancel") return;
    if (event.timeStamp - last.time > STILL_MS) return;
    let {x, y} = velocity;
    const step = () => {
      x *= FRICTION;
      y *= FRICTION;
      if (Math.abs(x) < MIN_SPEED && Math.abs(y) < MIN_SPEED) {
        glide = 0;
        return;
      }
      scrollBy(x, y);
      glide = requestAnimationFrame(step);
    };
    glide = requestAnimationFrame(step);
  };

  const replayDown = (held: PointerEvent) => {
    replaying = true;
    try {
      held.target?.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: held.pointerId,
          pointerType: held.pointerType,
          isPrimary: held.isPrimary,
          clientX: held.clientX,
          clientY: held.clientY,
          screenX: held.screenX,
          screenY: held.screenY,
          button: held.button,
          buttons: 1,
          width: held.width,
          height: held.height,
          pressure: held.pressure,
        })
      );
    } finally {
      replaying = false;
    }
  };

  const options = {capture: true};
  container.addEventListener("pointerdown", onDown, options);
  container.addEventListener("pointermove", onMove, options);
  container.addEventListener("pointerup", onUp, options);
  container.addEventListener("pointercancel", onUp, options);
  return () => {
    stopGlide();
    container.removeEventListener("pointerdown", onDown, options);
    container.removeEventListener("pointermove", onMove, options);
    container.removeEventListener("pointerup", onUp, options);
    container.removeEventListener("pointercancel", onUp, options);
  };
}
