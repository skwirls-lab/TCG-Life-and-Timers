/**
 * Pure game-flow helpers (T1.13): first-player spin timing (GAME-011), cause text, game-over
 * stats (GAME-014) and undoable-change detection for the undo snackbar (GAME-015).
 */
import {
  activeDuration,
  describeCause,
  type EliminationCause,
  type Game,
  type GameEvent,
  type SeatId,
} from "@/engine";
import { t } from "@/lib/i18n";
import type { ActionInput } from "@/state/gameStore";

/** Total spin length (GAME-011: ~1.5–2 s). */
export const SPIN_MS = 1800;

export interface SpinStep {
  index: number;
  /** Delay before showing this step (ms). */
  delayMs: number;
}

/**
 * A decelerating highlight sequence over `n` seats that ends on `target` and lasts ~totalMs.
 * At least two full laps before landing.
 */
export function spinSequence(n: number, target: number, totalMs = SPIN_MS): SpinStep[] {
  if (n <= 0) return [];
  const t0 = ((target % n) + n) % n;
  if (n === 1) return [{ index: 0, delayMs: 0 }];
  const laps = n <= 3 ? 4 : n <= 5 ? 3 : 2;
  const steps = laps * n + t0 + 1;
  // Step 0 shows immediately; steps 1..n-1 share totalMs with cubic easing (slow at the end).
  const weights = Array.from({ length: steps }, (_, i) => {
    if (i === 0) return 0;
    const x = i / (steps - 1);
    return 1 + 7 * x * x * x;
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w, i) => ({
    index: i % n,
    delayMs: i === 0 ? 0 : Math.round((w / sum) * totalMs),
  }));
}

/** The latest firstPlayer event in the log (new game, reset or SET_FIRST_PLAYER). */
export function latestFirstPlayerEvent(game: Game): GameEvent | undefined {
  for (let i = game.log.length - 1; i >= 0; i--) {
    if (game.log[i]!.kind === "firstPlayer") return game.log[i];
  }
  return undefined;
}

/** A fresh first-player pick worth announcing (the game hasn't really begun yet). */
export function shouldAnnounce(game: Game): boolean {
  return game.status === "ready" && game.activity.changes === 0 && !game.turn.awaitingFirstPlayer;
}

/**
 * A-1 (GAME-011, LIFE-006): key of the "goes first" marker for `seatId`'s tile, or "" when the
 * seat is not the starter or the game has moved on (a counter changed, the turn passed, it
 * ended). The marker also times out in the UI. Suffix "|1" while the announcement can still run.
 */
export function firstMarkerKey(game: Game, seatId: SeatId): string {
  if (
    game.status === "ended" ||
    game.turn.awaitingFirstPlayer ||
    game.turn.firstSeat !== seatId ||
    game.turn.turnNumber !== 1 ||
    game.activity.changes > 0
  ) {
    return "";
  }
  const ev = latestFirstPlayerEvent(game);
  return ev ? `${game.id}:${ev.id}|${shouldAnnounce(game) ? 1 : 0}` : "";
}

export function seatName(game: Game, seatId: SeatId | undefined): string {
  return game.seats.find((s) => s.id === seatId)?.name ?? "";
}

/** Human-readable elimination cause ("21 commander damage from Conner", "Poison 10"). */
export function formatCause(game: Game, seatId: SeatId, cause: EliminationCause): string {
  const d = describeCause(game, seatId, cause);
  switch (d.kind) {
    case "concede":
      return t("shell.cause.concede");
    case "time":
      return t("shell.cause.time");
    case "manual":
      return t("shell.cause.manual");
    default: {
      const counter = d.counterName ?? d.counterId ?? "";
      const value = d.value ?? "";
      if (d.sourceName) {
        return t("shell.cause.thresholdFrom", {
          value,
          counter,
          source: d.commanderName ? `${d.sourceName} (${d.commanderName})` : d.sourceName,
        });
      }
      return t("shell.cause.threshold", { value, counter });
    }
  }
}

export interface GameOverStats {
  winners: string[];
  durationMs: number;
  turns: number;
  rounds: number;
  eliminated: { seatId: SeatId; name: string; cause: string; turn: number }[];
}

export function gameOverStats(game: Game): GameOverStats {
  const result = game.result;
  const endedAt = result?.endedAt ?? game.endedAt ?? game.activity.lastAt ?? game.createdAt;
  return {
    winners: (result?.winners ?? []).map((id) => seatName(game, id)).filter(Boolean),
    durationMs: activeDuration(game, endedAt),
    turns: game.turn.turnNumber,
    rounds: game.turn.round,
    eliminated: (result?.eliminated ?? game.eliminations).map((e) => ({
      seatId: e.seatId,
      name: e.name,
      cause: formatCause(game, e.seatId, e.cause),
      turn: e.turn,
    })),
  };
}

