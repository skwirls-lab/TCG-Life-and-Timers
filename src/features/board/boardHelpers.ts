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
