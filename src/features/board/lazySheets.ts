"use client";
/**
 * PERF-003: board sheets loaded on demand (and prefetched when the board is idle, see PlayScreen).
 * Kept apart from the toolbar so /play's first load carries neither.
 */
import { lazyComponent } from "@/lib/hooks/lazyComponent";

export const QuickToolsMenu = lazyComponent(() =>
  import("@/features/tools/QuickToolsMenu").then((m) => m.QuickToolsMenu),
);
export const PlayersSheet = lazyComponent(() =>
  import("./PlayersSheet").then((m) => m.PlayersSheet),
);
/** The legacy toolbar strip (menu style "strip", or a shared track such as Digimon memory). */
export const Toolbar = lazyComponent(() => import("./Toolbar").then((m) => m.Toolbar));
/** MENU: the center menu panel. */
export const CenterMenuPanel = lazyComponent(() =>
  import("./CenterMenuPanel").then((m) => m.CenterMenuPanel),
);
/** CMD-006: quick commander-damage mode. */
export const QuickCmdGrid = lazyComponent(() =>
  import("./QuickCmdGrid").then((m) => m.QuickCmdGrid),
);
/** §10.5: counters shown as pips (FFTCG damage). */
export const Pips = lazyComponent(() => import("./Pips").then((m) => m.Pips));
/** The game menu's "Clock": turn a clock on or off, pause, change it. */
export const ClockSheet = lazyComponent(() => import("./ClockSheet").then((m) => m.ClockSheet));
/** The game menu's "End or reset". */
export const EndGameSheet = lazyComponent(() =>
  import("./EndGameSheet").then((m) => m.EndGameSheet),
);
/** Saved setups: the game menu's "Save as preset" sheet (its own chunk, PERF-003). */
export const GameSaveSetupSheet = lazyComponent(() =>
  import("@/features/setups/GameSaveSetupSheet").then((m) => m.GameSaveSetupSheet),
);
