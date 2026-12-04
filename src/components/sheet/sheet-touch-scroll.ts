/**
 * Touch gestures for the built-in sheet on phones and tablets.
 *
 * Univer's desktop UI (the one WOW runs everywhere) treats a finger like a mouse: dragging selects
 * a range, and a second finger stretches the selection too, so a sheet on a phone could hardly be
 * moved around. (Its touch handling lives in a separate mobile UI.) Here, on the sheet's grid:
 *
 * - One finger drags the sheet around, and a flick keeps it gliding. The selection stays put.
 * - A tap selects the cell, and a double tap edits it, as before.
 * - Double tap and drag (tap, then touch again and drag) selects a range.
 * - Two fingers pinch to zoom, and move the sheet with them.
 *
 * Univer doesn't see a touch until it's clearly a tap or a range selection: then it's handed the
 * touch's pointerdown (late), and the rest goes through as usual. Drags and pinches never reach it.
 * Only the grid (the largest canvas): the formula bar and other editors are canvases too.
 */

/** How far a finger moves before it's a drag rather than a tap, in CSS pixels. */
const SLOP_PX = 6;
/** A second touch this soon after a tap, and this close to it, starts a double tap. */
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_PX = 40;
/** Momentum: how much speed is kept each frame, and the speed at which it stops (px per frame). */
const FRICTION = 0.94;
const MIN_SPEED = 0.4;
/** A finger held still this long before lifting has stopped: no momentum. */
const STILL_MS = 80;
/** Univer's own zoom limits. */
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2;

export type TouchSheet = {
  /** Scrolls the sheet by this many screen pixels (positive: further down / right). */
  scrollBy: (dx: number, dy: number) => void;
  getZoom: () => number;
  setZoom: (zoom: number) => void;
};

type Point = {x: number; y: number};

/**
 * - `pending`: one finger down, not yet moved; Univer hasn't seen it (a tap, if it lifts).
 * - `pendingSelect`: the same, right after a tap (a double tap, or the start of a range drag).
 * - `scroll`, `pinch`: ours; Univer never sees them.
 * - `select`: a range drag, Univer's from its (late) pointerdown on.
 * - `done`: a pinch with a finger still down: nothing more until both lift.
 */
type Mode = "idle" | "pending" | "pendingSelect" | "scroll" | "select" | "pinch" | "done";

/** Keeps an event from Univer (and the browser). */
const keep = (event: PointerEvent) => {
  event.stopImmediatePropagation();
  event.preventDefault();
};

export function enableTouchScroll(container: HTMLElement, sheet: TouchSheet): () => void {
  const touches = new Map<number, Point>();
  let mode: Mode = "idle";
  /** The first finger's held-back pointerdown, handed to Univer for a tap or a range drag. */
  let down: PointerEvent | null = null;
  let replaying = false;
  let start: Point = {x: 0, y: 0};
  let last = {x: 0, y: 0, time: 0};
  let velocity: Point = {x: 0, y: 0};
  let lastTap: (Point & {time: number}) | null = null;
  let pinch = {distance: 1, zoom: 1, center: {x: 0, y: 0}};
  let glide = 0;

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

  const pinchState = () => {
    const [a, b] = [...touches.values()];
    if (!a || !b) return null;
    return {
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      center: {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2},
    };
  };

  const onDown = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || replaying) return;
    stopGlide();
    if (mode === "select") return; // Univer's range drag: a second finger is its business.
    if (mode === "idle") {
      if (!event.isPrimary || !isGrid(event.target)) return;
      const point = {x: event.clientX, y: event.clientY};
      touches.set(event.pointerId, point);
      const afterTap =
        lastTap !== null &&
        event.timeStamp - lastTap.time < DOUBLE_TAP_MS &&
        Math.hypot(point.x - lastTap.x, point.y - lastTap.y) < DOUBLE_TAP_PX;
      mode = afterTap ? "pendingSelect" : "pending";
      lastTap = null;
      down = event;
      start = point;
      last = {...point, time: event.timeStamp};
      velocity = {x: 0, y: 0};
      keep(event);
      return;
    }
    // A second finger while one of ours is down: a pinch.
    touches.set(event.pointerId, {x: event.clientX, y: event.clientY});
    keep(event);
    if (mode === "done" || touches.size !== 2) return;
    const state = pinchState();
    if (!state) return;
    mode = "pinch";
    down = null;
    pinch = {distance: state.distance, zoom: sheet.getZoom() || 1, center: state.center};
  };

  const onMove = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || !touches.has(event.pointerId)) return;
    if (mode === "select") return;
    keep(event);
    const point = {x: event.clientX, y: event.clientY};
    touches.set(event.pointerId, point);

    if (mode === "pinch") {
      const state = pinchState();
      if (!state) return;
      const target = (pinch.zoom * state.distance) / pinch.distance;
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(target * 20) / 20));
      if (Math.abs(zoom - (sheet.getZoom() || 1)) >= 0.05) sheet.setZoom(zoom);
      sheet.scrollBy(pinch.center.x - state.center.x, pinch.center.y - state.center.y);
      pinch.center = state.center;
      return;
    }
    if (mode === "pending" || mode === "pendingSelect") {
      if (Math.hypot(point.x - start.x, point.y - start.y) < SLOP_PX) return;
      if (mode === "pendingSelect" && down) {
        // Double tap and drag: Univer selects from where the finger came down.
        mode = "select";
        replayDown(down);
        down = null;
        return;
      }
      mode = "scroll";
      down = null;
    }
    if (mode !== "scroll") return;
    const dx = last.x - point.x;
    const dy = last.y - point.y;
    const dt = Math.max(1, event.timeStamp - last.time);
    // Per 16ms frame, smoothed a little so one jittery sample doesn't decide the glide.
    velocity = {
      x: velocity.x * 0.2 + (dx / dt) * 16 * 0.8,
      y: velocity.y * 0.2 + (dy / dt) * 16 * 0.8,
    };
    last = {...point, time: event.timeStamp};
    if (dx !== 0 || dy !== 0) sheet.scrollBy(dx, dy);
  };

  const onUp = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || !touches.has(event.pointerId)) return;
    touches.delete(event.pointerId);
    const ended = mode;
    if (ended === "select") {
      if (touches.size === 0) mode = "idle";
      return; // Univer finishes its range.
    }
    if (ended === "pinch" || ended === "done") {
      keep(event);
      mode = touches.size === 0 ? "idle" : "done";
      return;
    }
    mode = "idle";
    const held = down;
    down = null;
    if (ended === "pending" || ended === "pendingSelect") {
      // A tap (or a double tap's second): Univer gets its pointerdown now, then this pointerup.
      if (held && event.type === "pointerup") {
        replayDown(held);
        if (ended === "pending")
          lastTap = {x: held.clientX, y: held.clientY, time: event.timeStamp};
      }
      return;
    }
    // A drag: Univer never saw it begin, so it needn't see it end.
    keep(event);
    if (event.type === "pointercancel" || event.timeStamp - last.time > STILL_MS) return;
    let {x, y} = velocity;
    const step = () => {
      x *= FRICTION;
      y *= FRICTION;
      if (Math.abs(x) < MIN_SPEED && Math.abs(y) < MIN_SPEED) {
        glide = 0;
        return;
      }
      sheet.scrollBy(x, y);
      glide = requestAnimationFrame(step);
    };
    glide = requestAnimationFrame(step);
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
