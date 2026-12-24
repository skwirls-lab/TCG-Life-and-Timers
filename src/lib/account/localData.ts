/**
 * Local account data helpers: snapshot the synced tables in the remote item shape (merge
 * planning), clear them, and remove everything ("Remove my data from this device").
 */
import { clearImageCache, type CacheStorageLike } from "@/lib/art/imageCache";
import { ACTIVE_GAME_KEY, APP_SETTINGS_KEY, getDb, SYNCED_TABLES, type TcgDb } from "@/lib/db";
import { localAdapters, PENDING_ME_KEY, settingsAdapter } from "@/lib/sync/dexieLocal";
import { isDeviceOnlySetting, PRESET_DEFAULTS_PREFIX } from "@/lib/sync/mappers";
import type { SyncItem } from "@/lib/sync/types";
import type { RowIds } from "./localOnly";

export const MERGE_COLLECTIONS = [
  "profiles",
  "decks",
  "presets",
  "setups",
  "records",
  "art",
  "settings",
] as const;
export type MergeCollection = (typeof MERGE_COLLECTIONS)[number];
export type DataSnapshot = Record<MergeCollection, SyncItem[]>;

export function emptySnapshot(): DataSnapshot {
  return {
    profiles: [],
    decks: [],
    presets: [],
    setups: [],
    records: [],
    art: [],
    settings: [],
  };
}

export async function snapshotLocal(db: TcgDb = getDb()): Promise<DataSnapshot> {
  return {
    profiles: await localAdapters.profiles(db).list(),
    decks: await localAdapters.decks(db).list(),
    presets: await localAdapters.presets(db).list(),
    setups: await localAdapters.setups(db).list(),
    records: await localAdapters.records(db).list(),
    art: await localAdapters.art(db).list(),
    settings: await settingsAdapter(db).list(),
  };
}

export interface ClearOptions {
  now?: number;
}

/**
 * Make room for the account's copy ("Keep cloud only"): remove profiles, decks, custom game
 * types, saved setups ("Presets"), synced settings and uploaded-art metadata. Kept: the active
 * game, device-only settings, images that were never uploaded, and game history (it may be the
 * only copy; with history sync it joins the account).
 */
export async function clearLocalAccountData(
  opts: ClearOptions = {},
  db: TcgDb = getDb(),
): Promise<void> {
  await db.transaction(
    "rw",
    [db.profiles, db.decks, db.presets, db.setups, db.settings, db.art, db.kv],
    async () => {
      await db.profiles.clear();
      await db.decks.clear();
      await db.presets.clear();
      await db.setups.clear();
      await db.kv.delete(PENDING_ME_KEY);
      await db.settings.where("key").startsWith(PRESET_DEFAULTS_PREFIX).delete();
      const app = await db.settings.get(APP_SETTINGS_KEY);
      if (app && app.value && typeof app.value === "object") {
        const device = Object.fromEntries(
          Object.entries(app.value).filter(([k]) => isDeviceOnlySetting(k)),
        );
        await db.settings.put({
          key: APP_SETTINGS_KEY,
          value: device,
          updatedAt: opts.now ?? Date.now(),
        });
      }
      const art = await db.art.toArray();
      const synced = art.filter((a) => typeof a.meta?.storagePath === "string").map((a) => a.id);
      if (synced.length) await db.art.bulkDelete(synced);
    },
  );
}

export interface WipeOptions {
  /** Rows to leave in place (the user chose to keep what isn't in their account). */
  keep?: RowIds;
  /** `kv` entries to leave in place. */
  keepKv?: readonly string[];
  /** Service worker caches (null = none; tests). */
  caches?: CacheStorageLike | null;
}

/**
 * Remove everything the user made or did on this device: profiles, decks, custom game types,
 * presets, game history, images, settings, name suggestions and cached card art. Only a game
 * that is still being played stays (AUTH-004); a finished one goes with the history.
 */
export async function wipeLocalData(
  opts: WipeOptions = {},
  db: TcgDb = getDb(),
): Promise<{ gameKept: boolean }> {
  const { gameKept } = await db.transaction("rw", db.tables, async () => {
    for (const table of SYNCED_TABLES) {
      const keep = new Set(opts.keep?.[table] ?? []);
      if (!keep.size) {
        await db.table(table).clear();
        continue;
      }
      const ids = (await db.table(table).toCollection().primaryKeys()) as string[];
      await db.table(table).bulkDelete(ids.filter((id) => !keep.has(id)));
    }
    await db.settings.clear();
    const active = (await db.kv.get(ACTIVE_GAME_KEY))?.value;
    const row = typeof active === "string" ? await db.games.get(active) : undefined;
    const playing = row !== undefined && row.game?.status !== "ended";
    const games = await db.games.toCollection().primaryKeys();
    await db.games.bulkDelete(games.filter((id) => !(playing && id === row.id)));
    const keepKv = new Set([...(opts.keepKv ?? []), ...(playing ? [ACTIVE_GAME_KEY] : [])]);
    const keys = await db.kv.toCollection().primaryKeys();
    await db.kv.bulkDelete(keys.filter((k) => !keepKv.has(k)));
    return { gameKept: playing };
  });
  // Card images are cached by the service worker too; failing to clear those is not fatal.
  await clearImageCache({ db, caches: opts.caches }).catch(() => undefined);
  return { gameKept };
}
