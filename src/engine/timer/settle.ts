/** Settling the running clock, shared by the timer reducer and the elimination code (thresholds.ts). */
import { appendEvent } from "../log";
import type { EventMetaValue, Game, SeatId } from "../types";
import { projectTimer } from "./clock";

export function timerEvent(
  g: Game,
  now: number,
  meta: Record<string, EventMetaValue>,
  extra: { seatId?: SeatId; delta?: number; from?: number; to?: number; at?: number } = {},
): Game {
  return appendEvent(g, { kind: "timer", ...extra, meta }, now)[0];
}

/** Settle the running clock to `now` (charges the holder, runs the match timer, logs match end). */
export function settle(g: Game, now: number): Game {
  const t = g.timer;
  const p = projectTimer(t, now);
  if (p === t) return g;
  const out: Game = { ...g, timer: p };
  if (t.match && t.match.remainingMs > 0 && p.match && p.match.remainingMs <= 0) {
    return timerEvent(
      out,
      now,
      { action: "matchEnd", extraTurns: p.match.extraTurnsRemaining ?? 0 },
      { at: t.runningSince! + t.match.remainingMs },
    );
  }
  return out;
}
