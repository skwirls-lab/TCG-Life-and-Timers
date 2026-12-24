"use client";
/**
 * The declare-blockers UI is its own chunk, fetched only when the window is enabled or open
 * (PERF-003). Loaded into a module slot (not React.lazy/Suspense, whose reveal is throttled by a
 * timer).
 */
import { useEffect, useSyncExternalStore } from "react";

type BlockersUi = typeof import("./Blockers");
let ui: BlockersUi | null = null;
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();
const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};

export function useBlockersUi(need: boolean): BlockersUi | null {
  useEffect(() => {
    if (!need || loading) return;
    loading = import("./Blockers").then(
      (m) => {
        ui = m;
        for (const cb of subs) cb();
      },
      () => {
        loading = null;
      },
    );
  }, [need]);
  return useSyncExternalStore(
    subscribe,
    () => ui,
    () => null,
  );
}
