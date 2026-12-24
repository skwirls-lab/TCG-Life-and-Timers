"use client";
import { useEffect, useMemo, useRef } from "react";
import { dropFollowingClick, insideControl, leaveTextField } from "./press";

export interface TapHandlers<T extends Element = HTMLElement> {
  onPointerDown: (e: React.PointerEvent<T>) => void;
  onPointerUp: (e: React.PointerEvent<T>) => void;
  onPointerCancel: (e: React.PointerEvent<T>) => void;
  onPointerLeave: (e: React.PointerEvent<T>) => void;
  onClick: (e: React.MouseEvent<T>) => void;
}

/**
 * Tap handler for controls that several people may touch at once (INP-001). Browsers only make a
 * `click` for a finger that is alone on the screen, so the tap comes from the pointer itself: down
 * and up on the same control. `click` is only used for keyboards and screen readers (detail 0).
 * Spread the result on a button; pass undefined to turn it off.
 */
export function useTap<T extends Element = HTMLElement>(
  onTap: ((e: React.SyntheticEvent<T>) => void) | undefined,
): TapHandlers<T> {
  const cb = useRef(onTap);
  useEffect(() => {
    cb.current = onTap;
  }, [onTap]);
  const pointer = useRef<number | null>(null);
  return useMemo(() => {
    const forget = (e: React.PointerEvent<T>) => {
      if (pointer.current === e.pointerId) pointer.current = null;
    };
    return {
      onPointerDown: (e) => {
        // One finger at a time per control: a second one must not press it twice.
        if (pointer.current !== null || (e.button !== undefined && e.button > 0)) return;
        pointer.current = e.pointerId;
      },
      onPointerUp: (e) => {
        if (pointer.current !== e.pointerId) return;
        pointer.current = null;
        const el = e.currentTarget;
        if (!cb.current || (el instanceof HTMLButtonElement && el.disabled)) return;
        if (!insideControl(el, e)) return;
        dropFollowingClick(el, e.pointerType);
        leaveTextField(el);
        cb.current(e);
      },
      onPointerCancel: forget,
      onPointerLeave: forget,
      onClick: (e) => {
        if (e.detail === 0) cb.current?.(e);
      },
    };
  }, []);
}
