"use client";
import { useCallback, useEffect, useRef } from "react";
import { dropFollowingClick, insideControl } from "./press";

interface Options {
  /** ms before the hold fires */
  delay: number;
  /** fires when the hold threshold is reached; return false to stop repeating */
  onHold: () => unknown;
  /** fires on release before the threshold (a tap) */
  onTap?: () => void;
  /** if set, onHold repeats every `repeat` ms while held */
  repeat?: number;
  /** a movement that belongs to another gesture (a swipe): this press is dropped */
  cancelMove?: (dx: number, dy: number) => boolean;
  /** the press that may become a hold starts / ends (for progress fills) */
  onPress?: (pressed: boolean) => void;
}

interface Press {
  x: number;
  y: number;
  at: number;
  held: boolean;
}

/**
 * Pointer-based tap/hold detector. Every finger is tracked on its own, so many seats can be
 * pressed at the same time and quick taps with two fingers on one control all count (INP-001,
 * INP-004). A finger that slides still counts when it lifts inside the control; the hold belongs
 * to the first finger and stops when that finger leaves the control.
 */
export function useHold({ delay, onHold, onTap, repeat, cancelMove, onPress }: Options) {
  const presses = useRef(new Map<number, Press>());
  const hold = useRef<{
    id: number | null;
    timer: ReturnType<typeof setTimeout> | null;
    interval: ReturnType<typeof setInterval> | null;
  }>({ id: null, timer: null, interval: null });
  const cbs = useRef({ onHold, onTap, cancelMove, onPress });
  useEffect(() => {
    cbs.current = { onHold, onTap, cancelMove, onPress };
  }, [onHold, onTap, cancelMove, onPress]);

  const stopHold = useCallback(() => {
    const h = hold.current;
    if (h.timer) clearTimeout(h.timer);
    if (h.interval) clearInterval(h.interval);
    h.timer = null;
    h.interval = null;
    if (h.id === null) return;
    h.id = null;
    cbs.current.onPress?.(false);
  }, []);

  useEffect(
    () => () => {
      // Unmounted under a finger: no callback into a component that is gone.
      cbs.current = { ...cbs.current, onPress: undefined };
      stopHold();
    },
    [stopHold],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== undefined && e.button > 0) return;
      const press: Press = { x: e.clientX, y: e.clientY, at: Date.now(), held: false };
      presses.current.set(e.pointerId, press);
      const h = hold.current;
      if (h.id !== null) return;
      h.id = e.pointerId;
      cbs.current.onPress?.(true);
      h.timer = setTimeout(() => {
        press.held = true;
        h.timer = null;
        const again = cbs.current.onHold() !== false;
        if (!repeat) cbs.current.onPress?.(false);
        if (!repeat || !again || h.id !== e.pointerId) return;
        h.interval = setInterval(() => {
          if (cbs.current.onHold() === false && h.interval) {
            clearInterval(h.interval);
            h.interval = null;
          }
        }, repeat);
      }, delay);
    },
    [delay, repeat],
  );

  const drop = useCallback(
    (id: number) => {
      presses.current.delete(id);
      if (hold.current.id === id) stopHold();
    },
    [stopHold],
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      const press = presses.current.get(e.pointerId);
      if (!press) return;
      const first = hold.current.id === e.pointerId;
      drop(e.pointerId);
      // A second finger that merely rested there is no tap either.
      const rested = !first && Date.now() - press.at >= delay;
      if (press.held || rested || !insideControl(e.currentTarget, e)) return;
      if (!cbs.current.onTap) return;
      dropFollowingClick(e.currentTarget, e.pointerType);
      cbs.current.onTap();
    },
    [delay, drop],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const press = presses.current.get(e.pointerId);
      if (!press) return;
      if (cbs.current.cancelMove?.(e.clientX - press.x, e.clientY - press.y)) drop(e.pointerId);
      else if (hold.current.id === e.pointerId && !insideControl(e.currentTarget, e)) stopHold();
    },
    [drop, stopHold],
  );

  const onPointerCancel = useCallback((e: React.PointerEvent) => drop(e.pointerId), [drop]);

  return {
    onPointerDown,
    onPointerUp,
    onPointerMove,
    onPointerCancel,
    onPointerLeave: onPointerCancel,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}
