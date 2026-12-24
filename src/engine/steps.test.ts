// @vitest-environment node
// @req GAME-015
import { describe, expect, it } from "vitest";
import { SEC, Table } from "../../tests/unit/helpers/timer";
import { redoStep, undoStep } from "./index";

const life = (seatId: string, delta: number) =>
  ({ type: "COUNTER_ADD", counterId: "life", seatId, delta }) as const;

describe("undoStep / redoStep", () => {
  it("names the player, the counter and the whole change", () => {
    const x = new Table({ mode: "off" });
    expect(undoStep(x.s)).toBeNull();
    expect(redoStep(x.s)).toBeNull();
    x.do(life("s4", -1), life("s2", -1), life("s4", -2));
    expect(undoStep(x.s)).toMatchObject({ kind: "counter", name: "JP", delta: -1, to: 19 });
    x.do({ type: "UNDO" });
    expect(redoStep(x.s)).toMatchObject({ kind: "counter", name: "JP", delta: -1 });
    expect(undoStep(x.s)).toMatchObject({
      kind: "counter",
      action: "COUNTER_ADD",
      seatId: "s4",
      name: "Josh",
      counterId: "life",
      counterName: "Life",
      counterKind: "number",
      delta: -3,
    });
    // Commander damage: the damage, not the life it cost.
    x.do({
      type: "CMD_DAMAGE_ADD",
      targetSeatId: "s1",
      sourceSeatId: "s2",
      sourceIndex: 0,
      delta: 5,
    });
    expect(undoStep(x.s)).toMatchObject({ name: "Bethany", counterId: "cmd", delta: 5 });
  });

  it("covers every other kind of step", () => {
    const x = new Table({ mode: "bank" });
    const kind = () => {
      const u = undoStep(x.s);
      return u && [u.kind, u.name];
    };
    x.do({ type: "START_GAME" });
    expect(kind()).toEqual(["turn", "Bethany"]);
    x.doAt(SEC, { type: "PASS_TURN" });
    expect(kind()).toEqual(["turn", "Bethany"]);
    x.do({ type: "TOKEN_GIVE", counterId: "monarch", seatId: "s3" });
    expect(kind()).toEqual(["token", "Conner"]);
    x.do({ type: "TIMER_ADJUST", seatId: "s3", deltaMs: SEC });
    expect(kind()).toEqual(["clock", "Conner"]);
    x.do({ type: "BOOL_TOGGLE", counterId: "flag", seatId: "s1" });
    expect(undoStep(x.s)).toMatchObject({ kind: "counter", counterKind: "boolean", to: 1 });
    x.do({ type: "SET_OPTION", key: "autoRevive", value: false });
    expect(undoStep(x.s)).toEqual({ kind: "other", action: "SET_OPTION" });
    x.do({ type: "LOG_NOTE", kind: "dice", meta: { total: 4 } });
    expect(kind()).toEqual(["note", undefined]);
    x.do({ type: "SEAT_ADD", seat: { name: "Late" } });
    expect(kind()).toEqual(["seat", "Late"]);
    x.do({ type: "SEAT_REMOVE", seatId: "s5" });
    expect(kind()).toEqual(["seat", "Late"]);
    x.doAt(3 * SEC, life("s2", -20));
    expect(kind()).toEqual(["out", "JP"]);
    x.do({ type: "REVIVE", seatId: "s2" });
    expect(kind()).toEqual(["back", "JP"]);
    x.do({ type: "END_GAME", winners: ["s4"] });
    expect(kind()).toEqual(["win", "Josh"]);
    x.do({ type: "DRAW" });
    expect(kind()).toEqual(["draw", undefined]);
    x.do({ type: "RESET_GAME" });
    expect(kind()).toEqual(["reset", undefined]);
    x.do({ type: "UNDO" });
    expect(redoStep(x.s)!.kind).toBe("reset");
  });

  it("after UNDO_ELIMINATION, redo is that elimination", () => {
    const x = new Table({ mode: "off" });
    x.do(life("s2", -20));
    x.doAt(5 * SEC, life("s3", -5));
    x.do({ type: "UNDO_ELIMINATION", seatId: "s2" });
    expect(redoStep(x.s)).toMatchObject({ kind: "out", name: "JP" });
    expect(undoStep(x.s)).toMatchObject({ kind: "counter", name: "Conner", delta: -5 });
  });
});
