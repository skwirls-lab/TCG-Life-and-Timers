// @vitest-environment node
// @req GAME-015 @req TMR-023 @req TMR-044 @req LAY-009
/**
 * Long random games through a session, with every kind of history action, clocks, players joining
 * and leaving, and pauses: what must hold after each step whatever happened before.
 */
import { describe, expect, it } from "vitest";
import { getBuiltInPreset } from "@/presets";
import {
  createGame,
  createSession,
  parseGame,
  redoStep,
  reduceSession,
  seededRng,
  timeUsed,
  undoStep,
  type GameAction,
  type GameSession,
  type Rng,
  type TimerConfig,
} from "./index";

const pick = <T>(rng: Rng, list: readonly T[]): T => list[rng.int(list.length)]!;

function randomTimer(rng: Rng): Partial<TimerConfig> {
  return {
    mode: pick(rng, ["off", "countup", "bank", "bankIncrement", "bankDelay", "perTurnReserve"]),
    bankMs: 120_000,
    incrementMs: 5000,
    delayMs: 3000,
    perTurnMs: 30_000,
    reserveMs: 60_000,
    graceMs: 10_000,
    timeoutAction: pick(rng, ["lose", "grace", "flag", "addOnce"]),
    addOnceMs: 20_000,
    responses: pick(rng, ["charge", "charge", "freeze"]),
    warningsMs: [],
    ...(rng.int(2) ? { match: { totalMs: 300_000, extraTurns: rng.int(4) } } : {}),
  };
}

const life = (seatId: string, delta: number) =>
  ({ type: "COUNTER_ADD", counterId: "mtg.life", seatId, delta }) as const;

function randomAction(rng: Rng, s: GameSession): object {
  const { game } = s;
  const seatId = pick(rng, game.seats).id;
  const out = game.seats.find((x) => x.eliminated);
  return pick(rng, [
    ...[1, 2, 3, 4].map(() => life(seatId, -rng.int(30))),
    ...[1, 2].map(() => life(seatId, rng.int(30))),
    { type: "PASS_TURN" },
    { type: "PASS_TURN" },
    { type: "TIMER_RESPOND", seatId },
    { type: "TIMER_PASS_BACK", seatId: game.timer.responseStack.at(-1) ?? seatId },
    { type: "TIMER_PAUSE", reason: "user" },
    { type: "TIMER_RESUME" },
    { type: "TIMER_TIMEOUT", seatId },
    { type: "TIMER_BLOCKERS_START" },
    { type: "TOKEN_GIVE", counterId: "mtg.monarch", seatId },
    {
      type: "CMD_DAMAGE_ADD",
      targetSeatId: seatId,
      sourceSeatId: pick(rng, game.seats).id,
      sourceIndex: 0,
      delta: rng.int(12),
    },
    { type: "SEAT_ADD" },
    { type: "SEAT_REMOVE", seatId },
    { type: "UNDO" },
    { type: "REDO" },
    { type: "UNDO_TO", eventId: pick(rng, game.log).id },
    ...(out ? [1, 2].map(() => ({ type: "UNDO_ELIMINATION", seatId: out.id })) : []),
  ]);
}

describe("random games", () => {
  it("clocks, turns, seats and history stay consistent", () => {
    let undoneEliminations = 0;
    for (let run = 0; run < 150; run++) {
      const rng = seededRng(9000 + run);
      let now = 0;
      /** Time the clocks really ran: nobody can ever have been charged more than this in total. */
      let ran = 0;
      let s = createSession(
        createGame(
          {
            preset: getBuiltInPreset("mtg.commander")!,
            players: 3 + rng.int(3),
            timer: randomTimer(rng),
          },
          rng,
          now,
        ),
      );
      const step = (from: GameSession, a: object) =>
        reduceSession(from, { ...a, now } as GameAction, { rng });
      s = step(s, { type: "START_GAME" });
      for (let i = 0; i < 70; i++) {
        const gap = rng.int(12_000);
        now += gap;
        if (s.game.timer.status === "running") ran += gap;
        const action = randomAction(rng, s) as { type: string; seatId?: string };
        s = step(s, action);
        const { game: g } = s;
        const at = `run ${run}, step ${i}: ${action.type}`;
        const seats = new Map(g.seats.map((x) => [x.id, x]));

        const used = g.seats.reduce((n, x) => n + timeUsed(g, x.id, now), 0);
        expect(used, at).toBeLessThanOrEqual(ran);
        if (g.timer.holder !== null) expect(seats.get(g.timer.holder)?.eliminated, at).toBe(false);
        expect(Object.keys(g.timer.clocks).sort(), at).toEqual([...seats.keys()].sort());
        expect(new Set(g.log.map((e) => e.id)).size, at).toBe(g.log.length);
        for (const h of Object.values(g.tokens))
          if (h !== null) expect(seats.has(h), at).toBe(true);
        const alive = g.seats.filter((x) => !x.eliminated).length;
        if (alive <= 1) expect(g.status, at).toBe("ended");
        if (alive === 0) expect(g.result!.draw, at).toBe(true);
        expect(s.pastMarks?.length ?? 0, at).toBe(s.past.length);
        expect(s.futureMarks?.length ?? 0, at).toBe(s.future.length);
        expect(undoStep(s) === null, at).toBe(s.past.length === 0);
        expect(redoStep(s) === null, at).toBe(s.future.length === 0);
        if (action.type === "UNDO_ELIMINATION") {
          undoneEliminations++;
          expect(seats.get(action.seatId!)!.eliminated, at).toBe(false);
        }
      }
      expect(parseGame(JSON.parse(JSON.stringify(s.game)))).toEqual(s.game);
      // Undo all the way back, then redo: the same values and the same player's turn.
      let u = s;
      while (u.past.length > 0) u = step(u, { type: "UNDO" });
      while (u.future.length > s.future.length) u = step(u, { type: "REDO" });
      expect(u.game.values).toEqual(s.game.values);
      expect(u.game.turn.activeSeat).toBe(s.game.turn.activeSeat);
      // (A round timer that ran out in the meantime adds its "time called" entry.)
      const played = (x: GameSession) =>
        x.game.log.filter((e) => e.kind !== "timer").map((e) => e.id);
      expect(played(u)).toEqual(played(s));
    }
    expect(undoneEliminations).toBeGreaterThan(100);
  }, 60_000);
});
