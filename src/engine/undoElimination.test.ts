// @vitest-environment node
// @req GAME-015 @req CTR-004
/** "Eliminated · Undo" takes back that elimination, whatever happened after it. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { newGame, T0 } from "../../tests/unit/helpers/engine";
import { MIN, SEC, Table } from "../../tests/unit/helpers/timer";
import {
  createSession,
  counterValue,
  holder,
  reduceSession,
  seededRng,
  tokenHolder,
  type GameAction,
  type GameSession,
} from "./index";

const life = (seatId: string, delta: number) =>
  ({ type: "COUNTER_ADD", counterId: "life", seatId, delta }) as const;
const undo = (seatId: string) => ({ type: "UNDO_ELIMINATION", seatId }) as const;
const of = (x: Table, seatId: string) => counterValue(x.g, "life", seatId);
const kinds = (x: Table) => x.g.log.map((e) => e.kind);

describe("UNDO_ELIMINATION", () => {
  it("right after the elimination it is a plain undo", () => {
    const x = new Table({ mode: "off" });
    x.do(life("s2", -17));
    x.doAt(5 * SEC, life("s2", -1));
    x.doAt(5 * SEC + 200, life("s2", -2)); // same burst
    expect(x.g.seats[1]!.eliminated).toBe(true);
    const before = x.s.past.at(-1);
    x.doAt(6 * SEC, undo("s2"));
    expect(x.g).toBe(before);
    expect(of(x, "s2")).toBe(3);
    x.do({ type: "REDO" });
    expect(x.g.seats[1]!.eliminated).toBe(true);
    expect(of(x, "s2")).toBe(0);
  });

  it("extra taps on the same life total go with it", () => {
    const x = new Table({ mode: "off" });
    x.do(life("s2", -17));
    x.doAt(5 * SEC, life("s2", -3));
    x.doAt(5 * SEC + 200, life("s2", -1));
    x.doAt(9 * SEC, life("s2", -1));
    expect(of(x, "s2")).toBe(-2);
    x.doAt(10 * SEC, undo("s2"));
    expect(of(x, "s2")).toBe(3);
    expect(x.g.seats[1]!.eliminated).toBe(false);
    expect(kinds(x)).toEqual(["firstPlayer", "counter"]);
    expect(x.s.past).toHaveLength(1);
    // Redo brings back everything it took away, undo removes it again.
    x.do({ type: "REDO" });
    expect(of(x, "s2")).toBe(-2);
    x.do({ type: "UNDO" });
    expect(of(x, "s2")).toBe(3);
    x.do({ type: "UNDO" });
    expect(of(x, "s2")).toBe(20);
  });

  it("keeps what the other players did since, in every snapshot", () => {
    const x = new Table({ mode: "off" });
    x.do(life("s2", -20));
    x.doAt(5 * SEC, life("s3", -5));
    x.doAt(10 * SEC, { type: "TOKEN_GIVE", counterId: "monarch", seatId: "s4" });
    x.doAt(12 * SEC, undo("s2"));
    expect([of(x, "s2"), of(x, "s3")]).toEqual([20, 15]);
    expect(tokenHolder(x.g, "monarch")).toBe("s4");
    expect(x.g.eliminations).toEqual([]);
    expect(kinds(x)).toEqual(["firstPlayer", "counter", "token"]);
    x.do({ type: "UNDO" });
    expect(tokenHolder(x.g, "monarch")).toBeNull();
    expect([of(x, "s2"), of(x, "s3")]).toEqual([20, 15]);
    x.do({ type: "UNDO" });
    expect([of(x, "s2"), of(x, "s3")]).toEqual([20, 20]);
    expect(x.s.past).toHaveLength(0);
  });

  it("commander damage is taken back together with the life it cost", () => {
    const x = new Table({ mode: "off" });
    x.do({ type: "COUNTER_SET", counterId: "life", seatId: "s2", value: 40 });
    x.doAt(5 * SEC, {
      type: "CMD_DAMAGE_ADD",
      targetSeatId: "s2",
      sourceSeatId: "s3",
      sourceIndex: 0,
      delta: 21,
    });
    x.doAt(9 * SEC, life("s4", -2));
    x.doAt(10 * SEC, undo("s2"));
    expect(counterValue(x.g, "cmd", "s2", "s3", 0)).toBe(0);
    expect([of(x, "s2"), of(x, "s4")]).toEqual([40, 18]);
  });

  it("gives the turn and the clock back while nobody has acted", () => {
    const x = new Table({ mode: "bank" });
    x.doAt(0, { type: "START_GAME" });
    x.do({ type: "TOKEN_GIVE", counterId: "monarch", seatId: "s1" });
    x.doAt(10 * SEC, life("s1", -20));
    x.doAt(12 * SEC, life("s3", -4));
    expect(holder(x.g)).toBe("s2");
    expect(tokenHolder(x.g, "monarch")).toBe("s2");
    x.doAt(14 * SEC, undo("s1"));
    expect(x.g.turn).toMatchObject({ activeSeat: "s1", turnNumber: 1 });
    expect(holder(x.g)).toBe("s1");
    expect(tokenHolder(x.g, "monarch")).toBe("s1");
    expect([x.rem("s1"), x.rem("s2")]).toEqual([10 * MIN - 14 * SEC, 10 * MIN]);
    expect(of(x, "s3")).toBe(16);
    x.doAt(20 * SEC, { type: "UNDO" }); // s3's life
    expect(of(x, "s3")).toBe(20);
    expect(x.rem("s1")).toBe(10 * MIN - 20 * SEC);
    x.do({ type: "REDO" });
    expect(of(x, "s3")).toBe(16);
  });

  it("a player who comes back after others acted just plays on; the turn stays", () => {
    const x = new Table({ mode: "bank" });
    x.doAt(0, { type: "START_GAME" });
    x.doAt(10 * SEC, life("s1", -20));
    x.doAt(20 * SEC, { type: "PASS_TURN" });
    x.doAt(25 * SEC, undo("s1"));
    expect(x.g.turn).toMatchObject({ activeSeat: "s3", turnNumber: 3 });
    expect(of(x, "s1")).toBe(20);
    expect([x.rem("s1"), x.rem("s2"), x.rem("s3")]).toEqual([
      10 * MIN - 10 * SEC,
      10 * MIN - 10 * SEC,
      10 * MIN - 5 * SEC,
    ]);
    expect(x.g.log.filter((e) => e.kind === "turn")).toHaveLength(2);
  });

  it("reopens a game that ended since", () => {
    const x = new Table({ mode: "bank" }, { seats: undefined, players: 3 });
    x.doAt(0, { type: "START_GAME" });
    x.doAt(SEC, life("s2", -20));
    x.doAt(5 * SEC, life("s3", -20));
    expect(x.g.status).toBe("ended");
    x.doAt(10 * MIN, undo("s2"));
    expect(x.g.status).toBe("running");
    expect(x.g.result).toBeUndefined();
    expect(x.g.seats.map((s) => s.eliminated)).toEqual([false, false, true]);
    expect(kinds(x)).not.toContain("gameEnd");
    expect(x.rem("s1")).toBe(10 * MIN - 5 * SEC);
  });

  it("a timed-out player comes back flagged, not timed out again", () => {
    const x = new Table({ mode: "bank", bankMs: 10 * SEC });
    x.doAt(0, { type: "START_GAME" });
    x.doAt(10 * SEC, { type: "TIMER_TIMEOUT", seatId: "s1" });
    x.doAt(12 * SEC, life("s4", -1));
    x.doAt(13 * SEC, undo("s1"));
    expect(holder(x.g)).toBe("s1");
    expect(x.timer.clocks.s1!.state).toBe("flagged");
    x.do({ type: "TIMER_TIMEOUT", seatId: "s1" });
    expect(x.g.seats[0]!.eliminated).toBe(false);
  });

  it("no-op for a living seat; after a reload (no history) the seat is revived", () => {
    const x = new Table({ mode: "off" });
    x.do(life("s2", -20));
    const s = x.s;
    x.do(undo("s3"));
    expect(x.s).toBe(s);
    x.s = createSession(x.g);
    x.do(undo("s2"));
    expect(x.g.seats[1]!.eliminated).toBe(false);
    expect(of(x, "s2")).toBe(0);
  });

  it("property: the seat is alive, others' life and tokens are untouched, redo restores all", () => {
    const seat = fc.constantFrom("s1", "s2", "s3", "s4");
    const action = fc.oneof(
      { weight: 2, arbitrary: seat.map((s) => life(s, -20)) },
      {
        weight: 5,
        arbitrary: fc.tuple(seat, fc.integer({ min: -15, max: 8 })).map(([s, d]) => life(s, d)),
      },
      fc.constant({ type: "PASS_TURN" } as const),
      seat.map((seatId) => ({ type: "TIMER_RESPOND", seatId }) as const),
      seat.map((seatId) => ({ type: "TOKEN_GIVE", counterId: "monarch", seatId }) as const),
      fc.constant({ type: "UNDO" } as const),
    );
    let selective = 0;
    fc.assert(
      fc.property(
        fc.array(fc.tuple(action, fc.nat(6000)), { minLength: 5, maxLength: 40 }),
        (steps) => {
          const rng = seededRng(4);
          let now = T0;
          const go = (s: GameSession, a: object) =>
            reduceSession(s, { ...a, now } as GameAction, { rng });
          let s = go(createSession(newGame({ timer: { mode: "bank", bankMs: 600 * MIN } })), {
            type: "START_GAME",
          });
          for (const [a, gap] of steps) {
            now += gap;
            s = go(s, a);
            const dead = s.game.seats.find((x) => x.eliminated);
            if (!dead) continue;
            const u = go(s, undo(dead.id));
            expect(u.game.seats.find((x) => x.id === dead.id)!.eliminated).toBe(false);
            expect(
              u.game.log.filter((e) => e.seatId === dead.id && e.kind === "eliminate").length,
            ).toBeLessThanOrEqual(
              s.game.log.filter((e) => e.seatId === dead.id && e.kind === "eliminate").length,
            );
            for (const other of s.game.seats) {
              if (other.eliminated) continue;
              expect(counterValue(u.game, "life", other.id)).toBe(
                counterValue(s.game, "life", other.id),
              );
            }
            const h = u.game.timer.holder;
            if (h !== null) expect(u.game.seats.find((x) => x.id === h)!.eliminated).toBe(false);
            if (u.future.length > s.future.length) {
              if (u.future.length === s.future.length + 1 && u.past.length > 0) selective++;
              const r = go(u, { type: "REDO" });
              expect(r.game.values).toEqual(s.game.values);
              expect(r.game.log.map((e) => e.id)).toEqual(s.game.log.map((e) => e.id));
              // Undoing on from there still walks back to the start.
              let b = u;
              while (b.past.length > 0) b = go(b, { type: "UNDO" });
              expect(b.game.seats.some((x) => x.eliminated)).toBe(false);
            }
          }
        },
      ),
      { numRuns: 150, seed: 20261224 },
    );
    expect(selective).toBeGreaterThan(100);
  });
});
