/**
 * "Restore from a backup": puts an "Export my data" file (./export.ts) back on a device. Also
 * reads a games-only export from Past games.
 *
 * - Every row is checked; rows that don't fit are counted and left out.
 * - Nothing here is lost: a row that isn't on the device is added, one that is there only gives way
 *   to a newer version in the file.
 * - Nothing is doubled: a profile with the name of one that is here is that person (HIST-033), so
 *   its decks, presets and games move over to the profile on the device.
 * - Restoring brings back what was deleted: such a row counts as changed now, or the other devices
 *   (and the account) would delete it again. A game deleted from the account can't return under its
 *   old id (firestore.rules), so it gets a new one.
 * - The free limits don't apply: everything comes back, and the usual rules for being over a limit
 *   follow (all of it stays usable; adding more asks for Pro).
 */
import { z } from "zod";
import { ArtRefSchema } from "@/engine";
import { validateCustomPreset, isCustomPresetId } from "@/lib/customPresets";
import {
  APP_SETTINGS_KEY,
  deletionPrefix,
  getDb,
  normalizeName,
  presetDefaultsKey,
  type StoredDeck,
  type StoredPreset,
  type StoredProfile,
  type StoredRecord,
  type StoredSetting,
  type StoredSetup,
  type TcgDb,
} from "@/lib/db";
import { cleanName } from "@/lib/profiles/repo";
import { DECK_SCHEMA_VERSION, PROFILE_SCHEMA_VERSION } from "@/lib/profiles/types";
import { parseRecord, RECORDS_EXPORT_FORMAT } from "@/lib/records/exportImport";
import { enforceCap } from "@/lib/records/repo";
import type { GameRecord } from "@/lib/records/types";
import { fromSetupRow } from "@/lib/setups/repo";
import { SAVED_SETUP_SCHEMA_VERSION } from "@/lib/setups/types";
import { dexieKv } from "@/lib/sync/dexieLocal";
import { readShadows } from "@/lib/sync/engine";
import { jsonEqual } from "@/lib/sync/json";
import { PresetDefaultsSchema } from "@/state/presetDefaults";
import { defaultAppSettings, mergeSettings } from "@/state/settingsStore";
import { EXPORT_FORMAT, EXPORT_VERSION } from "./export";

export const RESTORE_TABLES = ["profiles", "decks", "presets", "setups", "records"] as const;
export type RestoreTable = (typeof RESTORE_TABLES)[number];

interface Rows {
  profiles: StoredProfile[];
  decks: StoredDeck[];
  presets: StoredPreset[];
  setups: StoredSetup[];
  records: StoredRecord[];
  settings: StoredSetting[];
}

export interface Backup extends Rows {
  /** When the file was made (epoch ms), if it says so. */
  exportedAt: number | null;
  /** Entries left out because they aren't valid. */
  invalid: number;
  /** Uploaded images the file names but doesn't hold. */
  images: number;
}

export type BackupParse =
  { ok: true; backup: Backup } | { ok: false; error: "json" | "format" | "version" | "empty" };

// ---------------------------------------------------------------------------------------------
// Reading the file
// ---------------------------------------------------------------------------------------------

