/**
 * Named clocks a table can turn on with one tap (Setup → Options and the game menu):
 *   Casual   25 minutes each (chess clock)
 *   Fast     15 minutes each (chess clock)
 *   Round    one shared 50-minute round, no per-player clock; extra turns once time is called when
 *            the game type defines them (TMR-032)
 * Pure: a named clock is only a patch over the timer config, so everything a player set elsewhere
 * (what happens at 0:00, warnings, blockers) stays as it was.
 */
import type { TimerConfig } from "@/engine";

const MIN = 60_000;

export const QUICK_CLOCK_IDS = ["casual", "fast", "round"] as const;
export type QuickClockId = (typeof QUICK_CLOCK_IDS)[number];
/** What the current config amounts to: a named clock, no clock at all, or something else. */
export type ClockChoice = "off" | QuickClockId | "custom";

export interface QuickClock {
  id: QuickClockId;
  /** "each" = every player's own time; "round" = one clock for the whole table. */
  kind: "each" | "round";
  minutes: number;
}

export const QUICK_CLOCKS: readonly QuickClock[] = [
  { id: "casual", kind: "each", minutes: 25 },
  { id: "fast", kind: "each", minutes: 15 },
  { id: "round", kind: "round", minutes: 50 },
];

const byId = (id: QuickClockId): QuickClock => QUICK_CLOCKS.find((c) => c.id === id)!;

/**
 * The config patch for a named clock, or for no clock at all. `match` and `seatExtraMs` are always
 * part of it: `undefined` means "none" (a game type's own round timer must not come back, and
 * everybody gets the same time).
 *
 * @param gameTypeTimer the game type's own timer defaults (`preset.defaults.timer`): where the
 *   round's extra turns come from.
 */
export function quickClockPatch(
  id: QuickClockId | "off",
  gameTypeTimer?: Pick<TimerConfig, "match">,
): Partial<TimerConfig> {
  if (id === "off") return { mode: "off", match: undefined, seatExtraMs: undefined };
  const clock = byId(id);
  const ms = clock.minutes * MIN;
  if (clock.kind === "round") {
    return {
      mode: "off",
      match: { totalMs: ms, extraTurns: gameTypeTimer?.match?.extraTurns ?? 0 },
      seatExtraMs: undefined,
    };
  }
  return { mode: "bank", bankMs: ms, match: undefined, seatExtraMs: undefined };
}

/** Which choice a config is. Anything with more to it than the named clocks is "custom". */
export function clockChoice(
  config: Pick<TimerConfig, "mode" | "bankMs" | "match" | "seatExtraMs">,
): ClockChoice {
  const extra = Object.values(config.seatExtraMs ?? {}).some((ms) => ms !== 0);
  if (config.mode === "off") {
    if (!config.match) return "off";
    return config.match.totalMs === byId("round").minutes * MIN ? "round" : "custom";
  }
  if (config.mode !== "bank" || config.match || extra) return "custom";
  return (
    QUICK_CLOCKS.find((c) => c.kind === "each" && c.minutes * MIN === config.bankMs)?.id ?? "custom"
  );
}
