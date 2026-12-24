/**
 * Threshold evaluation (CTR-003, CTR-004, CMD-005), elimination / revive and game-end detection
 * (GAME-014). Runs after every action.
 */
import { enabledDefs, getValue, seatKeys } from "./counters";
import { counterKey, parseCounterKey } from "./keys";
import { appendEvent } from "./log";
import { RECENT_HANDOVER_MS } from "./options";
import { dueKind, projectTimer, timerEngaged } from "./timer/clock";
import { settle } from "./timer/settle";
import type { TimerState } from "./timer/types";
import { advanceTurn, nextSeat, turnResetEntries } from "./turn";
import type {
  AutoKOMode,
  ComebackPoint,
  CounterDefinition,
  EliminationCause,
  EventMetaValue,
  Game,
  GameEndReason,
  PendingPrompt,
  SeatId,
  ThresholdRule,
} from "./types";

/** Effective rule for a seat: per-seat override → per-game override → preset. null = disabled. */
export function thresholdFor(
  game: Pick<Game, "perSeatThreshold" | "thresholdOverrides">,
  def: CounterDefinition,
  seatId: SeatId,
): ThresholdRule | null {
  const rule = def.threshold;
  if (!rule) return null;
  const perSeat = game.perSeatThreshold[seatId];
  if (perSeat && def.id in perSeat) {
    const v = perSeat[def.id];
    return v === null || v === undefined ? null : { ...rule, value: v };
  }
  if (def.id in game.thresholdOverrides) {
    const v = game.thresholdOverrides[def.id];
    return v === null || v === undefined ? null : { ...rule, value: v };
  }
  return rule;
}

export function meets(rule: ThresholdRule, v: number): boolean {
  return rule.comparator === "<=" ? v <= rule.value : v >= rule.value;
}

export interface Trigger {
  /** Stable id: `${outcome}#${counterKey}`. */
  id: string;
  seatId: SeatId;
  outcome: "lose" | "win";
  mode: AutoKOMode;
  cause: EliminationCause;
}

/** All threshold rules currently met (for every seat, including eliminated ones). */
export function activeTriggers(game: Game): Trigger[] {
  const out: Trigger[] = [];
  const defs = enabledDefs(game).filter(
    (d) =>
      d.threshold &&
      d.kind === "number" &&
      (d.scope === "player" || d.scope === "playerVsOpponent"),
  );
  for (const seat of game.seats) {
    for (const def of defs) {
      const rule = thresholdFor(game, def, seat.id);
      if (!rule) continue;
      const mode = rule.autoApply ?? game.options.autoKO;
      const push = (key: string, cause: EliminationCause) =>
        out.push({
          id: `${rule.outcome}#${key}`,
          seatId: seat.id,
          outcome: rule.outcome,
          mode,
          cause,
        });
      const keys = seatKeys(game, def, seat);
      if (def.scope === "playerVsOpponent" && rule.perSource) {
        // CMD-005: each commander is evaluated independently.
        for (const key of keys) {
          if (!meets(rule, getValue(game, key))) continue;
          const p = parseCounterKey(key);
          push(key, {
            kind: "threshold",
            counterId: def.id,
            sourceSeatId: p.sourceSeatId!,
            sourceIndex: p.sourceIndex!,
          });
        }
      } else if (def.perCommander) {
        for (const key of keys) {
          if (meets(rule, getValue(game, key))) push(key, { kind: "threshold", counterId: def.id });
        }
      } else {
        const total = keys.reduce((sum, k) => sum + getValue(game, k), 0);
        if (meets(rule, total)) {
          push(counterKey(def.id, seat.id), { kind: "threshold", counterId: def.id });
        }
      }
    }
  }
  return out;
}

function causeMeta(cause: EliminationCause): Record<string, EventMetaValue> {
  const meta: Record<string, EventMetaValue> = { cause: cause.kind };
  if (cause.kind === "threshold") {
    meta.counterId = cause.counterId;
    if (cause.sourceSeatId !== undefined) meta.sourceSeatId = cause.sourceSeatId;
    if (cause.sourceIndex !== undefined) meta.sourceIndex = cause.sourceIndex;
  }
  return meta;
}

function aliveCount(game: Game): number {
  return game.seats.filter((s) => !s.eliminated).length;
}

/** Participants including seats removed mid-game (they count as concessions). */
function participants(game: Game): number {
  return game.seats.length + game.eliminations.filter((e) => e.removed).length;
}

/** The turn moves by itself: turn tracking is on, or clocks are running / paused. */
export function turnsRun(game: Game): boolean {
  const { status } = game.timer;
  return (
    game.status === "running" &&
    (game.options.turnTracking ||
      (timerEngaged(game.timer) && (status === "running" || status === "paused")))
  );
}