const id = z.string().regex(/^[A-Za-z0-9_.:-]{1,100}$/);
const time = z.number().int().min(0).max(8_640_000_000_000_000);
const color = z.string().regex(/^#[0-9a-fA-F]{3,8}$/);

const profileRow = z.object({
  id,
  name: z.string().min(1).max(200),
  color: color.catch("#60a5fa"),
  contrast: z.boolean().catch(false),
  art: ArtRefSchema.optional().catch(undefined),
  isMe: z.boolean().optional().catch(undefined),
  lastUsedAt: time.optional().catch(undefined),
  updatedAt: time.catch(0),
});

const deckRow = z.object({
  id,
  profileId: id,
  name: z.string().min(1).max(200),
  presetId: id.optional().catch(undefined),
  commanders: z.array(z.string().max(120)).max(2).catch([]),
  art: ArtRefSchema.optional().catch(undefined),
  colorIdentity: z
    .string()
    .regex(/^[WUBRG]{0,5}$/)
    .optional()
    .catch(undefined),
  lastUsedAt: time.optional().catch(undefined),
  updatedAt: time.catch(0),
});

const presetRow = z.object({ id, preset: z.unknown(), updatedAt: time.catch(0) });
const settingRow = z.object({
  key: z.string().min(1).max(200),
  value: z.unknown(),
  updatedAt: time.catch(0),
});

const defined = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

function readProfile(row: unknown): StoredProfile | null {
  const p = profileRow.safeParse(row);
  const name = p.success ? cleanName(p.data.name) : "";
  if (!p.success || !name) return null;
  return {
    ...defined(p.data),
    name,
    normalizedName: normalizeName(name),
    schemaVersion: PROFILE_SCHEMA_VERSION,
  };
}

function readDeck(row: unknown): StoredDeck | null {
  const d = deckRow.safeParse(row);
  const name = d.success ? cleanName(d.data.name) : "";
  if (!d.success || !name) return null;
  const commanders = d.data.commanders.map((c) => c.trim()).filter(Boolean);
  return { ...defined(d.data), name, commanders, schemaVersion: DECK_SCHEMA_VERSION };
}

function readPreset(row: unknown): StoredPreset | null {
  const r = presetRow.safeParse(row);
  if (!r.success || !isCustomPresetId(r.data.id)) return null;
  const preset = validateCustomPreset(r.data.preset);
  if (!preset.ok || preset.preset.id !== r.data.id) return null;
  return {
    id: r.data.id,
    preset: { ...preset.preset, builtIn: false },
    updatedAt: r.data.updatedAt,
    schemaVersion: 1,
  };
}

function readSetup(row: unknown): StoredSetup | null {
  if (typeof row !== "object" || row === null) return null;
  const setup = fromSetupRow(row as StoredSetup);
  if (!setup || !id.safeParse(setup.id).success) return null;
  return { ...setup, schemaVersion: SAVED_SETUP_SCHEMA_VERSION };
}

/** App settings and the per-game-type defaults; other keys belong to a device. */
function readSetting(row: unknown): StoredSetting | null {
  const r = settingRow.safeParse(row);
  if (!r.success) return null;
  const { key, value, updatedAt } = r.data;
  if (key === APP_SETTINGS_KEY)
    return typeof value === "object" && value !== null
      ? { key, value: mergeSettings(value), updatedAt }
      : null;
  if (!key.startsWith(presetDefaultsKey(""))) return null;
  const parsed = PresetDefaultsSchema.safeParse(value);
  return parsed.success ? { key, value: parsed.data, updatedAt } : null;
}

const asRow = (r: GameRecord) => r as unknown as StoredRecord;

/** Check a backup file. Nothing is stored yet. */
export function parseBackup(text: string): BackupParse {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "json" };
  }
  if (typeof data !== "object" || data === null) return { ok: false, error: "format" };
  const file = data as Record<string, unknown>;
  if (file.format !== EXPORT_FORMAT && file.format !== RECORDS_EXPORT_FORMAT)
    return { ok: false, error: "format" };
  if (typeof file.version === "number" && file.version > EXPORT_VERSION)
    return { ok: false, error: "version" };

  let invalid = 0;
  const read = <T>(list: unknown, one: (row: unknown) => T | null, key: (row: T) => string) => {
    const out = new Map<string, T>();
    for (const row of Array.isArray(list) ? (list as unknown[]) : []) {
      const ok = one(row);
      if (ok && !out.has(key(ok))) out.set(key(ok), ok);
      else invalid++;
    }
    return [...out.values()];
  };
  const byId = (r: { id: string }) => r.id;
  const at = Date.parse(typeof file.exportedAt === "string" ? file.exportedAt : "");
  const settings = (Array.isArray(file.settings) ? (file.settings as unknown[]) : [])
    .map(readSetting)
    .filter((s): s is StoredSetting => s !== null);
  const backup: Backup = {
    exportedAt: Number.isFinite(at) ? at : null,
    profiles: read(file.profiles, readProfile, byId),
    decks: read(file.decks, readDeck, byId),
    presets: read(file.presets, readPreset, byId),
    setups: read(file.setups, readSetup, byId),
    records: read(
      file.records,
      (row) => {
        const r = parseRecord(row);
        return r && asRow(r);
      },
      byId,
    ),
    settings: [...new Map(settings.map((s) => [s.key, s])).values()],
    invalid,
    images: (Array.isArray(file.art) ? (file.art as unknown[]) : []).filter(
      (a) => (a as { meta?: { source?: unknown } } | null)?.meta?.source !== "scryfall",
    ).length,
  };
  const empty = RESTORE_TABLES.every((t) => backup[t].length === 0) && !settings.length;
  return empty ? { ok: false, error: "empty" } : { ok: true, backup };
}

