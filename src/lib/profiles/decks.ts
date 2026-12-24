/** A profile's decks for a game type: the ones made for it first, never hiding the others. */
import type { Preset } from "@/engine";
import { getAnyPreset } from "@/lib/customPresets";
import { getDb, type TcgDb } from "@/lib/db";
import { samePlay } from "@/lib/presets/family";
import { listDecks } from "./repo";
import type { Deck } from "./types";

export interface GameDecks {
  /** Decks for this game type (or one it was copied from) and decks for any game. */
  fitting: Deck[];
  other: Deck[];
}

/** Both lists keep the order they come in (recently used first). */
export function splitDecks(
  decks: readonly Deck[],
  preset: Preset,
  presets: ReadonlyMap<string, Preset | undefined>,
): GameDecks {
  const fits = (d: Deck) => {
    if (!d.presetId || d.presetId === preset.id) return true;
    const made = presets.get(d.presetId);
    return made !== undefined && samePlay(preset, made);
  };
  return { fitting: decks.filter(fits), other: decks.filter((d) => !fits(d)) };
}

export async function decksForGame(
  profileId: string,
  preset: Preset,
  db: TcgDb = getDb(),
): Promise<GameDecks> {
  const decks = await listDecks(profileId, undefined, db);
  const ids = new Set(decks.flatMap((d) => d.presetId ?? []));
  const presets = new Map(
    await Promise.all(
      [...ids].map(async (id) => [id, await getAnyPreset(id, db).catch(() => undefined)] as const),
    ),
  );
  return splitDecks(decks, preset, presets);
}