/** Where the exclusive markers of a player who leaves go: the active player, else the next one. */
function heir(game: Game, leaver: SeatId): SeatId | null {
  const active = game.turn.activeSeat;
  const alive = game.seats.some((s) => s.id === active && !s.eliminated);
  const to = turnsRun(game) && active !== leaver && alive ? active : nextSeat(game, leaver);
  return to === leaver ? null : to;
}

/**
 * Tokens held by a player who leaves pass on (Monarch and Initiative: to the active player, or the
 * next living player in turn order when the leaver was active). Call after the turn moved on.
 */
export function passTokens(
  game: Game,
  leaver: SeatId,
  linkedTo: string | undefined,
  now: number,
): { game: Game; passed: Record<string, SeatId> } {
  const passed: Record<string, SeatId> = {};
  const held = Object.keys(game.tokens).filter((id) => game.tokens[id] === leaver);
  const to = held.length > 0 ? heir(game, leaver) : null;
  if (to === null) return { game, passed };
  let g = game;
  for (const counterId of held) {
    passed[counterId] = to;
    g = { ...g, tokens: { ...g.tokens, [counterId]: to } };
    [g] = appendEvent(
      g,
      {
        kind: "token",
        counterId,
        seatId: to,
        ...(linkedTo !== undefined ? { linkedTo } : {}),
        meta: { from: leaver, to },
      },
      now,
    );
  }
  return { game: g, passed };
}

/**
 * Mark a seat eliminated (no-op if already). If it held the turn while turns run, the turn passes
 * to the next living seat (TMR-023); its tokens pass on too. What moved on is remembered on the
 * elimination record (`back`) so a quick correction gives it all back (`reviveSeat`).
 */
export function eliminateSeat(
  game: Game,
  seatId: SeatId,
  cause: EliminationCause,
  now: number,
): Game {
  const seat = game.seats.find((s) => s.id === seatId);
  if (!seat || seat.eliminated) return game;
  let g: Game = {
    ...game,
    seats: game.seats.map((s) =>
      s.id === seatId ? { ...s, eliminated: true, eliminatedCause: cause } : s,
    ),
    pendingPrompts: game.pendingPrompts.filter((p) => p.seatId !== seatId),
  };
  let eventId: string;
  [g, eventId] = appendEvent(
    g,
    { kind: cause.kind === "concede" ? "concede" : "eliminate", seatId, meta: causeMeta(cause) },
    now,
  );
  const back: ComebackPoint = {};
  // With one player left the game is over: nothing moves on.
  if (aliveCount(g) > 1) {
    if (g.turn.activeSeat === seatId && turnsRun(g)) {
      const before = settle(g, now);
      const reset = turnResetEntries(before, seatId).map(([k]) => k);
      g = advanceTurn(before, now, true);
      const { config: _c, ...timer } = before.timer;
      back.turn = {
        eventId: g.log.at(-1)!.id,
        state: before.turn,
        timer,
        values: Object.fromEntries(
          reset
            .filter((k) => g.values[k] !== before.values[k])
            .map((k) => [k, getValue(before, k)]),
        ),
      };
    }
    const r = passTokens(g, seatId, eventId, now);
    g = r.game;
    if (Object.keys(r.passed).length > 0) back.tokens = r.passed;
  }
  return {
    ...g,
    eliminations: [
      ...g.eliminations,
      {
        seatId,
        name: seat.name,
        cause,
        turn: game.turn.turnNumber,
        round: game.turn.round,
        at: now,
        ...(back.turn || back.tokens ? { back } : {}),
      },
    ],
  };
}

const heldMs = (t: Pick<TimerState, "clocks">) =>
  Object.values(t.clocks).reduce((sum, c) => sum + c.usedMs, 0);

/** Log entries that don't mean anybody took a turn or the clock (see `giveBack`). */
const PASSIVE_TIMER = new Set(["pause", "resume", "timeout", "matchEnd"]);

/** Nobody passed, responded or changed the seats since the automatic turn change `eventId`. */
function turnUntouched(game: Game, eventId: string): boolean {
  for (let i = game.log.length - 1; i >= 0; i--) {
    const e = game.log[i]!;
    if (e.id === eventId) return true;
    if (e.kind === "timer") {
      if (!PASSIVE_TIMER.has(String(e.meta?.action))) return false;
    } else if (/^(turn|start|firstPlayer|seat|reset)/.test(e.kind)) return false;
  }
  return false;
}

