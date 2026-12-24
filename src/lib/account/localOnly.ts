/**
 * Which data on this device has no confirmed copy in the account? Asked before anything is
 * removed, so the only copy of a game or a profile is never deleted without saying so.
 */
import { SYNCED_TABLES, type SyncedTable, type TcgDb } from "@/lib/db";
import { sameDoc, type ShadowEntry } from "@/lib/sync/decide";
import { dexieKv, localAdapters } from "@/lib/sync/dexieLocal";
import { readShadows } from "@/lib/sync/engine";
import type { SyncItem } from "@/lib/sync/types";

/** Row ids per table. Tables without any are left out. */
export type RowIds = Partial<Record<SyncedTable, string[]>>;

export function countRows(ids: RowIds): number {
  return Object.values(ids).reduce((n, list) => n + list.length, 0);
}

/** Every row of the synced tables, except `without`. */
export async function allRows(db: TcgDb, without: RowIds = {}): Promise<RowIds> {
  const out: RowIds = {};
  for (const table of SYNCED_TABLES) {
    const skip = new Set(without[table]);
    const ids = (await db.table(table).toCollection().primaryKeys()) as string[];
    const rest = ids.filter((id) => !skip.has(id));
    if (rest.length) out[table] = rest;
  }
  return out;
}

function saved(table: SyncedTable, item: SyncItem, shadow: ShadowEntry | undefined): boolean {
  if (!shadow || shadow.deleted) return false;
  if (table !== "records") return sameDoc(item, shadow);
  // Old games are compacted on the device (no replay); the cloud still has the full copy.
  const { log: _a, ...mine } = item.data;
  const { log: _b, ...theirs } = shadow.data;
  return sameDoc({ ...item, data: mine }, { ...shadow, data: theirs });
}

/** Offline copies of card art are re-downloaded when needed: never the user's own data. */
const isOwn = (table: SyncedTable, row: { meta?: unknown }) =>
  table !== "art" || (row.meta as { source?: unknown } | undefined)?.source !== "scryfall";

/** Rows of this device that `uid`'s account doesn't have (all rows when `uid` is null). */
export async function findLocalOnly(db: TcgDb, uid: string | null): Promise<RowIds> {
  const out: RowIds = {};
  const kv = dexieKv(db);
  for (const table of SYNCED_TABLES) {
    const rows = (await db.table(table).toArray()) as { id: string; meta?: unknown }[];
    if (!rows.length) continue;
    const shadows = uid ? await readShadows(kv, uid, table) : new Map<string, ShadowEntry>();
    const items = new Map((await localAdapters[table](db).list()).map((i) => [i.id, i]));
    const ids = rows
      .filter((row) => isOwn(table, row))
      .map((row) => row.id)
      .filter((id) => {
        const item = items.get(id);
        return !item || !saved(table, item, shadows.get(id));
      });
    if (ids.length) out[table] = ids;
  }
  return out;
}
