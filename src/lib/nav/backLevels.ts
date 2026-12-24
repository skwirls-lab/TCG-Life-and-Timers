"use client";
/**
 * Steps inside a page (setup steps, a profile opened from the list, a settings sub-page…). Phone
 * and browser Back and the header arrow all go ONE step back; from the first step they leave the
 * page (useUpNavigation). Every step owns a history entry on the overlay stack, exactly like a
 * sheet, so a sheet opened on step 3 closes first and one Back never skips a step.
 *
 * A page only says how deep it is and what one step back means:
 *
 *   useBackLevels("profiles", view.mode === "deck" ? 2 : view.mode === "profile" ? 1 : 0, back);
 *
 * PageShell's arrow calls `stepBack()`. A page that keeps its step across a reload (Setup) gets
 * its history entries back; otherwise `overlayStack().settle()` (NavTracker) steps over them.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { overlayStack } from "@/lib/hooks/overlayStack";

interface Level {
  back: () => void;
}

/** Mounted pages (or parts of one) that are deeper than their first step, innermost last. */
const levels: Level[] = [];

/** One step back inside the page. False when the page is on its first step (then leave it). */
export function stepBack(): boolean {
  const top = levels.at(-1);
  if (!top) return false;
  top.back();
  return true;
}

export interface BackLevelOptions {
  /**
   * The step isn't a place of its own (the "unsaved changes" guard): the header arrow doesn't
   * count it, and the page doesn't scroll.
   */
  silent?: boolean;
}

/**
 * @param key names the page: its history entries are `<key>.1`, `<key>.2`…
 * @param depth how many steps below the first one the page is (0 = first step).
 * @param onBack must lower the depth by one. (If it doesn't, Back asks again next time.)
 */
export function useBackLevels(
  key: string,
  depth: number,
  onBack: () => void,
  { silent = false }: BackLevelOptions = {},
): void {
  const back = useRef(onBack);
  useEffect(() => {
    back.current = onBack;
  }, [onBack]);

  /** Ids of the entries this page holds, first step first. */
  const held = useRef<string[]>([]);
  /** Bumped after every Back, so a step that stayed open gets its entry back. */
  const [pressed, setPressed] = useState(0);

  // Before the page scrolls (useStepScroll): the browser stores how far down the step below was
  // with its history entry, and goes back there on Back.
  useLayoutEffect(() => {
    const stack = overlayStack();
    const ids = held.current;
    while (ids.length > depth) stack.release(ids.pop()!);
    while (ids.length < depth) {
      const id = `${key}.${ids.length + 1}`;
      ids.push(id);
      stack.claim(id, () => {
        held.current = held.current.filter((x) => x !== id);
        back.current();
        setPressed((n) => n + 1);
      });
    }
  }, [key, depth, pressed]);

  // With the commit that takes the page away, so a quick Back finds nothing half-closed.
  useLayoutEffect(
    () => () => {
      for (const id of held.current.reverse()) overlayStack().release(id);
      held.current = [];
    },
    [],
  );

  const deeper = depth > 0;
  useEffect(() => {
    if (!deeper || silent) return;
    const level: Level = { back: () => back.current() };
    levels.push(level);
    return () => {
      levels.splice(levels.indexOf(level), 1);
    };
  }, [deeper, silent]);

  useStepScroll(depth, silent);
}

/** A step opens at its top; going back returns to where the player was. */
function useStepScroll(depth: number, off: boolean): void {
  const positions = useRef<number[]>([]);
  const shown = useRef(depth);
  useLayoutEffect(() => {
    if (off || shown.current === depth) return;
    const target = depth > shown.current ? 0 : (positions.current[depth] ?? 0);
    shown.current = depth;
    if (window.scrollY !== target) window.scrollTo(0, target);
  }, [depth, off]);
  useEffect(() => {
    if (off) return;
    const at = positions.current;
    at[depth] = window.scrollY;
    const onScroll = () => {
      at[depth] = window.scrollY;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [depth, off]);
}