/**
 * A seat came back soon after its elimination: tokens that passed on return to it, and when it
 * held the turn and nobody has acted since, so do the turn, the turn number and the clocks. The
 * time in between is the returning player's (never enough to time them out), not the next
 * player's. "Soon" is RECENT_HANDOVER_MS of running clock time (wall time without clocks).
 */
function giveBack(game: Game, seatId: SeatId, back: ComebackPoint, at: number, now: number): Game {
  const { turn } = back;
  const clocked = turn?.timer.status === "running" || turn?.timer.status === "paused";
  let g = clocked ? settle(game, now) : game;
  const held = turn && clocked ? Math.max(0, heldMs(g.timer) - heldMs(turn.timer)) : 0;
  if ((clocked ? held : now - at) > RECENT_HANDOVER_MS) return game;
  if (turn && turnUntouched(g, turn.eventId)) {
    const starts = new Map(turnResetEntries(g, seatId));
    const values = { ...g.values };
    for (const [k, v] of Object.entries(turn.values))
      if (values[k] === starts.get(k)) values[k] = v;
    g = {
      ...g,
      values,
      turn: { ...turn.state, order: g.turn.order },
      log: g.log.filter((e) => e.id !== turn.eventId),
    };
    if (clocked) g = { ...g, timer: timerGivenBack(g.timer, turn.timer, held, now) };
  }
  for (const [counterId, to] of Object.entries(back.tokens ?? {})) {
    if (g.tokens[counterId] !== to) continue;
    g = { ...g, tokens: { ...g.tokens, [counterId]: seatId } };
    const revived = g.log.findLast((e) => e.kind === "revive" && e.seatId === seatId);
    [g] = appendEvent(
      g,
      {
        kind: "token",
        counterId,
        seatId,
        ...(revived ? { linkedTo: revived.id } : {}),
        meta: { from: to, to: seatId },
      },
      now,
    );
  }
  return g;
}

/** The clocks as saved, with `held` ms since charged to their holder; `cur` is settled to `now`. */
function timerGivenBack(
  cur: TimerState,
  saved: Omit<TimerState, "config">,
  held: number,
  now: number,
): TimerState {
  const { pausedReason: _p, ...rest } = saved;
  const base: TimerState = { ...rest, config: cur.config };
  let t = projectTimer({ ...base, status: "running", runningSince: now - held }, now);
  const h = base.holder;
  if (h !== null && dueKind(t.clocks[h]!, t.config) && !dueKind(base.clocks[h]!, t.config)) {
    // Coming back must not time the player out: the time counts as used, not against the clock.
    const c = base.clocks[h]!;
    t = { ...base, clocks: { ...base.clocks, [h]: { ...c, usedMs: c.usedMs + held } } };
  }
  return {
    ...t,
    status: cur.status,
    runningSince: cur.runningSince,
    ...(cur.pausedReason !== undefined ? { pausedReason: cur.pausedReason } : {}),
    // The round timer runs on real time.
    ...(t.match && cur.match ? { match: { ...t.match, remainingMs: cur.match.remainingMs } } : {}),
  };
}

/** Bring an eliminated seat back; soon enough, its turn and tokens come back with it. */
export function reviveSeat(game: Game, seatId: SeatId, now: number): Game {
  const seat = game.seats.find((s) => s.id === seatId);
  if (!seat || !seat.eliminated) return game;
  const record = game.eliminations.findLast((e) => e.seatId === seatId && !e.removed);
  const g: Game = {
    ...game,
    seats: game.seats.map((s) => {
      if (s.id !== seatId) return s;
      const { eliminatedCause: _c, ...rest } = s;
      return { ...rest, eliminated: false };
    }),
    eliminations: game.eliminations.filter((e) => e.seatId !== seatId || e.removed),
  };
  const [out] = appendEvent(g, { kind: "revive", seatId }, now);
  return record?.back ? giveBack(out, seatId, record.back, record.at, now) : out;
}

