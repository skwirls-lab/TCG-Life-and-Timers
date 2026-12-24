// @vitest-environment node
// @req LAY-009
/** Players joining and leaving mid-game: clocks, turn order, damage, undo. */
import { describe, expect, it } from "vitest";
import { MIN, SEC, Table } from "../../tests/unit/helpers/timer";
import {
  canAddSeat,
  canRemoveSeat,
  commanderDamageFrom,
  counterValue,
  holder,
  parseGame,
  tokenHolder,
} from "./index";

const start = { type: "START_GAME" } as const;
const pass = { type: "PASS_TURN" } as const;
const remove = (seatId: string) => ({ type: "SEAT_REMOVE", seatId }) as const;
const cmd = (targetSeatId: string, sourceSeatId: string, delta: number) =>
  ({ type: "CMD_DAMAGE_ADD", targetSeatId, sourceSeatId, sourceIndex: 0, delta }) as const;
const order = (x: Table) => {
  const out: string[] = [];
  for (let i = 0; i < 6; i++) {
    out.push(x.g.turn.activeSeat);
    x.do(pass);
  }
  return out;
};

describe("a player joins", () => {
  it("gets start values, a full clock and a place in the turn order", () => {
    const x = new Table({ mode: "bank" });
    x.doAt(0, start);
    x.doAt(MIN, { type: "SEAT_ADD", seat: { name: "Late" }, index: 2 });
    const id = x.g.seats[2]!.id;
    expect(id).toBe("s5");
    expect(x.rem(id)).toBe(10 * MIN);
    // The running clock isn't disturbed.
    x.at(2 * MIN);
    expect(holder(x.g)).toBe("s1");
    expect(x.rem("s1")).toBe(8 * MIN);
    x.do(cmd(id, "s1", 3), cmd("s1", id, 2));
    expect([counterValue(x.g, "life", id), commanderDamageFrom(x.g, "s1", id)]).toEqual([17, 2]);
    expect(order(x)).toEqual(["s1", "s2", "s5", "s3", "s4", "s1"]);
    expect(x.g.turn.round).toBe(2);
  });

  it("undo takes them out again and leaves the clocks alone; redo brings them back", () => {
    const x = new Table({ mode: "bank" });
    x.doAt(0, start);
    x.doAt(MIN, { type: "SEAT_ADD" });
    x.doAt(2 * MIN, { type: "UNDO" });
    expect(x.g.seats).toHaveLength(4);
    expect(x.timer.clocks.s5).toBeUndefined();
    expect(x.rem("s1")).toBe(8 * MIN);
    x.doAt(3 * MIN, { type: "REDO" });
    expect(x.g.seats).toHaveLength(5);
    expect([x.rem("s1"), x.rem("s5")]).toEqual([7 * MIN, 10 * MIN]);
    expect(parseGame(JSON.parse(JSON.stringify(x.g)))).toEqual(x.g);
  });

  it("never gets the id or the default name of somebody else", () => {
    const x = new Table({ mode: "off" }, { seats: undefined, players: 4 });
    x.do(remove("s4"), { type: "SEAT_ADD" });
    expect(x.g.seats.at(-1)).toMatchObject({ id: "s5", name: "Player 4" });
    x.do(remove("s2"), { type: "SEAT_ADD" });
    expect(x.g.seats.map((s) => s.name)).toEqual(["Player 1", "Player 3", "Player 4", "Player 5"]);
    expect(new Set(x.g.eliminations.map((e) => e.seatId))).toEqual(new Set(["s4", "s2"]));
  });

  it("not once the game is over; canAddSeat follows the rules' player limit", () => {
    const x = new Table({ mode: "off" });
    expect(canAddSeat(x.g)).toBe(true);
    expect(canAddSeat({ ...x.g, preset: { ...x.g.preset, maxPlayers: 4 } })).toBe(false);
    x.do({ type: "END_GAME", winners: ["s1"] });
    const g = x.g;
    x.do({ type: "SEAT_ADD" }, remove("s2"));
    expect(x.g).toBe(g);
    expect(canAddSeat(g)).toBe(false);
    expect(canRemoveSeat(g)).toBe(false);
  });
});

