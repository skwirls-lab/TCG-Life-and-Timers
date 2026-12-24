/** Pure helpers of the toolbar strip and the game menu (both load on demand). */
import { enumLabel, type CounterDefinition, type Game } from "@/engine";

/** Global enum counters shown in the toolbar (e.g. Day/Night, TOK-003). */
export function toolbarGlobals(game: Game): CounterDefinition[] {
  return game.preset.counters.filter(
    (c) =>
      c.scope === "global" &&
      c.kind === "enum" &&
      c.visibility === "board" &&
      game.enabledCounters.includes(c.id),
  );
}

/** Icon for an enum state label (sun/moon for Day/Night); falls back to the counter icon. */
export function enumStateIcon(def: CounterDefinition, index: number): string {
  const label = (enumLabel(def, index) ?? "").toLowerCase();
  if (label === "day") return "sun";
  if (label === "night") return "moon";
  return def.icon;
}

/**
 * Which end of a shared track holds the positive values (A-4). Convention: seat 1 (the first seat
 * in seat order) owns the positive side, and each player's side is on their own right-hand side
 * — on a top/bottom table that is the left of the screen for the top player and the right for
 * the bottom one, so both read "my side is on my right". `true` = positive at the right (or
 * bottom, for a vertical toolbar).
 */
export function trackPlusAtEnd(
  orientation: "horizontal" | "vertical",
  ownerRotation: number,
): boolean {
  if (orientation === "horizontal") return ownerRotation !== 180;
  return ownerRotation !== 270;
}

export interface ToolbarItem {
  key: string;
  /** Main-axis size, px, at normal and compact density. */
  size: number;
  compactSize: number;
  /** Lower = kept on the bar longer when space runs out. */
  priority: number;
  /** Never moved into the overflow menu (the clock control, Settings). */
  pinned?: boolean;
}

export interface ToolbarFit {
  compact: boolean;
  /** Item keys moved into the overflow ("More") menu. */
  overflow: string[];
}

/** Size of the overflow (More) button, px. */
export const TOOLBAR_MORE_PX = 44;

/**
 * A-5 (ENV-003): fit the toolbar into `avail` px. First at normal density (48 px buttons, gaps,
 * the wide START pill); then compact (44 px targets, compact START / match clock, no gaps); then
 * compact with the lowest-priority items in an overflow menu.
 */
export function fitToolbar(items: ToolbarItem[], avail: number, gap = 2): ToolbarFit {
  const normal = items.reduce((s, i) => s + i.size, 0) + gap * Math.max(0, items.length - 1);
  if (normal <= avail) return { compact: false, overflow: [] };
  const sum = (list: ToolbarItem[]) => list.reduce((s, i) => s + i.compactSize, 0);
  if (sum(items) <= avail) return { compact: true, overflow: [] };
  const byPriority = [...items].sort((a, b) => b.priority - a.priority);
  const kept = new Set(items.map((i) => i.key));
  for (const item of byPriority) {
    if (sum(items.filter((i) => kept.has(i.key))) + TOOLBAR_MORE_PX <= avail) break;
    if (item.pinned) continue;
    kept.delete(item.key);
  }
  return { compact: true, overflow: items.filter((i) => !kept.has(i.key)).map((i) => i.key) };
}
