/**
 * What the next undo / redo would change, as data (the UI words it, e.g. "Josh −3 life"). Read from
 * the difference between the two neighbouring states, so batches and linked effects come out whole.
 */
import { redoDiff, undoDiff, type GameSession, type StepDiff } from "./undo";
import type { CounterId, Game, GameAction, GameEvent, SeatId } from "./types";

export interface HistoryStep {
  /**
   * counter: a value changed · out: somebody was eliminated or conceded · back: somebody came back
   * · draw / win: the game ended · turn, token, reset, seat, clock, note: that kind of step ·
   * other: a step without a log entry (an option, a counter switched on).
   */
  kind:
    | "counter"
    | "out"
    | "back"
    | "win"
    | "draw"
    | "turn"
    | "token"
    | "reset"
    | "seat"
    | "clock"
    | "note"
    | "other";
  /** The action behind it, when known. */
  action?: GameAction["type"];
  /** The player it is about (turn: whose turn ended; win: the first winner). */
  seatId?: SeatId;
  name?: string;
  /** counter / token: the counter; number counters also have the total change. */
  counterId?: CounterId;
  counterName?: string;
  /** counter: number, boolean or enum. */
  counterKind?: "number" | "boolean" | "enum";
  delta?: number;
  /** counter: the value after the step. */
  to?: number;
  /** The log entry (its id works with UNDO_TO while the step is applied). */
  event?: GameEvent;
}

function nameIn(g: Game, seatId: SeatId | undefined): string | undefined {
  if (seatId === undefined) return undefined;
  return (
    g.seats.find((s) => s.id === seatId)?.name ??
    g.eliminations.find((e) => e.seatId === seatId)?.name
  );
}

function describe({ before, after, action }: StepDiff): HistoryStep {
  const old = new Map(before.log.map((e) => [e.id, e]));
  const events =
    before.id === after.id
      ? after.log.filter((e) => {
          const o = old.get(e.id);
          return !o || o.to !== e.to || o.updatedAt !== e.updatedAt;
        })
      : after.log.filter((e) => e.kind === "reset").slice(-1);
  const of = (...kinds: GameEvent["kind"][]) => events.find((e) => kinds.includes(e.kind));
  const step = (kind: HistoryStep["kind"], e?: GameEvent, seatId = e?.seatId): HistoryStep => {
    const out: HistoryStep = { kind, ...(action ? { action } : {}), ...(e ? { event: e } : {}) };
    const name = nameIn(after, seatId) ?? nameIn(before, seatId);
    if (seatId !== undefined) out.seatId = seatId;
    if (name !== undefined) out.name = name;
    return out;
  };

  const out = of("eliminate", "concede");
  if (out) return step("out", out);
  const end = of("gameEnd");
  if (end)
    return after.result?.winners[0] ? step("win", end, after.result.winners[0]) : step("draw", end);
  const reset = of("reset");
  if (reset) return step("reset", reset);
  const seat = of("seatAdd", "seatRemove", "seatReorder");
  if (seat) return step("seat", seat);
  const counter = events.find((e) => e.kind === "counter" && e.linkedTo === undefined);
  if (counter) {
    const def = after.preset.counters.find((c) => c.id === counter.counterId);
    const s = step("counter", counter);
    if (def) {
      s.counterId = def.id;
      s.counterName = def.name;
      if (def.kind !== "token") s.counterKind = def.kind;
    }
    if (counter.delta !== undefined) s.delta = counter.delta;
    if (counter.to !== undefined) s.to = counter.to;
    return s;
  }
  const revive = of("revive");
  if (revive) return step("back", revive);
  const turn = of("turn", "start", "firstPlayer");
  if (turn) {
    const from = turn.meta?.from;
    return step("turn", turn, typeof from === "string" ? from : turn.seatId);
  }
  const token = of("token");
  if (token) {
    const def = after.preset.counters.find((c) => c.id === token.counterId);
    return {
      ...step("token", token),
      ...(def ? { counterId: def.id, counterName: def.name } : {}),
    };
  }
  const timer = of("timer");
  if (timer) return step("clock", timer);
  const note = of("note", "dice", "coin", "random");
  if (note) return step("note", note);
  // An elimination that a redo would bring back is found above; what is left has no log entry.
  return step("other");
}

/** What UNDO would take back (null when there is nothing to undo). */
export function undoStep(s: GameSession): HistoryStep | null {
  const d = undoDiff(s);
  return d ? describe(d) : null;
}

/** What REDO would bring back (null when there is nothing to redo). */
export function redoStep(s: GameSession): HistoryStep | null {
  const d = redoDiff(s);
  return d ? describe(d) : null;
}
