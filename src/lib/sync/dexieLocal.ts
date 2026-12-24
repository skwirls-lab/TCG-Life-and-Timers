/** Dexie-backed local adapters and kv store for the sync engine (T4.3). */
import { liveQuery } from "dexie";
import {
  deletionPrefix,
  normalizeName,
  recordDeletions,
  type StoredArt,
  type StoredDeck,
  type StoredPreset,
  type StoredProfile,
  type StoredRecord,
  type StoredSetting,
  type StoredSetup,
  type SyncedTable,
  type TcgDb,
} from "@/lib/db";
import {
  artMapper,
  deckMapper,
  isEmptySettingsItem,
  planSettingsApply,
  presetMapper,
  profileMapper,
  recordMapper,
  settingsToItem,
  setupMapper,
  type RowMapper,
} from "./mappers";
import type { KvStore, LocalAdapter, SyncItem, Unsubscribe } from "./types";

type Log = (msg: string, detail?: unknown) => void;

/**
 * kv: the "this is me" profile named by the synced settings while that profile hasn't arrived on
 * this device yet. It counts as the current choice until then, so it is never synced away.
 */
export const PENDING_ME_KEY = "sync:me";

function watch(query: () => Promise<unknown>, onChange: () => void): Unsubscribe {
  const sub = liveQuery(query).subscribe({ next: () => onChange(), error: () => onChange() });
  return () => sub.unsubscribe();
}

/** Ids of `table` the user deleted on this device → when (epoch ms). */
async function readDeletions(db: TcgDb, table: SyncedTable): Promise<Map<string, number>> {
  const prefix = deletionPrefix(table);
  const rows = await db.kv.where("key").startsWith(prefix).toArray();
  return new Map(
    rows.map((r) => [r.key.slice(prefix.length), typeof r.value === "number" ? r.value : 0]),
  );
}

/** Drop the marks of rows that exist again (an undone delete, a download). */
async function forgetRestored(
  db: TcgDb,
  table: SyncedTable,
  ids: readonly string[],
): Promise<void> {
  if (!ids.length) return;
  await db.transaction("rw", [db.table(table), db.kv], async () => {
    const found = await db
      .table(table)
      .where(":id")
      .anyOf([...ids])
      .primaryKeys();
    await db.kv.bulkDelete(found.map((id) => deletionPrefix(table) + String(id)));
  });
}

/** Generic row table adapter (profiles, decks, presets, setups, records, art). */
export function tableAdapter<Row extends { id: string }>(
  db: TcgDb,
  name: SyncedTable,
  mapper: RowMapper<Row>,
  log: Log = () => {},
  /** Runs in the same transaction after rows were stored (the table and `kv` are writable). */
  afterPut?: (ids: string[]) => Promise<void>,
): LocalAdapter {
  const table = db.table<Row, string>(name);
  const toItems = (rows: (Row | undefined)[]) => {
    const out: SyncItem[] = [];
    for (const row of rows) {
      const item = row && mapper.toItem(row, log);
      if (item) out.push(item);
    }
    return out;
  };
  const applyAll = (items: readonly SyncItem[]) =>
    db.transaction("rw", [table, db.kv], async () => {
      const gone = items.filter((i) => i.deleted).map((i) => i.id);
      const live = items.filter((i) => !i.deleted);
      if (gone.length) await table.bulkDelete(gone);
      if (!live.length) return;
      const ids = live.map((i) => i.id);
      const existing = await table.bulkGet(ids);
      await table.bulkPut(live.map((i, n) => mapper.fromItem(i, existing[n])));
      await afterPut?.(ids);
    });
  return {
    list: async () => toItems(await table.toArray()),
    get: async (ids) => toItems(await table.bulkGet([...ids])),
    apply: (item) => applyAll([item]),
    applyAll,
    deletions: () => readDeletions(db, name),
    recordDeletions: (marks) => recordDeletions(db, name, marks),
    forgetDeletions: (ids) => forgetRestored(db, name, ids),
    subscribe: (onChange) => watch(() => table.toArray(), onChange),
  };
}

