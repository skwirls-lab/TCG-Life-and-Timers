// @vitest-environment node
// @req INP-003 @req CTR-003
/** A held button stops short of knocking a player out (or winning the game). */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { getBuiltInPreset } from "@/presets";
import { newGame, T0 } from "../../tests/unit/helpers/engine";
import {
  createGame,
  isDeciding,
  nextHitLoses,
  reduce,
  safeDelta,
  seededRng,
  type Game,
  type GameAction,
} from "./index";

const rng = seededRng(7);
const step = (g: Game, ...actions: GameAction[]) =>
  actions.reduce((acc, a) => reduce(acc, a, { rng }), g);
const set = (g: Game, seatId: string, value: number, counterId = "life") =>
  step(g, { type: "COUNTER_SET", counterId, seatId, value, now: T0 });
const life = (seatId: string) => ({ counterId: "life", seatId });
const cmd = (seatId: string, sourceSeatId: string, sourceIndex = 0) => ({
  counterId: "cmd",
  seatId,
  sourceSeatId,
  sourceIndex,
});

describe("safeDelta", () => {
  it("lets a change through until it would eliminate the seat", () => {
    const g = newGame();
    expect(safeDelta(g, life("s1"), -10)).toBe(-10);
    expect(safeDelta(g, life("s1"), -20)).toBe(-19);
    expect(safeDelta(g, life("s1"), 10)).toBe(10);
    expect(safeDelta(set(g, "s1", 1), life("s1"), -1)).toBe(0);
    expect(isDeciding(set(g, "s1", 1), life("s1"), -1)).toBe(true);
    expect(isDeciding(g, life("s1"), -1)).toBe(false);
    expect(safeDelta(g, { counterId: "poison", seatId: "s1" }, 10)).toBe(9);
  });

  it("covers commander damage and the life it costs", () => {
    const g = newGame({ startOverrides: { life: 40 } });
    expect(safeDelta(g, cmd("s1", "s2"), 25)).toBe(20);
    expect(safeDelta(set(g, "s1", 5), cmd("s1", "s2"), 10)).toBe(4);
    // Damage taken back gives life, and never decides anything.
    const hit = step(g, {
      type: "CMD_DAMAGE_ADD",
      targetSeatId: "s1",
      sourceSeatId: "s2",
      sourceIndex: 0,
      delta: 20,
      now: T0,
    });
    expect(safeDelta(hit, cmd("s1", "s2"), 1)).toBe(0);
    expect(safeDelta(hit, cmd("s1", "s3"), 10)).toBe(10);
    expect(safeDelta(hit, cmd("s1", "s2"), -5)).toBe(-5);
    // Without the life link only the 21 counts.
    const unlinked = step(set(g, "s1", 5), {
      type: "SET_OPTION",
      key: "commanderDamageLifeLoss",
      value: false,
    });
    expect(safeDelta(unlinked, cmd("s1", "s2"), 10)).toBe(10);
  });

  it("stops before a win, a prompt and per-seat limits; keeps to the counter's step", () => {
    const g = newGame({ options: { autoKO: "prompt" }, perSeatThreshold: { s2: { life: 5 } } });
    expect(safeDelta(g, { counterId: "lore", seatId: "s1" }, 25)).toBe(19);
    expect(safeDelta(g, life("s1"), -30)).toBe(-19);
    expect(safeDelta(g, life("s2"), -30)).toBe(-14);
    const ygo = createGame({ preset: getBuiltInPreset("ygo.advanced")! }, rng, T0);
    const lp = { counterId: "ygo.lp", seatId: "s1" };
    expect(safeDelta(ygo, lp, -1000)).toBe(-1000);
    expect(safeDelta(set(ygo, "s1", 1000, "ygo.lp"), lp, -1000)).toBe(-900);
    expect(safeDelta(set(ygo, "s1", 50, "ygo.lp"), lp, -1000)).toBe(0);
    const op = createGame({ preset: getBuiltInPreset("onepiece.standard")! }, rng, T0);
    expect(safeDelta(op, { counterId: "op.life", seatId: "s1" }, -9)).toBe(-5);
  });

  it("holds nothing back without a limit, for seats already out, and for other counters", () => {
    const off = newGame({ options: { autoKO: "off" } });
    expect(safeDelta(off, life("s1"), -50)).toBe(-50);
    const out = set(newGame(), "s1", 0);
    expect(safeDelta(out, life("s1"), -10)).toBe(-10);
    // Revived by hand at 0: already past the limit.
    const revived = step(out, { type: "REVIVE", seatId: "s1", now: T0 });
    expect(safeDelta(revived, life("s1"), -10)).toBe(-10);
    const g = newGame();
    expect(safeDelta(g, { counterId: "storm" }, 5)).toBe(5);
    expect(safeDelta(g, { counterId: "tax", seatId: "s1", sourceIndex: 0 }, 5)).toBe(5);
    expect(safeDelta(g, { counterId: "nope", seatId: "s1" }, 5)).toBe(5);
    expect(safeDelta(g, life("s1"), 0)).toBe(0);
  });

  it("property: the safe part never knocks anyone out, one more step does", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 60 }),
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: -40, max: 40 }),
        fc.boolean(),
        (start, damage, delta, commander) => {
          let g = set(newGame(), "s1", start);
          g = step(g, {
            type: "COUNTER_SET",
            ...cmd("s1", "s2"),
            value: damage,
            now: T0 + 1,
          });
          if (g.seats[0]!.eliminated || delta === 0) return;
          const at = commander ? cmd("s1", "s2") : life("s1");
          const apply = (d: number) =>
            step(g, { type: "COUNTER_ADD", ...at, delta: d, now: T0 + 5000 });
          const safe = safeDelta(g, at, delta);
          expect(Math.abs(safe)).toBeLessThanOrEqual(Math.abs(delta));
          expect(apply(safe).seats[0]!.eliminated).toBe(false);
          if (safe !== delta) {
            expect(apply(safe + Math.sign(delta)).seats[0]!.eliminated).toBe(true);
          }
        },
      ),
      { numRuns: 300, seed: 20261224 },
    );
  });
});

describe("nextHitLoses", () => {
  // @req PRE-010 @req PRE-011
  it("is on at 0 only where 0 is still alive", () => {
    for (const [id, counterId] of [
      ["onepiece.standard", "op.life"],
      ["digimon.standard", "digimon.security"],
      ["sorcery.standard", "sorcery.life"],
    ] as const) {
      const g = createGame({ preset: getBuiltInPreset(id)! }, rng, T0);
      expect(nextHitLoses(g, "s1")).toBe(false);
      expect(nextHitLoses(set(g, "s1", 1, counterId), "s1")).toBe(false);
      const last = set(g, "s1", 0, counterId);
      expect(last.seats[0]!.eliminated).toBe(false);
      expect(nextHitLoses(last, "s1")).toBe(true);
      expect(nextHitLoses(last, "s2")).toBe(false);
      const hit = step(last, { type: "COUNTER_ADD", counterId, seatId: "s1", delta: -1, now: T0 });
      expect(hit.result?.winners).toEqual(["s2"]);
      expect(nextHitLoses(hit, "s1")).toBe(false);
    }
    expect(nextHitLoses(set(newGame(), "s1", 1), "s1")).toBe(false);
    expect(nextHitLoses(newGame(), "zz")).toBe(false);
  });
});
