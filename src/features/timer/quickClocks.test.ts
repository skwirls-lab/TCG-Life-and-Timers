// @req TMR-001 @req TMR-032 @req GAME-001
import { describe, expect, it } from "vitest";
import { createGame, defaultTimerConfig, seededRng } from "@/engine";
import { getBuiltInPreset, listBuiltInPresets } from "@/presets";
import { QUICK_CLOCKS, QUICK_CLOCK_IDS, clockChoice, quickClockPatch } from "./quickClocks";

const MIN = 60_000;
const commander = getBuiltInPreset("mtg.commander")!;
const pokemon = getBuiltInPreset("pokemon.standard")!;

describe("quick clocks", () => {
  it("lists Casual 25, Fast 15 and Round 50 in that order", () => {
    expect(QUICK_CLOCKS.map((c) => [c.id, c.kind, c.minutes])).toEqual([
      ["casual", "each", 25],
      ["fast", "each", 15],
      ["round", "round", 50],
    ]);
    expect(QUICK_CLOCKS.map((c) => c.id)).toEqual([...QUICK_CLOCK_IDS]);
  });

  it("every named clock is recognised again on every game type", () => {
    for (const preset of listBuiltInPresets()) {
      const base = preset.defaults.timer;
      for (const id of [...QUICK_CLOCK_IDS, "off"] as const)
        expect(clockChoice({ ...base, ...quickClockPatch(id, base) }), `${preset.id} ${id}`).toBe(
          id,
        );
    }
  });

  it("gives each player the time on a chess clock and drops a round timer", () => {
    const t = { ...pokemon.defaults.timer, ...quickClockPatch("fast", pokemon.defaults.timer) };
    expect(t).toMatchObject({ mode: "bank", bankMs: 15 * MIN });
    expect(t.match).toBeUndefined();
    const game = createGame({ preset: pokemon, timer: t }, seededRng(1), 1);
    expect(game.timer.match).toBeUndefined();
    expect(Object.values(game.timer.clocks).map((c) => c.bankMs)).toEqual([15 * MIN, 15 * MIN]);
  });

  it("a round takes its extra turns from the game type", () => {
    expect(quickClockPatch("round", pokemon.defaults.timer).match).toEqual({
      totalMs: 50 * MIN,
      extraTurns: pokemon.defaults.timer.match!.extraTurns,
    });
    expect(quickClockPatch("round", commander.defaults.timer).match).toEqual({
      totalMs: 50 * MIN,
      extraTurns: 0,
    });
    expect(quickClockPatch("round").match?.extraTurns).toBe(0);
  });

  it("keeps the other clock settings and clears per-seat time", () => {
    const cfg = defaultTimerConfig({
      mode: "bank",
      timeoutAction: "grace",
      seatExtraMs: { s1: 5 * MIN },
    });
    const next = { ...cfg, ...quickClockPatch("casual") };
    expect(next.timeoutAction).toBe("grace");
    expect(next.seatExtraMs).toBeUndefined();
  });

  it("calls everything else custom", () => {
    const base = defaultTimerConfig({ mode: "bank", bankMs: 25 * MIN });
    expect(clockChoice(base)).toBe("casual");
    expect(clockChoice({ ...base, bankMs: 20 * MIN })).toBe("custom");
    expect(clockChoice({ ...base, mode: "bankIncrement" })).toBe("custom");
    expect(clockChoice({ ...base, mode: "countup" })).toBe("custom");
    expect(clockChoice({ ...base, match: { totalMs: 50 * MIN, extraTurns: 0 } })).toBe("custom");
    expect(clockChoice({ ...base, seatExtraMs: { s1: MIN } })).toBe("custom");
    expect(clockChoice({ ...base, seatExtraMs: {} })).toBe("casual");
    expect(clockChoice({ ...base, mode: "off" })).toBe("off");
    expect(
      clockChoice({ ...base, mode: "off", match: { totalMs: 40 * MIN, extraTurns: 2 } }),
    ).toBe("custom");
  });
});
