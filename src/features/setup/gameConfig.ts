/**
 * New-game config helpers shared by the launcher, the setup wizard and settings (GAME-001,
 * GAME-016, SET-011). "Quick start: same as last game" is the last game as it was really played:
 * the names, commanders, decks and house rules it had at the end, however it was started. The
 * config a game was started with (stored in Dexie `kv`, without the preset snapshot) only stands
 * in when that game itself can't be read any more.
 */
import { z } from "zod";
import {
  NewGameConfigSchema,
  previousResultOf,
  type Game,
  type NewGameConfig,
  type Preset,
  type SeatInput,
} from "@/engine";
import { getAnyPreset } from "@/lib/customPresets";
import { getDb, type TcgDb } from "@/lib/db";
import { isDefaultName } from "@/lib/records/identity";
import { getBuiltInPreset } from "@/presets";

export const LAST_CONFIG_KEY = "lastGameConfig";

export const StoredGameConfigSchema = NewGameConfigSchema.omit({
  preset: true,
  id: true,
  previousResult: true,
  firstSeatId: true,
}).extend({ presetId: z.string().min(1) });

export type StoredGameConfig = z.infer<typeof StoredGameConfigSchema>;

/** Seat inputs that survive into a new game (names, art, colors, profiles; no ids). */
export function seatInputsOf(seats: readonly SeatInput[]): SeatInput[] {
  return seats.map((s) => {
    const out: SeatInput = {};
    if (s.name !== undefined) out.name = s.name;
    if (s.color !== undefined) out.color = s.color;
    if (s.art !== undefined) out.art = s.art;
    if (s.profileId !== undefined) out.profileId = s.profileId;
    if (s.deckId !== undefined) out.deckId = s.deckId;
    if (s.deckName !== undefined) out.deckName = s.deckName;
    if (s.commanders !== undefined && s.commanders.length > 0) out.commanders = [...s.commanders];
    if (s.contrast) out.contrast = true;
    return out;
  });
}

/** Strip the frozen preset (and per-game ids) for storage. */
export function toStoredConfig(config: NewGameConfig): StoredGameConfig {
  const { preset, id: _id, previousResult: _p, firstSeatId: _f, seats, ...rest } = config;
  const defined = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  return {
    ...defined,
    presetId: preset.id,
    ...(seats ? { seats: seatInputsOf(seats) } : {}),
  } as StoredGameConfig;
}

type ParsedStored = StoredGameConfig;

function parseStored(raw: unknown): ParsedStored | null {
  const parsed = StoredGameConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function withPreset(stored: ParsedStored, preset: Preset | undefined): NewGameConfig | null {
  if (!preset) return null;
  const { presetId: _id, ...rest } = stored;
  const players = rest.players ?? rest.seats?.length ?? preset.defaultPlayers;
  if (players < preset.minPlayers || players > preset.maxPlayers) return null;
  return { ...rest, preset, players } as NewGameConfig;
}

/**
 * Rebuild a config from storage with a synchronous lookup (built-ins by default); null when the
 * preset no longer exists or the row is invalid.
 */
export function fromStoredConfig(
  raw: unknown,
  lookup: (id: string) => Preset | undefined = getBuiltInPreset,
): NewGameConfig | null {
  const stored = parseStored(raw);
  return stored ? withPreset(stored, lookup(stored.presetId)) : null;
}

export type PresetLookup = (id: string) => Preset | undefined | Promise<Preset | undefined>;

/** Async variant: resolves built-in or custom presets (CUS-001) by default. */
export async function fromStoredConfigAsync(
  raw: unknown,
  lookup: PresetLookup = (id) => getAnyPreset(id),
): Promise<NewGameConfig | null> {
  const stored = parseStored(raw);
  if (!stored) return null;
  const preset = await Promise.resolve(lookup(stored.presetId)).catch(() => undefined);
  return withPreset(stored, preset);
}

export async function saveLastConfig(config: NewGameConfig, db: TcgDb = getDb()): Promise<void> {
  await db.kv.put({ key: LAST_CONFIG_KEY, value: toStoredConfig(config) });
}

/** The config the last game was started with; custom presets resolve from the same db. */
export async function loadLastConfig(
  db: TcgDb = getDb(),
  lookup: PresetLookup = (id) => getAnyPreset(id, db),
): Promise<NewGameConfig | null> {
  const row = await db.kv.get(LAST_CONFIG_KEY);
  return row ? fromStoredConfigAsync(row.value, lookup) : null;
}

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

/** Seats of a game as inputs, kept by index (SET-011 "keeping names and art"). */
export function seatsFromGame(game: Pick<Game, "seats">): SeatInput[] {
  return game.seats.map((s) => {
    const out: SeatInput = { id: s.id, name: s.name, color: s.color, contrast: s.contrast };
    if (s.art) out.art = s.art;
    if (s.profileId !== undefined) out.profileId = s.profileId;
    if (s.deckId !== undefined) out.deckId = s.deckId;
    if (s.deckName !== undefined) out.deckName = s.deckName;
    if (s.commanders.length > 0) out.commanders = [...s.commanders];
    if (s.rotationOverride !== undefined) out.rotationOverride = s.rotationOverride;
    return out;
  });
}

/** The game-scope config of an existing game (for structural re-creation and quick start). */
export function configFromGame(game: Game): NewGameConfig {
  return {
    preset: game.preset,
    players: game.seats.length,
    seats: seatsFromGame(game),
    layoutId: game.layoutId,
    options: { ...game.options },
    // `match` is spelled out: without the key a new game would get the game type's own round timer.
    timer: { ...game.timer.config, match: game.timer.config.match },
    startOverrides: { ...game.startOverrides },
    thresholdOverrides: { ...game.thresholdOverrides },
    perSeatStart: { ...game.perSeatStart },
    perSeatThreshold: { ...game.perSeatThreshold },
    enabledCounters: [...game.enabledCounters],
  };
}