describe("a player leaves", () => {
  it("on their own turn: a real new turn starts for the next player", () => {
    const x = new Table({ mode: "perTurn", perTurnMs: MIN });
    x.doAt(0, start);
    x.do({ type: "TOKEN_GIVE", counterId: "monarch", seatId: "s1" });
    x.doAt(20 * SEC, remove("s1"));
    expect(x.g.turn).toMatchObject({
      activeSeat: "s2",
      firstSeat: "s2",
      turnNumber: 2,
      order: ["s2", "s3", "s4"],
    });
    expect(x.g.turn.turnsTaken).toEqual({ s2: 1 });
    expect(tokenHolder(x.g, "monarch")).toBe("s2");
    x.at(30 * SEC);
    expect(holder(x.g)).toBe("s2");
    expect(x.rem("s2")).toBe(50 * SEC);
    expect(order(x)).toEqual(["s2", "s3", "s4", "s2", "s3", "s4"]);
    expect(canRemoveSeat(x.g)).toBe(true);
  });

  it("on somebody else's turn or while responding: the turn stays", () => {
    const x = new Table({ mode: "bank" });
    x.doAt(0, start);
    x.doAt(SEC, { type: "TIMER_RESPOND", seatId: "s3" });
    x.doAt(5 * SEC, remove("s3"));
    expect(x.g.turn).toMatchObject({ activeSeat: "s1", turnNumber: 1 });
    expect(holder(x.g)).toBe("s1");
    x.at(10 * SEC);
    expect(x.rem("s1")).toBe(10 * MIN - 6 * SEC);
    expect(order(x)).toEqual(["s1", "s2", "s4", "s1", "s2", "s4"]);
  });

  it("keeps those their commander killed out, and forgets their damage", () => {
    const x = new Table({ mode: "off" }, { startOverrides: { life: 40 } });
    x.do(cmd("s2", "s1", 21), cmd("s3", "s1", 5));
    expect(x.g.seats[1]!.eliminated).toBe(true);
    x.do(remove("s1"));
    expect(x.g.seats.map((s) => [s.id, s.eliminated])).toEqual([
      ["s2", true],
      ["s3", false],
      ["s4", false],
    ]);
    expect(x.g.status).toBe("ready");
    x.do({ type: "COUNTER_ADD", counterId: "life", seatId: "s3", delta: -1 });
    expect(x.g.seats[0]!.eliminated).toBe(true);
  });

  it("is remembered as they were, for the record", () => {
    const x = new Table({ mode: "off" }, { options: { turnTracking: true } });
    x.do(start, { type: "COUNTER_ADD", counterId: "life", seatId: "s1", delta: -7 });
    x.do(remove("s1"));
    expect(x.g.eliminations[0]).toMatchObject({
      removed: true,
      departed: { index: 0, turnsTaken: 1, seat: { id: "s1", name: "Bethany" } },
    });
    expect(x.g.eliminations[0]!.departed!.values["life|s1||"]).toBe(13);
    expect(parseGame(JSON.parse(JSON.stringify(x.g)))).toEqual(x.g);
  });

  it("undo brings them back with everything, redo takes them out again", () => {
    const x = new Table({ mode: "bank" });
    x.doAt(0, start);
    x.do(cmd("s2", "s1", 6));
    x.doAt(10 * SEC, remove("s1"));
    x.doAt(15 * SEC, { type: "UNDO" });
    expect(x.g.seats.map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4"]);
    expect(commanderDamageFrom(x.g, "s2", "s1")).toBe(6);
    expect(holder(x.g)).toBe("s1");
    expect([x.rem("s1"), x.rem("s2")]).toEqual([10 * MIN - 15 * SEC, 10 * MIN]);
    x.doAt(20 * SEC, { type: "REDO" });
    expect(x.g.seats).toHaveLength(3);
    expect(holder(x.g)).toBe("s2");
  });
});

describe("the first player leaves before START", () => {
  it("the next living player begins turn 1", () => {
    const x = new Table({ mode: "bank" });
    x.do({ type: "CONCEDE", seatId: "s1" });
    x.doAt(SEC, start);
    expect(x.g.turn).toMatchObject({ activeSeat: "s2", turnNumber: 1, turnsTaken: { s2: 1 } });
    expect(holder(x.g)).toBe("s2");
    // Changing the first player during turn 1 moves that turn, it doesn't add one.
    x.do({ type: "SET_FIRST_PLAYER", seatId: "s3" });
    expect(x.g.turn).toMatchObject({ activeSeat: "s3", turnNumber: 1, turnsTaken: { s3: 1 } });
  });
});
