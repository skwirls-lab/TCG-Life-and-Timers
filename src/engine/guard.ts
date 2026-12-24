/**
 * Guards for repeating input: how far a held change may go before it decides something. A resting
 * finger must not knock a player out (or win the game); the deciding change takes its own tap.
 */
import { clamp, enabledDef, getValue, matrixSourceCount, normalizeAddress } from "./counters";
import type { CounterAddress } from "./counters";
import { counterKey } from "./keys";
import { meets, thresholdFor } from "./thresholds";
import type { CounterDefinition, Game, SeatId } from "./types";

/** A threshold that a new value of `addr` would newly meet (elimination, win or their prompts). */
function decides(game: Game, def: CounterDefinition, addr: CounterAddress, to: number): boolean {
  const seatId = addr.seatId;
  if (seatId === undefined) return false;
  const rule = thresholdFor(game, def, seatId);
  if (!rule || (rule.autoApply ?? game.options.autoKO) === "off") return false;
  const key = counterKey(addr.counterId, seatId, addr.sourceSeatId, addr.sourceIndex);
  const from = getValue(game, key);
  const single = def.scope !== "playerVsOpponent" || rule.perSource === true;
  let rest = 0;
  if (!single) {
    for (const src of game.seats) {
      for (let i = 0; i < matrixSourceCount(game, def, seatId, src); i++) {
        const k = counterKey(def.id, seatId, src.id, i);
        if (k !== key) rest += getValue(game, k);
      }
    }
  }
  return !meets(rule, from + rest) && meets(rule, to + rest);
}

/**
 * The part of `delta` a held control may apply to this counter without eliminating the seat or
 * winning the game: `delta` itself, a smaller change of the same sign, or 0. Always a multiple of
 * the counter's step. Covers the linked life loss of commander damage and per-seat or per-game
 * limits. A seat that is already out, or a limit that is already passed (or off), holds nothing
 * back.
 *
 * Hold handler: apply `safeDelta(...)`; when it is not the full delta, stop repeating.
 */
export function safeDelta(
  game: Game,
  address: {
    counterId: string;
    seatId?: SeatId;
    sourceSeatId?: SeatId;
    sourceIndex?: number;
  },
  delta: number,
): number {
  const def = enabledDef(game, address.counterId);
  const addr = def && def.kind === "number" ? normalizeAddress(game, def, address) : undefined;
  if (!def || !addr || !Number.isFinite(delta) || delta === 0) return delta;
  if (game.status === "ended") return delta;
  if (game.seats.find((s) => s.id === addr.seatId)?.eliminated) return delta;

  const from = getValue(
    game,
    counterKey(addr.counterId, addr.seatId, addr.sourceSeatId, addr.sourceIndex),
  );
  const link = def.linkedTo;
  const linked =
    link && (!link.optional || game.options.commanderDamageLifeLoss)
      ? enabledDef(game, link.counterId)
      : undefined;
  const crosses = (d: number): boolean => {
    const to = clamp(def, from + d);
    if (decides(game, def, addr, to)) return true;
    if (!link || !linked || linked.kind !== "number" || linked.scope !== "player") return false;
    const laddr = { counterId: linked.id, seatId: addr.seatId };
    const lfrom = getValue(game, counterKey(laddr.counterId, laddr.seatId));
    return decides(game, linked, laddr, clamp(linked, lfrom + (to - from) * link.factor));
  };
  if (!crosses(delta)) return delta;
  // The largest whole number of steps that decides nothing (monotonic: binary search).
  const sign = Math.sign(delta);
  let lo = 0;
  let hi = Math.ceil(Math.abs(delta) / def.step);
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (crosses(sign * mid * def.step)) hi = mid;
    else lo = mid;
  }
  return lo === 0 ? 0 : sign * lo * def.step;
}

/** True when this change would knock the seat out or win the game (see `safeDelta`). */
export function isDeciding(
  game: Game,
  address: Parameters<typeof safeDelta>[1],
  delta: number,
): boolean {
  return safeDelta(game, address, delta) !== delta;
}
