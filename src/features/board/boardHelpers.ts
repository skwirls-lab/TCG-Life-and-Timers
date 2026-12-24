/**
 * Pure helpers for the board UI (no React). Unit-tested in boardHelpers.test.ts.
 */
import {
  commanderDamageGrid,
  enumLabel,
  visibleBadges,
  type BadgeMode,
  type CounterDefinition,
  type Game,
  type SeatId,
} from "@/engine";
import type { MiniGrid } from "@/engine/layout";
import type { AppSettings } from "@/state/settingsStore";

/** INP-004 repeat interval per "Hold repeat speed" setting. */
export const HOLD_REPEAT_MS: Record<AppSettings["holdRepeat"], number> = {
  slow: 600,
  normal: 400,
  fast: 200,
};

/** "+3" / "−3" (true minus sign). */
export function formatDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `−${Math.abs(delta)}`;
  return "0";
}

/** Primary value as displayed (true minus for negatives). */
export function formatValue(value: number): string {
  return value < 0 ? `−${Math.abs(value)}` : String(value);
}

/** Default seat background: a gradient from the seat colour into near-black. */
export function defaultSeatBackground(color: string): string {
  return `linear-gradient(160deg, ${color} 0%, color-mix(in srgb, ${color} 55%, #000) 100%)`;
}

export interface BadgeView {
  /** Unique per tile (`counterId` or `counterId-<index>` for per-commander instances). */
  key: string;
  counterId: string;
  icon: string;
  name: string;
  /** Text next to the icon ("" for tokens/booleans). */
  text: string;
}

function badgeText(def: CounterDefinition, value: number): string {
  if (def.kind === "token" || def.kind === "boolean") return "";
  if (def.kind === "enum") return enumLabel(def, value) ?? String(value);
  if (def.taxMultiplier !== undefined) return String(value * def.taxMultiplier);
  return formatValue(value);
}

/** LIFE-002 badges for a seat (tokens on the holder, non-default counters, …). */
export function seatBadges(game: Game, seatId: SeatId, mode: BadgeMode): BadgeView[] {
  return visibleBadges(game, seatId, mode).map((v) => ({
    key: v.sourceIndex ? `${v.def.id}-${v.sourceIndex}` : v.def.id,
    counterId: v.def.id,
    icon: v.def.icon,
    name: v.def.shortName ?? v.def.name,
    text: badgeText(v.def, v.value),
  }));
}

export interface DamageSummary {
  sourceSeatId: SeatId;
  /** One value per source commander (2 with partners). */
  values: number[];
  self: boolean;
}

/** CMD-002 damage received by `targetSeatId`, grouped by source seat (in seat order). */
export function damageSummary(game: Game, targetSeatId: SeatId): DamageSummary[] {
  const out: DamageSummary[] = [];
  for (const cell of commanderDamageGrid(game, targetSeatId)) {
    const last = out[out.length - 1];
    if (last && last.sourceSeatId === cell.sourceSeatId) last.values.push(cell.value);
    else out.push({ sourceSeatId: cell.sourceSeatId, values: [cell.value], self: cell.self });
  }
  return out;
}

/** The worst damage a seat has taken from one commander, for tiles too small for the grid. */
export interface WorstDamage {
  /** Seat index of the source (-1: nothing yet). */
  source: number;
  value: number;
}

export function worstDamage(game: Game, targetSeatId: SeatId): WorstDamage {
  let worst: WorstDamage = { source: -1, value: 0 };
  for (const cell of commanderDamageGrid(game, targetSeatId)) {
    if (cell.value > worst.value)
      worst = {
        source: game.seats.findIndex((s) => s.id === cell.sourceSeatId),
        value: cell.value,
      };
  }
  return worst;
}

/**
 * A two-row version of the damage grid for tables whose seats don't line up (5 and 7 players): the
 * opponents clockwise around the player, starting on their left, as they sit at the table.
 */
export function compactGrid(players: number, viewerIndex: number): MiniGrid {
  const others = players - 1;
  const cols = Math.max(2, others - 2);
  const cells: MiniGrid["cells"] = [];
  for (let k = 0; k < others; k++) {
    const index = (viewerIndex + 1 + k) % players;
    if (k === 0) cells.push({ index, col: 0, row: 1 });
    else if (k === others - 1) cells.push({ index, col: cols - 1, row: 1 });
    else cells.push({ index, col: k - 1, row: 0 });
  }
  if (cols > 2) cells.push({ index: viewerIndex, col: Math.floor((cols - 1) / 2), row: 1 });
  return { cols, rows: 2, cells };
}

/** True when the game tracks commander damage (an enabled playerVsOpponent counter). */
export function hasCommanderDamage(game: Game): boolean {
  return game.preset.counters.some(
    (c) => c.scope === "playerVsOpponent" && game.enabledCounters.includes(c.id),
  );
}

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

/** Effective reduced-motion preference (A11Y-003). */
export function prefersReducedMotion(
  setting: AppSettings["reduceMotion"],
  systemReduces: boolean,
): boolean {
  if (setting === "always") return true;
  if (setting === "never") return false;
  return systemReduces;
}

/**
 * Test-build settings overrides from the URL (`s.cameraMode=bottom&s.onePlayerMode=1`). Values:
 * 1/0/true/false → boolean, numeric → number, else string. Invalid values are dropped later by
 * `mergeSettings`.
 */
export function parseSettingsParams(search: URLSearchParams): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, raw] of search.entries()) {
    if (!k.startsWith("s.")) continue;
    const key = k.slice(2);
    let v: unknown = raw;
    if (raw === "1" || raw === "true") v = true;
    else if (raw === "0" || raw === "false") v = false;
    else if (raw !== "" && !Number.isNaN(Number(raw))) v = Number(raw);
    out[key] = v;
  }
  // Numeric settings given as 1/0 were turned into booleans above; restore them.
  for (const key of ["holdDelayMs", "bubbleMs"]) {
    if (typeof out[key] === "boolean") out[key] = out[key] ? 1 : 0;
  }
  return out;
}

export interface PipLayout {
  rows: number;
  cols: number;
  /** Pip diameter, px. */
  d: number;
  gap: number;
}

/**
 * §10.5 pips display (FFTCG damage): `n` slots in one or two rows, as large as fit `w`×`h`
 * (px, in the player's frame). Two rows win when they give bigger pips.
 */
export function pipLayout(n: number, w: number, h: number): PipLayout {
  const count = Math.max(1, Math.round(n));
  let best: PipLayout = { rows: 1, cols: count, d: 0, gap: 0 };
  for (const rows of count > 1 ? [1, 2] : [1]) {
    const cols = Math.ceil(count / rows);
    // gap = 30 % of a pip: cols·d + (cols−1)·0.3d ≤ w ; rows·d + (rows−1)·0.3d ≤ h
    const d = Math.floor(
      Math.max(4, Math.min(w / (cols + 0.3 * (cols - 1)), h / (rows + 0.3 * (rows - 1)), 72)),
    );
    if (d > best.d) best = { rows, cols, d, gap: Math.max(2, Math.round(d * 0.3)) };
  }
  return best;
}

/** Global number counters drawn as a shared track in the toolbar (§10.6 Digimon memory). */
export function trackGlobals(game: Game): CounterDefinition[] {
  return game.preset.counters.filter(
    (c) =>
      c.scope === "global" &&
      c.kind === "number" &&
      c.display === "track" &&
      c.visibility === "board" &&
      game.enabledCounters.includes(c.id),
  );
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
