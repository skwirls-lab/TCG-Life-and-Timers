// @req GAME-015
import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { seededRng, undoStep, type HistoryStep } from "@/engine";
import { newGame, sessionOf } from "../../tests/unit/helpers/engine";
import { Table } from "../../tests/unit/helpers/timer";
import { configureGameStore, resetGameStore, useGameStore } from "./gameStore";
import { stepLabel, useUndoSteps } from "./undoSteps";

afterEach(() => resetGameStore());

describe("useUndoSteps", () => {
  it("follows the undo buffer", () => {
    configureGameStore({ now: () => 5, rng: seededRng(1) });
    function Probe() {
      const { undo, redo } = useUndoSteps();
      const label = (s: HistoryStep | null) => (s ? stepLabel(s) : "-");
      return <span data-testid="p">{`${label(undo)} | ${label(redo)}`}</span>;
    }
    const { getByTestId } = render(<Probe />);
    expect(getByTestId("p").textContent).toBe("- | -");
    act(() => {
      useGameStore.setState({ session: sessionOf(newGame()) });
      const { dispatch } = useGameStore.getState();
      dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s1", delta: -3 });
      dispatch({ type: "COUNTER_ADD", counterId: "life", seatId: "s2", delta: 2 });
      dispatch({ type: "UNDO" });
    });
    expect(getByTestId("p").textContent).toBe("Bethany −3 life | JP +2 life");
  });
});

describe("stepLabel", () => {
  it("names the player and the change", () => {
    const x = new Table({ mode: "off" });
    const label = () => stepLabel(undoStep(x.s)!);
    x.do({ type: "START_GAME" });
    expect(label()).toBe("game start");
    x.do({ type: "COUNTER_ADD", counterId: "life", seatId: "s4", delta: -3 });
    expect(label()).toBe("Josh −3 life");
    x.do({ type: "COUNTER_ADD", counterId: "storm", delta: 2 });
    expect(label()).toBe("Storm +2");
    x.do({ type: "BOOL_TOGGLE", counterId: "flag", seatId: "s1" });
    expect(label()).toBe("Bethany: supporter");
    x.do({ type: "ENUM_NEXT", counterId: "daynight" });
    expect(label()).toBe("Day/Night");
    x.do({ type: "PASS_TURN" });
    expect(label()).toBe("Bethany passed the turn");
    x.do({ type: "SET_FIRST_PLAYER", seatId: "s2" });
    expect(label()).toBe("first player");
    x.do({ type: "TOKEN_GIVE", counterId: "monarch", seatId: "s2" });
    expect(label()).toBe("Monarch to JP");
    x.do({ type: "TOKEN_CLEAR", counterId: "monarch" });
    expect(label()).toBe("Monarch cleared");
    x.do({ type: "SEAT_ADD", seat: { name: "Late" } });
    expect(label()).toBe("Late joined");
    x.do({ type: "SEAT_REMOVE", seatId: "s5" });
    expect(label()).toBe("Late left");
    x.do({ type: "SEAT_REORDER", order: ["s2", "s1", "s3", "s4"] });
    expect(label()).toBe("seat order");
    x.do({ type: "CONCEDE", seatId: "s2" });
    expect(label()).toBe("JP out");
    x.do({ type: "REVIVE", seatId: "s2" });
    expect(label()).toBe("JP back in");
    x.do({ type: "LOG_NOTE", kind: "coin" });
    expect(label()).toBe("roll");
    x.do({ type: "LOG_NOTE", kind: "note", text: "hi" });
    expect(label()).toBe("note");
    x.do({ type: "SET_OPTION", key: "autoRevive", value: false });
    expect(label()).toBe("settings change");
    x.do({ type: "TIMER_RESET_CLOCKS", config: { mode: "bank" } });
    expect(label()).toBe("clock change");
    x.do({ type: "END_GAME", winners: ["s1"] });
    expect(label()).toBe("Bethany wins");
    x.do({ type: "DRAW" });
    expect(label()).toBe("draw");
    x.do({ type: "RESET_GAME" });
    expect(label()).toBe("game reset");
  });

  it("keeps names with several capitals", () => {
    const step = (counterName: string): HistoryStep => ({
      kind: "counter",
      name: "Yugi",
      counterKind: "number",
      counterName,
      delta: -1000,
    });
    expect(stepLabel(step("Life Points"))).toBe("Yugi −1000 Life Points");
    expect(stepLabel(step("Commander damage"))).toBe("Yugi −1000 commander damage");
  });
});
