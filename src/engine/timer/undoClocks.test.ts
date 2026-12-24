// @vitest-environment node
// @req GAME-015 @req TMR-004 @req TMR-044 @req HIST-013
/** What an undo / redo does to the clocks: who pays for the time since (see undo.ts). */
import { describe, expect, it } from "vitest";
import { MIN, SEC, Table } from "../../../tests/unit/helpers/timer";
import { canRedo, holder, nextSignificantEvent } from "../index";

const life = (seatId: string, delta: number) =>
  ({ type: "COUNTER_ADD", counterId: "life", seatId, delta }) as const;
const pass = { type: "PASS_TURN" } as const;
const undo = { type: "UNDO" } as const;
const redo = { type: "REDO" } as const;
const start = { type: "START_GAME" } as const;

describe("undo and the clocks", () => {
  it("a life change taken back in the same turn leaves the running clock alone, however old", () => {
    const x = new Table({ mode: "bank" });
    x.doAt(0, start);
    x.doAt(MIN, life("s3", -3));
    x.doAt(6 * MIN, undo);
    expect(x.rem("s1")).toBe(4 * MIN);
    x.doAt(7 * MIN, redo);
    expect(x.rem("s1")).toBe(3 * MIN);
  });

  it("one recent pass: the time since is the passer's; no increment is kept", () => {
    const x = new Table({ mode: "bankIncrement", incrementMs: 15 * SEC });
    x.doAt(0, start);
    x.doAt(30 * SEC, pass);
    x.doAt(33 * SEC, life("s4", -1));
    x.doAt(35 * SEC, { type: "UNDO_TO", eventId: x.g.log.find((e) => e.kind === "turn")!.id });
    expect(holder(x.g)).toBe("s1");
    expect(x.rem("s1")).toBe(10 * MIN - 35 * SEC);
    expect(x.rem("s2")).toBe(10 * MIN);
  });

  it("an old pass: the clocks go back to that moment and nobody is charged", () => {
    const x = new Table({ mode: "bank" });
    x.doAt(0, start);
    x.doAt(30 * SEC, pass);
    x.doAt(5 * MIN, undo);
    expect(x.g.turn.activeSeat).toBe("s1");
    expect(x.rem("s1")).toBe(10 * MIN - 30 * SEC);
    x.at(5 * MIN + 10 * SEC);
    expect(x.rem("s1")).toBe(10 * MIN - 40 * SEC);
    expect(x.rem("s2")).toBe(10 * MIN);
  });

  it("'undo to here' over several turns restores the clocks of that moment", () => {
    const x = new Table({ mode: "bank", bankMs: 20 * MIN });
    x.doAt(0, start);
    x.doAt(MIN, life("s1", -3));
    const target = x.g.log.at(-1)!.id;
    for (let i = 0; i < 5; i++) x.doAt((2 + 5 * i) * MIN, pass);
    x.do({ type: "UNDO_TO", eventId: target });
    expect(x.g.turn).toMatchObject({ activeSeat: "s1", turnNumber: 1 });
    expect(["s1", "s2", "s3", "s4"].map((id) => x.rem(id) / MIN)).toEqual([19, 20, 20, 20]);
    expect(x.g.seats.some((s) => s.eliminated)).toBe(false);
    // Step by step: the last step is a life change within turn 1, which leaves the clock of
    // that turn (2 min used) alone.
    const y = new Table({ mode: "bank", bankMs: 20 * MIN });
    y.doAt(0, start);
    y.doAt(MIN, life("s1", -3));
    for (let i = 0; i < 5; i++) y.doAt((2 + 5 * i) * MIN, pass);
    for (let i = 0; i < 6; i++) y.do(undo);
    expect(y.rem("s1")).toBe(18 * MIN);
    expect(y.rem("s2")).toBe(20 * MIN);
    // …and redo walks all the way back to the clocks before the undo.
    while (canRedo(y.s)) y.do(redo);
    expect(["s1", "s2", "s3", "s4"].map((id) => y.rem(id) / MIN)).toEqual([13, 15, 15, 15]);
  });

  it("time after the game ended, or on idle clocks, is never charged", () => {
    const x = new Table({ mode: "bank", bankMs: 20 * MIN }, { seats: undefined, players: 2 });
    x.doAt(0, start);
    x.doAt(MIN, life("s2", -20));
    expect(x.g.status).toBe("ended");
    x.doAt(26 * MIN, undo);
    expect(x.g.status).toBe("running");
    expect([x.rem("s1"), x.rem("s2")]).toEqual([19 * MIN, 20 * MIN]);
    expect(nextSignificantEvent(x.g, x.now)!.at).toBeGreaterThan(x.now);
    const y = new Table({ mode: "bank" });
    y.doAt(0, start);
    y.doAt(MIN, { type: "TIMER_RESET_CLOCKS" });
    y.doAt(30 * MIN, undo);
    expect(y.rem("s1")).toBe(9 * MIN);
    // A game reset taken back half an hour later: the same.
    const z = new Table({ mode: "bank" });
    z.doAt(0, start);
    z.doAt(MIN, { type: "RESET_GAME" });
    z.doAt(30 * MIN, start);
    z.doAt(40 * MIN, undo, undo);
    expect(z.rem("s1")).toBe(9 * MIN);
  });

  it("an undo never times anybody out", () => {
    // 5 s left when s1 passes; the undo comes 20 s later.
    const x = new Table({ mode: "bank", bankMs: MIN });
    x.doAt(0, start);
    x.doAt(55 * SEC, pass);
    x.doAt(75 * SEC, undo);
    expect(x.rem("s1")).toBe(5 * SEC);
    expect(x.timer.clocks.s1!.state).toBe("normal");
    // Undoing the timeout itself: the player is back at 0:00 and keeps playing on a flag.
    const y = new Table({ mode: "bank", bankMs: MIN });
    y.doAt(0, start);
    y.doAt(MIN, { type: "TIMER_TIMEOUT", seatId: "s1" });
    y.doAt(62 * SEC, undo);
    expect(y.g.seats[0]!.eliminated).toBe(false);
    expect(y.timer.clocks.s1!.state).toBe("flagged");
    y.doAt(63 * SEC, { type: "TIMER_TIMEOUT", seatId: "s1" });
    expect(y.g.seats[0]!.eliminated).toBe(false);
    // Undoing added time that kept them alive.
    const z = new Table({ mode: "bank", bankMs: MIN });
    z.doAt(0, start);
    z.doAt(50 * SEC, { type: "TIMER_ADJUST", seatId: "s1", deltaMs: MIN });
    z.doAt(90 * SEC, undo);
    expect(z.rem("s1")).toBe(10 * SEC);
  });

  it("undoing a time adjustment keeps the time played since", () => {
    const x = new Table({ mode: "bank" });
    x.doAt(0, start);
    x.doAt(MIN, { type: "TIMER_ADJUST", seatId: "s2", deltaMs: MIN });
    x.doAt(4 * MIN, undo);
    expect([x.rem("s1"), x.rem("s2")]).toEqual([6 * MIN, 10 * MIN]);
  });

  it("overtime and other automatic clock changes are not undo steps and survive an undo", () => {
    const x = new Table({ mode: "bank", bankMs: MIN, timeoutAction: "grace", graceMs: MIN });
    x.doAt(0, start);
    x.doAt(30 * SEC, life("s2", -4));
    const steps = x.s.past.length;
    x.doAt(MIN, { type: "TIMER_TIMEOUT", seatId: "s1" });
    expect(x.timer.clocks.s1!.state).toBe("overtime");
    expect(x.s.past).toHaveLength(steps);
    x.doAt(70 * SEC, undo); // the life change, not the overtime
    expect(x.g.log.some((e) => e.kind === "counter")).toBe(false);
    expect(x.timer.clocks.s1!.state).toBe("overtime");
    expect(x.shown("s1")).toBe(50 * SEC);
    // A redo survives an automatic change too.
    x.doAt(75 * SEC, redo);
    expect(x.g.log.some((e) => e.kind === "counter")).toBe(true);
    // The grace period ending knocks the player out: that is a step.
    x.doAt(2 * MIN, { type: "TIMER_TIMEOUT", seatId: "s1" });
    expect(x.g.seats[0]!.eliminated).toBe(true);
    x.do(undo);
    expect(x.g.seats[0]!.eliminated).toBe(false);
    expect(x.timer.clocks.s1!.state).toBe("flagged");
  });

  it("the round timer never goes back; the extra turns do", () => {
    const x = new Table({ mode: "off", match: { totalMs: 5 * MIN, extraTurns: 3 } });
    x.doAt(0, start);
    x.doAt(MIN, pass);
    x.doAt(4 * MIN, undo);
    expect(x.timer.match!.remainingMs).toBe(MIN);
    x.doAt(6 * MIN, pass);
    expect(x.timer.match).toMatchObject({ remainingMs: 0, extraTurnsRemaining: 2 });
    x.doAt(8 * MIN, undo);
    expect(x.timer.match).toMatchObject({ remainingMs: 0, extraTurnsRemaining: 3 });
    // "Time" was called while an undone pass was current: the entry is kept.
    expect(x.g.log.filter((e) => e.meta?.action === "matchEnd")).toHaveLength(1);
  });
});