// ---------------------------------------------------------------------------------------------
// Merging
// ---------------------------------------------------------------------------------------------

export interface RestoreCount {
  /** In the file. */
  total: number;
  /** Not on this device yet. */
  added: number;
  /** Here, but older than in the file. */
  updated: number;
}

export interface RestorePlan {
  put: Rows;
  counts: Record<RestoreTable, RestoreCount>;
  settings: boolean;
  /** Anything to do at all? */
  changes: boolean;
}

export interface RestoreOptions {
  db?: TcgDb;
  now?: number;
  /** The signed-in account: what was deleted there comes back as a change made now. */
  uid?: string | null;
}

/** Ids the user deleted, on this device or (as far as this device knows) in the account. */
async function deletedIds(db: TcgDb, table: RestoreTable, uid: string | null) {
  const prefix = deletionPrefix(table);
  const marks = await db.kv.where("key").startsWith(prefix).primaryKeys();
  const out = new Set(marks.map((k) => String(k).slice(prefix.length)));
  const shadows = uid ? await readShadows(dexieKv(db), uid, table) : new Map();
  for (const [key, s] of shadows) if ((s as { deleted?: boolean }).deleted) out.add(String(key));
  return out;
}

const deckKey = (d: StoredDeck) =>
  [
    d.profileId,
    normalizeName(d.name),
    ...((d.commanders as string[]) ?? []).map(normalizeName),
  ].join("|");
const timeOf = (row: object) => {
  const at = (row as { updatedAt?: unknown }).updatedAt;
  return typeof at === "number" ? at : 0;
};

type Ref = { profileId?: string; deckId?: string };

