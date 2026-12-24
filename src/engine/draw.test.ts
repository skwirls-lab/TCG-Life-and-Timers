// @vitest-environment node
// @req GAME-014
import { describe, expect, it } from "vitest";
import { newGame, T0 } from "../../tests/unit/helpers/engine";
import { MIN, SEC, Table } from "../../tests/unit/helpers/timer";
import { isDraw, parseGame, reduce, seededRng, type GameAction } from "./index";

const life = (seatId: string, delta: number) =>
  ({ type: "COUNTER_ADD", counterId: "life", seatId, delta }) as const;
const two = { seats: undefined, players: 2 };

describe("draws", () => {
  it("both players down: nobody wins, also when the second follows a moment later", () => {
    const x = new Table({ mode: "off" }, two);
    x.do(life("s1", -20));
    expect(x.g.result).toMatchObject({ winners: ["s2"], reason: "lastStanding" });
    expect(isDraw(x.g)).toBe(false);
    x.doAt(2 * SEC, life("s2", -20));
    expect(x.g.status).toBe("ended");
    expect(x.g.result).toMatchObject({ winners: [], draw: true, endedAt: x.now });
    expect(x.g.result!.eliminated.map((e) => e.seatId)).toEqual(["s1", "s2"]);
    expect(isDraw(x.g)).toBe(true);
    expect(x.g.log.at(-1)).toMatchObject({ kind: "gameEnd", meta: { winners: "", draw: true } });
    // Correcting one of them makes that player the winner; both, and the game goes on.
    x.doAt(4 * SEC, life("s1", 2));
    expect(x.g.result).toMatchObject({ winners: ["s1"] });
    expect(isDraw(x.g)).toBe(false);
    x.doAt(5 * SEC, life("s2", 2));
    expect(x.g.result).toBeUndefined();
    x.do({ type: "UNDO" }, { type: "UNDO" });
    expect(isDraw(x.g)).toBe(true);
    x.do({ type: "UNDO" });
    expect(x.g.result!.winners).toEqual(["s2"]);
  });

  it("both down in one action", () => {
    const x = new Table({ mode: "off" }, { ...two, options: { autoKO: "off" } });
    x.do(life("s1", -20), life("s2", -25));
    expect(x.g.status).toBe("ready");
    x.do({ type: "SET_OPTION", key: "autoKO", value: "auto" });
    expect(isDraw(x.g)).toBe(true);
    x.do({ type: "UNDO" });
    expect(x.g.status).toBe("ready");
  });

  it("DRAW ends the game (agreed, or time was called) and stops the clocks", () => {
    const x = new Table({ mode: "bank", match: { totalMs: 50 * MIN, extraTurns: 3 } });
    x.doAt(0, { type: "START_GAME" });
    x.doAt(MIN, { type: "ELIMINATE", seatId: "s4" });
    x.doAt(2 * MIN, { type: "DRAW" });
    expect(x.g.result).toMatchObject({ winners: [], draw: true, reason: "manual" });
    expect(x.timer.status).toBe("ended");
    const g = x.g;
    x.do({ type: "DRAW" });
    expect(x.g).toBe(g);
    x.doAt(30 * MIN, { type: "UNDO" });
    expect(x.g.status).toBe("running");
    expect(x.rem("s1")).toBe(8 * MIN);
    x.do({ type: "REDO" });
    expect(isDraw(x.g)).toBe(true);
    expect(parseGame(JSON.parse(JSON.stringify(x.g)))).toEqual(x.g);
  });

  it("a finished game can be corrected to a draw or to another winner", () => {
    const x = new Table({ mode: "off" }, two);
    x.do(life("s1", -20));
    const endedAt = x.g.endedAt;
    x.doAt(MIN, { type: "DRAW" });
    expect(x.g.result).toMatchObject({ winners: [], draw: true, endedAt });
    x.doAt(2 * MIN, { type: "END_GAME", winners: ["s1"] });
    expect(x.g.result).toMatchObject({ winners: ["s1"], reason: "manual", endedAt });
    expect(isDraw(x.g)).toBe(false);
    x.do({ type: "UNDO" }, { type: "UNDO" });
    expect(x.g.result).toMatchObject({ winners: ["s2"] });
  });

  it("a solo game that is lost is not a draw", () => {
    const g = newGame({ seats: undefined, players: 1 });
    const out = reduce(g, { ...life("s1", -20), now: T0 } as GameAction, { rng: seededRng(1) });
    expect(out.status).toBe("ended");
    expect(isDraw(out)).toBe(false);
  });
});