export type UndoableChange = { kind: "reset" } | { kind: "eliminate"; seatIds: SeatId[] } | null;

/**
 * Detect a destructive change between two consecutive games (GAME-015 snackbar): a reset (new id
 * whose log starts with a 'reset' event) or new eliminations within the same game.
 */
export function detectUndoable(
  prev: Game | undefined,
  next: Game | undefined,
  isUndo = false,
): UndoableChange {
  if (!prev || !next || prev === next || isUndo) return null;
  if (prev.id !== next.id) {
    return next.log.some((e) => e.kind === "reset") ? { kind: "reset" } : null;
  }
  if (next.eliminations.length > prev.eliminations.length) {
    const before = new Set(prev.eliminations.map((e) => e.seatId));
    // A seat that left the table (LAY-009) is not an elimination to undo here.
    const seatIds = next.eliminations
      .filter((e) => !e.removed && !before.has(e.seatId))
      .map((e) => e.seatId);
    return seatIds.length ? { kind: "eliminate", seatIds } : null;
  }
  return null;
}

/**
 * What the snackbar's Undo dispatches: exactly the change it names, even when somebody tapped
 * something since (GAME-015).
 */
export function undoActionFor(
  change: NonNullable<UndoableChange>,
  next: Game,
): Extract<ActionInput, { type: "UNDO" | "UNDO_TO" | "UNDO_ELIMINATION" }> {
  if (change.kind === "eliminate") {
    return { type: "UNDO_ELIMINATION", seatId: change.seatIds[0]! };
  }
  const reset = next.log.find((e) => e.kind === "reset");
  return reset ? { type: "UNDO_TO", eventId: reset.id } : { type: "UNDO" };
}

/** "Game reset", "JP conceded" or "JP eliminated" for the snackbar. */
export function undoMessage(change: NonNullable<UndoableChange>, next: Game): string {
  if (change.kind === "reset") return t("shell.undo.reset");
  const names = change.seatIds.map((id) => seatName(next, id)).join(", ");
  const conceded = change.seatIds.every(
    (id) => next.seats.find((s) => s.id === id)?.eliminatedCause?.kind === "concede",
  );
  return t(conceded ? "shell.undo.conceded" : "shell.undo.eliminated", { names });
}

// ---------------------------------------------------------------------------------------------
// T3.7 roll-off (TOOL-004, GAME-012)
// ---------------------------------------------------------------------------------------------

export interface RolloffRow {
  seatId: SeatId;
  name: string;
  color: string;
  /** One d20 per round the seat took part in (ties re-roll among the tied seats only). */
  rolls: number[];
  winner: boolean;
}

export interface RolloffView {
  rounds: number;
  rows: RolloffRow[];
  winnerId: SeatId;
}

/**
 * The engine's recorded roll-off (`game.turn.rolloff`, rolled with the store's Rng in
 * `pickFirstSeat`) for the latest first-player pick, or null when that pick wasn't a roll-off.
 */
export function rolloffView(game: Game): RolloffView | null {
  const ev = latestFirstPlayerEvent(game);
  const rolls = game.turn.rolloff;
  if (!ev || ev.meta?.rule !== "rolloff" || !rolls) return null;
  const rows = game.seats
    .filter((s) => rolls[s.id]?.length)
    .map((s) => ({
      seatId: s.id,
      name: s.name,
      color: s.color,
      rolls: [...rolls[s.id]!],
      winner: s.id === game.turn.firstSeat,
    }));
  if (!rows.some((r) => r.winner)) return null;
  return {
    rounds: Math.max(...rows.map((r) => r.rolls.length)),
    rows,
    winnerId: game.turn.firstSeat,
  };
}

// ---------------------------------------------------------------------------------------------
// PRD §10.3: opening coin flip (TOOL-002) and the first-turn reminder
// ---------------------------------------------------------------------------------------------

/** Presets with a prominent coin can settle a 2-player start with a coin flip instead. */
export function offersOpeningCoin(game: Game): boolean {
  return game.preset.capabilities.includes("coinFlipProminent") && game.seats.length === 2;
}

/** Seat 1 calls heads, seat 2 tails; the flip winner chooses who goes first. */
export function coinFlipWinner(game: Game, face: "heads" | "tails"): SeatId {
  return game.seats[face === "heads" ? 0 : 1]!.id;
}

/** The "player going first" reminder applies (data: capability + game option) on turn 1. */
export function firstTurnReminderDue(game: Game): boolean {
  return (
    game.preset.capabilities.includes("firstTurnReminder") &&
    game.options.firstTurnReminder &&
    game.status !== "ended" &&
    game.turn.turnNumber === 1 &&
    !game.turn.awaitingFirstPlayer
  );
}
