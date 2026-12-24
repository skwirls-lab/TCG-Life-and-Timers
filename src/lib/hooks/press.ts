/**
 * Shared rules for touches on the board (INP-001): a press counts when the finger lifts inside the
 * control it went down on, however much it slid on the way. Used by useTap and useHold.
 */

/** A finger may lift this far outside the control and still count, px. */
export const PRESS_SLOP_PX = 10;

interface PressPoint {
  clientX: number;
  clientY: number;
}

/** Whether the point is on the control (with the slop). Rotated seats keep upright screen boxes. */
export function insideControl(el: Element, p: PressPoint, slop = PRESS_SLOP_PX): boolean {
  const r = el.getBoundingClientRect();
  return (
    p.clientX >= r.left - slop &&
    p.clientX <= r.right + slop &&
    p.clientY >= r.top - slop &&
    p.clientY <= r.bottom + slop
  );
}

let release: (() => void) | null = null;

/**
 * A pressed control acts when the finger lifts; the browser's own click comes a moment later and
 * would land on whatever is under the finger by then (a menu that just opened). Drop that click.
 * Keyboard and screen-reader clicks (detail 0) pass, and the next touch ends the wait.
 */
export function dropFollowingClick(el: Element, pointerType: string): void {
  release?.();
  if (pointerType === "touch") {
    el.addEventListener("touchend", (e) => e.cancelable && e.preventDefault(), {
      once: true,
      passive: false,
    });
  }
  const onClick = (e: MouseEvent) => {
    if (e.detail === 0) return;
    e.stopPropagation();
    e.preventDefault();
    done();
  };
  const timer = setTimeout(() => done(), 400);
  const done = () => {
    clearTimeout(timer);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("pointerdown", done, true);
    if (release === done) release = null;
  };
  release = done;
  window.addEventListener("click", onClick, true);
  window.addEventListener("pointerdown", done, true);
}

/**
 * Text fields save when they lose focus. A press handled without the browser's click doesn't move
 * the focus, so take it off the field first.
 */
export function leaveTextField(next: Element): void {
  const a = document.activeElement;
  if (a instanceof HTMLElement && a !== next && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))
    a.blur();
}