/** Mark a profile that just arrived as "me" when the synced settings were waiting for it. */
async function settlePendingMe(db: TcgDb, ids: string[]): Promise<void> {
  const pending = (await db.kv.get(PENDING_ME_KEY))?.value;
  if (typeof pending !== "string" || !ids.includes(pending)) return;
  const profiles = await db.profiles.toArray();
  if (!profiles.some((p) => p.isMe === true)) await db.profiles.update(pending, { isMe: true });
  await db.kv.delete(PENDING_ME_KEY);
}

export const localAdapters = {
  profiles: (db: TcgDb, log?: Log) =>
    tableAdapter<StoredProfile>(db, "profiles", profileMapper, log, (ids) =>
      settlePendingMe(db, ids),
    ),
  decks: (db: TcgDb, log?: Log) => tableAdapter<StoredDeck>(db, "decks", deckMapper, log),
  presets: (db: TcgDb, log?: Log) => tableAdapter<StoredPreset>(db, "presets", presetMapper, log),
  setups: (db: TcgDb, log?: Log) => tableAdapter<StoredSetup>(db, "setups", setupMapper, log),
  records: (db: TcgDb, log?: Log) => tableAdapter<StoredRecord>(db, "records", recordMapper, log),
  art: (db: TcgDb, log?: Log) => tableAdapter<StoredArt>(db, "art", artMapper, log),
};

/** App settings + preset defaults + the "me" profile (PROF-003) as the single users/{uid} item. */
export function settingsAdapter(
  db: TcgDb,
  opts: { log?: Log; onApplied?: () => void } = {},
): LocalAdapter {
  const none: ReadonlyMap<string, number> = new Map();
  return {
    async list() {
      const [rows, me] = await db.transaction("r", db.settings, db.profiles, db.kv, async () => {
        const marked = (await db.profiles.toArray()).find((p) => p.isMe === true)?.id;
        const pending = marked ? undefined : (await db.kv.get(PENDING_ME_KEY))?.value;
        return [
          await db.settings.toArray(),
          marked ?? (typeof pending === "string" ? pending : undefined),
        ] as const;
      });
      const item = settingsToItem(rows, me, opts.log);
      return isEmptySettingsItem(item) ? [] : [item];
    },
    async apply(item) {
      if (item.deleted) return; // the user doc is never tombstoned
      await db.transaction("rw", db.settings, db.profiles, db.kv, async () => {
        const rows = await db.settings.toArray();
        const plan = planSettingsApply(item, rows);
        if (plan.put.length) await db.settings.bulkPut(plan.put as StoredSetting[]);
        if (plan.delete.length) await db.settings.bulkDelete(plan.delete);
        const profiles = await db.profiles.toArray();
        for (const p of profiles) {
          const isMe = p.id === plan.meProfileId;
          if ((p.isMe === true) !== isMe) {
            const next: StoredProfile = {
              ...p,
              normalizedName: p.normalizedName || normalizeName(p.name),
            };
            if (isMe) next.isMe = true;
            else delete next.isMe;
            await db.profiles.put(next);
          }
        }
        if (plan.meProfileId && !profiles.some((p) => p.id === plan.meProfileId))
          await db.kv.put({ key: PENDING_ME_KEY, value: plan.meProfileId });
        else await db.kv.delete(PENDING_ME_KEY);
      });
      opts.onApplied?.();
    },
    // The user document is never deleted.
    deletions: async () => none,
    recordDeletions: async () => {},
    forgetDeletions: async () => {},
    subscribe: (onChange) =>
      watch(() => Promise.all([db.settings.toArray(), db.profiles.toArray()]), onChange),
  };
}

export function dexieKv(db: TcgDb): KvStore {
  return {
    async get(key) {
      return (await db.kv.get(key))?.value;
    },
    async set(key, value) {
      await db.kv.put({ key, value });
    },
    async delete(key) {
      await db.kv.delete(key);
    },
    async entries(prefix) {
      const rows = await db.kv.where("key").startsWith(prefix).toArray();
      return rows.map((r) => [r.key, r.value]);
    },
    async batch(changes) {
      const put = new Map<string, unknown>(changes);
      const gone = [...put].filter(([, v]) => v === undefined).map(([k]) => k);
      const rows = [...put]
        .filter(([, v]) => v !== undefined)
        .map(([key, value]) => ({ key, value }));
      await db.transaction("rw", db.kv, async () => {
        if (gone.length) await db.kv.bulkDelete(gone);
        if (rows.length) await db.kv.bulkPut(rows);
      });
    },
  };
}