describe("a round timer on its own (TMR-032)", () => {
  it("only a manual pause stops it", () => {
    const x = new Table({ mode: "off", match: { totalMs: 50 * MIN, extraTurns: 3 } });
    x.doAt(0, start);
    for (const reason of ["menu", "background", "setup"] as const) {
      const g = x.g;
      x.doAt(MIN, { type: "TIMER_PAUSE", reason });
      expect(x.g).toBe(g);
    }
    x.doAt(10 * MIN, { type: "TIMER_PAUSE", reason: "user" });
    expect(x.timer.status).toBe("paused");
    x.doAt(20 * MIN, { type: "TIMER_RESUME" });
    x.doAt(21 * MIN, pass);
    expect(x.timer.match!.remainingMs).toBe(39 * MIN);
    // With player clocks, menus still pause everything.
    const y = new Table({ mode: "bank", match: { totalMs: 50 * MIN, extraTurns: 3 } });
    y.doAt(0, start);
    y.doAt(MIN, { type: "TIMER_PAUSE", reason: "menu" });
    expect(y.timer.status).toBe("paused");
  });

  it("extra turns turn on turn tracking, so they can count down", () => {
    const match = { totalMs: 50 * MIN, extraTurns: 2 };
    const x = new Table({ mode: "off", match }, { options: { turnTracking: false } });
    expect(x.g.options.turnTracking).toBe(true);
    x.doAt(0, start);
    x.doAt(51 * MIN, pass);
    x.doAt(52 * MIN, pass);
    expect(x.timer.match!.extraTurnsRemaining).toBe(0);
    expect(
      new Table({ mode: "off", match: { ...match, extraTurns: 0 } }).g.options.turnTracking,
    ).toBe(false);
    const y = new Table({ mode: "off" });
    y.do({ type: "TIMER_SET_CONFIG", config: { match } });
    expect(y.g.options.turnTracking).toBe(true);
    const z = new Table({ mode: "off" });
    z.do({ type: "TIMER_RESET_CLOCKS", config: { match } });
    expect(z.g.options.turnTracking).toBe(true);
    z.do({ type: "SET_OPTION", key: "turnTracking", value: false }, { type: "RESET_GAME" });
    expect(z.g.options.turnTracking).toBe(true);
  });
});
