/**
 * Which game types play the same game. A custom game type copied from Commander for house rules is
 * still Commander: its decks, commanders and past games belong together. Copies keep the counters
 * of the original (ids included), whatever they are called.
 */
import { primaryCounter, type Preset } from "@/engine";

/** Seats can name commanders when the preset has per-commander or commander-damage counters. */
export function usesCommanders(preset: Preset): boolean {
  return preset.counters.some((c) => c.perCommander || c.scope === "playerVsOpponent");
}

export function gameFamily(preset: Preset): string {
  return `${primaryCounter(preset).id}|${usesCommanders(preset) ? "commander" : ""}`;
}

/**
 * Does something made for `other` belong with `preset`? The same game type, or a custom one and
 * its original (either way round). Two built-in game types are never the same.
 */
export function samePlay(preset: Preset, other: Preset): boolean {
  if (preset.id === other.id) return true;
  if (preset.builtIn && other.builtIn) return false;
  return gameFamily(preset) === gameFamily(other);
}
