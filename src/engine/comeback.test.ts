// @vitest-environment node
// @req TMR-023 @req CTR-004 @req TOK-001
/** A player knocked out by a miscount who comes back gets their turn, clock and tokens back. */
import { describe, expect, it } from "vitest";
import { MIN, SEC, Table } from "../../tests/unit/helpers/timer";
import { createSession, holder, parseGame, tokenHolder } from "./index";

const life = (seatId: string, delta: number) =>
  ({ type: "COUNTER_ADD", counterId: "life", seatId, delta }) as const;
const give = (counterId: string, seatId: string) =>
  ({ type: "TOKEN_GIVE", counterId, seatId }) as const;

/** s1's turn, 10 s in; s1 then dips to 0. */
function dipped(timer = {}, cfg = {}) {
  const x = new Table({ mode: "bank", ...timer }, cfg);
  x.doAt(0, { type: "START_GAME" });
  x.doAt(10 * SEC, life("s1", -20));
  expect(x.g.turn).toMatchObject({ activeSeat: "s2", turnNumber: 2 });
  expect(holder(x.g)).toBe("s2");
  return x;
}

describe("the active player dips to 0 and is corrected", () => {
  it("gets the turn, turn number and clock back; the next player is not charged", () => {
    const x = dipped();
    x.doAt(15 * SEC, life("s1", 5));
    expect(x.g.turn).toMatchObject({ activeSeat: "s1", turnNumber: 1, round: 1 });
    expect(x.g.turn.turnsTaken).toEqual({ s1: 1 });
    expect(holder(x.g)).toBe("s1");
    expect(x.rem("s1")).toBe(10 * MIN - 15 * SEC);
    expect(x.rem("s2")).toBe(10 * MIN);
    // The turn never changed, so the log says so too.
    expect(x.g.log.map((e) => e.kind)).toEqual([
      "firstPlayer",
      "start",
      "counter",
      "eliminate",
      "counter",
      "revive",
    ]);
    // …and the game goes on as if nothing had happened.
    x.doAt(20 * SEC, { type: "PASS_TURN" });
    expect(x.g.turn).toMatchObject({ activeSeat: "s2", turnNumber: 2 });
    expect(x.g.log.at(-1)!.meta).toMatchObject({ from: "s1", timeUsedMs: 20 * SEC });
  });

  it("works after a reload in between", () => {
    const x = dipped();
    x.s = createSession(parseGame(JSON.parse(JSON.stringify(x.g))));
    x.doAt(12 * SEC, life("s1", 1));
    expect(x.g.turn).toMatchObject({ activeSeat: "s1", turnNumber: 1 });
    expect(x.rem("s2")).toBe(10 * MIN);
  });

  it("manual revive does the same, with turn tracking and no clocks", () => {
    const x = new Table({ mode: "off" }, { options: { turnTracking: true } });
    x.doAt(0, { type: "START_GAME" }, { type: "BOOL_TOGGLE", counterId: "flag", seatId: "s1" });
    x.doAt(SEC, { type: "CONCEDE", seatId: "s1" });
    expect(x.g.turn.activeSeat).toBe("s2");
    expect(x.g.values["flag|s1||"]).toBe(0);
    x.doAt(3 * SEC, { type: "REVIVE", seatId: "s1" });
    expect(x.g.turn).toMatchObject({ activeSeat: "s1", turnNumber: 1 });
    // The per-turn reminders come back too.
    expect(x.g.values["flag|s1||"]).toBe(1);
  });

  it("other players' life changes in between don't matter; a pause doesn't either", () => {
    const x = dipped();
    x.doAt(12 * SEC, life("s3", -4), { type: "TIMER_PAUSE", reason: "user" });
    x.doAt(5 * MIN, { type: "TIMER_RESUME" });
    x.doAt(5 * MIN + SEC, life("s1", 3));
    expect(x.g.turn).toMatchObject({ activeSeat: "s1", turnNumber: 1 });
    // 10 s before, 2 s until the pause, 1 s after it.
    expect(x.rem("s1")).toBe(10 * MIN - 13 * SEC);
    expect(x.rem("s2")).toBe(10 * MIN);
    const y = dipped();
    y.doAt(12 * SEC, { type: "TIMER_PAUSE", reason: "user" }, life("s1", 3));
    expect(y.timer).toMatchObject({ status: "paused", pausedReason: "user", holder: "s1" });
    expect(y.rem("s1")).toBe(10 * MIN - 12 * SEC);
  });

  it("the turn stays with the next player once somebody passed, responded or a minute went by", () => {
    const passed = dipped();
    passed.doAt(12 * SEC, { type: "PASS_TURN" });
    passed.doAt(14 * SEC, life("s1", 3));
    expect(passed.g.seats[0]!.eliminated).toBe(false);
    expect(passed.g.turn).toMatchObject({ activeSeat: "s3", turnNumber: 3 });
    const responded = dipped();
    responded.doAt(12 * SEC, { type: "TIMER_RESPOND", seatId: "s4" });
    responded.doAt(14 * SEC, life("s1", 3));
    expect(responded.g.turn.activeSeat).toBe("s2");
    expect(holder(responded.g)).toBe("s4");
    const late = dipped();
    late.doAt(71 * SEC, life("s1", 3));
    expect(late.g.turn).toMatchObject({ activeSeat: "s2", turnNumber: 2 });
    expect(late.rem("s2")).toBe(10 * MIN - 61 * SEC);
    expect(late.g.eliminations).toEqual([]);
  });

  it("coming back never times the player out", () => {
    const x = dipped({ bankMs: 12 * SEC });
    x.doAt(20 * SEC, life("s1", 5));
    expect(x.g.seats[0]!.eliminated).toBe(false);
    expect(x.g.turn.activeSeat).toBe("s1");
    // 2 s were left at the elimination; the 10 s since are on the record, not off the clock.
    expect(x.rem("s1")).toBe(2 * SEC);
    expect(x.used("s1")).toBe(20 * SEC);
    expect(x.rem("s2")).toBe(12 * SEC);
  });

  it("the round timer keeps real time, responses and per-turn clocks come back as they were", () => {
    const x = dipped({ match: { totalMs: 50 * MIN, extraTurns: 3 } });
    x.doAt(30 * SEC, life("s1", 5));
    expect(x.timer.match!.remainingMs).toBe(50 * MIN - 30 * SEC);
    const r = new Table({ mode: "perTurn", perTurnMs: MIN });
    r.doAt(0, { type: "START_GAME" });
    r.doAt(5 * SEC, { type: "TIMER_RESPOND", seatId: "s3" });
    r.doAt(8 * SEC, life("s1", -20));
    expect(r.timer.responseStack).toEqual(["s3"]);
    r.doAt(10 * SEC, life("s1", 4));
    expect(r.g.turn.activeSeat).toBe("s1");
    expect(holder(r.g)).toBe("s3");
    expect(r.rem("s1")).toBe(55 * SEC);
    expect(r.rem("s3")).toBe(55 * SEC);
  });
});