/** What restoring `backup` would change on this device. */
export async function planRestore(
  backup: Backup,
  { db = getDb(), now = Date.now(), uid = null }: RestoreOptions = {},
): Promise<RestorePlan> {
  const put: Rows = { profiles: [], decks: [], presets: [], setups: [], records: [], settings: [] };
  const counts = {} as Record<RestoreTable, RestoreCount>;
  const profileIds = new Map<string, string>();
  const deckIds = new Map<string, string>();

  /** The people, decks and games in a row, by the ids they have on this device. */
  const relink = <T extends Ref>(o: T): T => {
    const profileId = o.profileId && profileIds.get(o.profileId);
    const deckId = o.deckId && deckIds.get(o.deckId);
    return {
      ...o,
      ...(profileId ? { profileId } : {}),
      ...(deckId ? { deckId } : {}),
    };
  };

  const merge = async <T extends { id: string }>(
    table: RestoreTable,
    rows: readonly T[],
    /** The row on the device that is the same thing under another id. */
    twin?: (row: T, here: readonly T[]) => T | undefined,
    replaces: (row: T, here: T) => boolean = (row, here) => timeOf(row) > timeOf(here),
  ) => {
    const here = (await db.table(table).toArray()) as T[];
    const byId = new Map(here.map((r) => [r.id, r]));
    const deleted = await deletedIds(db, table, uid);
    const count: RestoreCount = { total: rows.length, added: 0, updated: 0 };
    const out: T[] = [];
    for (const row of rows) {
      let id = row.id;
      // Always the same new id, so restoring the same file twice doesn't double the game.
      if (table === "records")
        for (let n = 2; deleted.has(id) && !byId.has(id); n++) id = `${row.id}-${n}`;
      const known = byId.get(id) ?? twin?.(row, here);
      if (known) {
        if (known.id !== row.id) {
          if (table === "profiles") profileIds.set(row.id, known.id);
          if (table === "decks") deckIds.set(row.id, known.id);
        }
        if (!replaces(row, known)) continue;
        count.updated++;
        out.push({ ...row, id: known.id });
      } else {
        count.added++;
        out.push(deleted.has(id) ? { ...row, updatedAt: now } : { ...row, id });
      }
    }
    counts[table] = count;
    return out;
  };

  put.presets = await merge("presets", backup.presets);

  const mine = (await db.profiles.toArray()).some((p) => p.isMe === true);
  const taken = new Set(backup.profiles.map((p) => p.id));
  put.profiles = (
    await merge("profiles", backup.profiles, (p, here) =>
      // Not one that the file knows as somebody else.
      here.find((h) => h.normalizedName === p.normalizedName && !taken.has(h.id)),
    )
  ).map((p) => {
    if (!mine) return p;
    const { isMe: _me, ...rest } = p; // one "this is me" per device
    return rest as StoredProfile;
  });
  const keepMe = mine ? (await db.profiles.toArray()).find((p) => p.isMe === true)?.id : undefined;
  put.profiles = put.profiles.map((p) => (p.id === keepMe ? { ...p, isMe: true } : p));

  // Decks of nobody (their profile is in neither place) would never show up.
  const people = new Set([
    ...((await db.profiles.toCollection().primaryKeys()) as string[]),
    ...put.profiles.map((p) => p.id),
  ]);
  const decks = backup.decks.map(relink).filter((d) => people.has(d.profileId));
  put.decks = await merge("decks", decks, (d, here) => here.find((h) => deckKey(h) === deckKey(d)));

  const setups = backup.setups.map((s) => ({
    ...s,
    seats: ((s.seats as Ref[] | undefined) ?? []).map(relink),
  }));
  put.setups = await merge("setups", setups as StoredSetup[]);

  const records = backup.records.map((r) => ({
    ...r,
    seats: ((r.seats as Ref[] | undefined) ?? []).map(relink),
    players: ((r.players as (Ref & { identity?: string })[] | undefined) ?? []).map((p) => {
      const to = p.profileId && profileIds.get(p.profileId);
      return to ? { ...relink(p), identity: `p:${to}` } : relink(p);
    }),
  }));
  put.records = await merge(
    "records",
    records as StoredRecord[],
    undefined,
    // A game doesn't change by itself: only a later correction, or the details of the very same
    // result (from the cloud it came without them), replaces it.
    (r, here) =>
      (r.edited === true && timeOf(r) > timeOf(here)) ||
      (here.partial === true && !here.log && !r.partial && jsonEqual(r.seats, here.seats)),
  );

  const settings = new Map((await db.settings.toArray()).map((s) => [s.key, s]));
  const untouched = JSON.stringify(mergeSettings(defaultAppSettings()));
  put.settings = backup.settings.filter((s) => {
    const here = settings.get(s.key);
    if (!here) return true;
    // Settings still at their defaults are nobody's choice yet.
    if (s.key === APP_SETTINGS_KEY && JSON.stringify(mergeSettings(here.value)) === untouched)
      return JSON.stringify(s.value) !== untouched;
    return s.updatedAt > here.updatedAt;
  });

  return {
    put,
    counts,
    settings: put.settings.length > 0,
    changes: Object.values(put).some((rows) => rows.length > 0),
  };
}

/** Merge the backup into this device's data, all of it or nothing. Returns what was done. */
export async function restoreBackup(
  backup: Backup,
  opts: RestoreOptions = {},
): Promise<RestorePlan> {
  const db = opts.db ?? getDb();
  const tables = [
    db.profiles,
    db.decks,
    db.presets,
    db.setups,
    db.records,
    db.settings,
    db.kv,
  ] as const;
  const plan = await db.transaction("rw", [...tables], async () => {
    // Planned again, in the same transaction as the writes: the device may have changed since.
    const p = await planRestore(backup, { ...opts, db });
    for (const table of RESTORE_TABLES) {
      const rows = p.put[table] as { id: string }[];
      if (!rows.length) continue;
      await db.table(table).bulkPut(rows);
      await db.kv.bulkDelete(rows.map((r) => deletionPrefix(table) + r.id));
    }
    if (p.put.settings.length) await db.settings.bulkPut(p.put.settings);
    return p;
  });
  await enforceCap({ db });
  return plan;
}