const sameSeats = (a: readonly SeatId[], b: readonly SeatId[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/**
 * End the game (GAME-014), or correct the result of a game that already ended. `draw`: nobody won.
 */
export function endGame(
  game: Game,
  winners: SeatId[],
  reason: GameEndReason,
  now: number,
  draw = false,
): Game {
  const over = game.status === "ended" ? game.result : undefined;
  if (over && sameSeats(over.winners, winners) && (over.draw ?? false) === draw) return game;
  const endedAt = over && reason === "manual" ? over.endedAt : now;
  const g: Game = {
    ...game,
    status: "ended",
    endedAt,
    result: {
      winners,
      eliminated: game.eliminations,
      endedAt,
      reason,
      ...(draw ? { draw: true } : {}),
    },
  };
  return appendEvent(
    g,
    { kind: "gameEnd", meta: { reason, winners: winners.join(","), ...(draw ? { draw } : {}) } },
    now,
  )[0];
}

function reopen(game: Game): Game {
  const { result: _r, endedAt: _e, ...rest } = game;
  return { ...rest, status: game.startedAt !== undefined ? "running" : "ready" };
}

function lastStandingEnded(game: Game): boolean {
  const alive = aliveCount(game);
  return participants(game) >= 2 ? alive <= 1 : alive === 0;
}

/** The last player standing wins; with nobody left it is a draw (never for a solo game). */
function endLastStanding(game: Game, now: number): Game {
  const alive = game.seats.filter((s) => !s.eliminated).map((s) => s.id);
  return endGame(game, alive, "lastStanding", now, alive.length === 0 && participants(game) >= 2);
}

/** Apply thresholds: auto-KO / prompts, auto-revive, win thresholds and game end. */
export function evaluate(game: Game, now: number): Game {
  let g = game;
  const triggers = activeTriggers(g).filter((t) => t.mode !== "off");
  const activeIds = new Set(triggers.map((t) => t.id));

  // Forget overrides/prompts whose condition no longer holds.
  const suppressed = g.suppressedTriggers.filter((id) => activeIds.has(id));
  const prompts = g.pendingPrompts.filter((p) => activeIds.has(p.trigger));
  if (
    suppressed.length !== g.suppressedTriggers.length ||
    prompts.length !== g.pendingPrompts.length
  ) {
    g = { ...g, suppressedTriggers: suppressed, pendingPrompts: prompts };
  }
  const live = triggers.filter((t) => !g.suppressedTriggers.includes(t.id));

  // Auto-revive (CTR-004): threshold-eliminated seats with no lose trigger left.
  if (g.options.autoRevive) {
    for (const seat of g.seats) {
      if (!seat.eliminated || seat.eliminatedCause?.kind !== "threshold") continue;
      if (triggers.some((t) => t.seatId === seat.id && t.outcome === "lose")) continue;
      // The commander that did it left with its player (LAY-009): still out.
      const { sourceSeatId } = seat.eliminatedCause;
      if (sourceSeatId !== undefined && !g.seats.some((s) => s.id === sourceSeatId)) continue;
      g = reviveSeat(g, seat.id, now);
    }
  }

  // Loss thresholds.
  for (const t of live) {
    if (t.outcome !== "lose") continue;
    const seat = g.seats.find((s) => s.id === t.seatId)!;
    if (seat.eliminated) continue;
    if (t.mode === "auto") g = eliminateSeat(g, t.seatId, t.cause, now);
    else g = addPrompt(g, t, now);
  }

  // Win thresholds.
  if (g.status !== "ended") {
    for (const t of live) {
      if (t.outcome !== "win") continue;
      const seat = g.seats.find((s) => s.id === t.seatId)!;
      if (seat.eliminated) continue;
      if (t.mode === "auto") {
        g = endGame(g, [t.seatId], "winThreshold", now);
        break;
      }
      g = addPrompt(g, t, now);
    }
  }

  // Game end / reopen.
  if (g.status === "ended" && g.result) {
    const stillWon =
      g.result.reason !== "winThreshold" ||
      triggers.some((t) => t.outcome === "win" && g.result!.winners.includes(t.seatId));
    const stillOver = g.result.reason !== "lastStanding" || lastStandingEnded(g);
    if (!stillWon || !stillOver) g = reopen(g);
    else if (g.result.eliminated !== g.eliminations) {
      g = { ...g, result: { ...g.result, eliminated: g.eliminations } };
    }
    // Both players down (the second a moment later): nobody won.
    if (g.status === "ended" && g.result?.reason === "lastStanding") g = endLastStanding(g, now);
  }
  if (g.status !== "ended" && lastStandingEnded(g)) g = endLastStanding(g, now);
  return g;
}

function addPrompt(game: Game, t: Trigger, now: number): Game {
  const kind = t.outcome === "lose" ? "eliminate" : "win";
  if (game.pendingPrompts.some((p) => p.seatId === t.seatId && p.kind === kind)) return game;
  const prompt: PendingPrompt = {
    id: `p${game.seq}`,
    kind,
    seatId: t.seatId,
    trigger: t.id,
    cause: t.cause,
    at: now,
  };
  return { ...game, seq: game.seq + 1, pendingPrompts: [...game.pendingPrompts, prompt] };
}

/** Lose triggers currently met for a seat (used by manual REVIVE to suppress auto re-KO). */
export function seatLoseTriggerIds(game: Game, seatId: SeatId): string[] {
  return activeTriggers(game)
    .filter((t) => t.seatId === seatId && t.outcome === "lose")
    .map((t) => t.id);
}