describe("Monarch and Initiative when their holder leaves the game (TOK-001)", () => {
  const tokens = { enabledCounters: ["life", "monarch", "init", "flag"] };

  it("pass to the active player, or to the next player when the holder was active", () => {
    const x = new Table({ mode: "bank" }, tokens);
    x.doAt(0, { type: "START_GAME" }, { type: "PASS_TURN" }); // s2's turn
    x.doAt(SEC, give("monarch", "s4"));
    x.doAt(2 * SEC, give("init", "s2"));
    const steps = x.s.past.length;
    x.doAt(3 * SEC, { type: "CONCEDE", seatId: "s4" });
    expect(tokenHolder(x.g, "monarch")).toBe("s2");
    expect(tokenHolder(x.g, "init")).toBe("s2");
    x.doAt(4 * SEC, life("s2", -20));
    expect(x.g.turn.activeSeat).toBe("s3");
    expect(tokenHolder(x.g, "monarch")).toBe("s3");
    expect(tokenHolder(x.g, "init")).toBe("s3");
    // Logged with the elimination, in the same undo step.
    const out = x.g.log.findLast((e) => e.kind === "eliminate")!;
    expect(x.g.log.filter((e) => e.linkedTo === out.id).map((e) => e.counterId)).toEqual([
      "monarch",
      "init",
    ]);
    expect(x.s.past).toHaveLength(steps + 2);
    x.do({ type: "UNDO" });
    expect(tokenHolder(x.g, "monarch")).toBe("s2");
    x.do({ type: "UNDO" });
    expect(tokenHolder(x.g, "monarch")).toBe("s4");
    x.do({ type: "REDO" }, { type: "REDO" });
    expect(tokenHolder(x.g, "monarch")).toBe("s3");
  });

  it("without turn tracking they go to the next living player in turn order", () => {
    const x = new Table({ mode: "off" }, tokens);
    x.do(give("monarch", "s2"), { type: "ELIMINATE", seatId: "s3" });
    expect(tokenHolder(x.g, "monarch")).toBe("s2");
    x.do({ type: "ELIMINATE", seatId: "s2" });
    expect(tokenHolder(x.g, "monarch")).toBe("s4");
    expect(tokenHolder(x.g, "init")).toBeNull();
    // The last elimination ends the game: nothing moves any more.
    x.do({ type: "ELIMINATE", seatId: "s4" });
    expect(x.g.status).toBe("ended");
    expect(tokenHolder(x.g, "monarch")).toBe("s4");
  });

  it("return with a corrected life total, unless they changed hands again", () => {
    const x = new Table({ mode: "bank" }, tokens);
    x.doAt(0, { type: "START_GAME" });
    x.do(give("monarch", "s3"), give("init", "s3"), life("s3", -20));
    expect(tokenHolder(x.g, "monarch")).toBe("s1");
    x.doAt(2 * SEC, give("init", "s2"));
    x.doAt(5 * SEC, life("s3", 1));
    expect(tokenHolder(x.g, "monarch")).toBe("s3");
    expect(tokenHolder(x.g, "init")).toBe("s2");
    expect(x.g.turn).toMatchObject({ activeSeat: "s1", turnNumber: 1 });
  });
});
