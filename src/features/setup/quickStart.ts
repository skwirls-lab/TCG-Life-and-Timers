/**
 * "Quick start: same as last game" (GAME-001) is the last game as it was really played: the names,
 * commanders, decks and house rules it had at the end, however it was started. (Its own module:
 * the board starts games too, but never this one.)
 */
import { previousResultOf, type Game, type NewGameConfig } from "@/engine";
import { getAnyPreset } from "@/lib/customPresets";
import { getDb, type TcgDb } from "@/lib/db";
import { isDefaultName } from "@/lib/records/identity";
import { configFromGame, loadLastConfig, type PresetLookup } from "./gameConfig";

/**
 * "Same as last game": the last game's seats and settings as they are now. Seats get the ids a new
 * game hands out (s1…), and everything stored per seat moves along; "Player 2" is no name, so it
 * is numbered again.
 */
export function quickStartConfig(game: Game): NewGameConfig {
  const cfg = configFromGame(game);
  const ids = new Map(game.seats.map((s, i) => [s.id, `s${i + 1}`]));
  const rekey = <T>(map: Record<string, T> | undefined): Record<string, T> =>
    Object.fromEntries(
      Object.entries(map ?? {}).flatMap(([id, v]) => (ids.has(id) ? [[ids.get(id)!, v]] : [])),
    );
  const result = previousResultOf(game);
  const firstOut = result.firstEliminated && ids.get(result.firstEliminated);
  return {
    ...cfg,
    seats: cfg.seats!.map(({ id: _id, name, ...seat }, i) => ({
      ...seat,
      id: `s${i + 1}`,
      ...(name && !isDefaultName(name) ? { name } : {}),
    })),
    perSeatStart: rekey(cfg.perSeatStart),
    perSeatThreshold: rekey(cfg.perSeatThreshold),
    timer: {
      ...cfg.timer,
      ...(cfg.timer?.seatExtraMs ? { seatExtraMs: rekey(cfg.timer.seatExtraMs) } : {}),
    },
    // "Loser / winner of last game goes first" knows who that was.
    ...(game.status === "ended"
      ? {
          previousResult: {
            winners: result.winners.flatMap((id) => ids.get(id) ?? []),
            ...(firstOut ? { firstEliminated: firstOut } : {}),
          },
        }
      : {}),
  };
}

/**
 * The "same as last game" config: from the last game when there is one, else from the config that
 * was stored when it started. The game type is the current version of it (built-in or custom),
 * or the game's own copy when it is gone or no longer fits the table.
 */
export async function loadQuickStart(
  game: Game | null | undefined,
  db: TcgDb = getDb(),
  lookup: PresetLookup = (id) => getAnyPreset(id, db),
): Promise<NewGameConfig | null> {
  if (!game) return loadLastConfig(db, lookup);
  const cfg = quickStartConfig(game);
  const preset = await Promise.resolve(lookup(game.preset.id)).catch(() => undefined);
  const n = game.seats.length;
  return preset && n >= preset.minPlayers && n <= preset.maxPlayers ? { ...cfg, preset } : cfg;
}
