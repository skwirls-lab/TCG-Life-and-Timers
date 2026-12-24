/**
 * Explicit user deletes of synced rows (SYNC-002). A row that is missing on this device may only
 * be deleted from the cloud when the user really deleted it, so every repository delete records
 * the document id here, in the same transaction as the delete. The sync engine pushes a delete
 * only for ids found here; a row that vanished any other way (tables cleared by another tab or by
 * the browser) is downloaded again instead.
 *
 * Kept in `kv` under the sync prefix, so forgetting the sync state (sign-out) forgets these too.
 */
import type { TcgDb } from "./db";

export const DELETIONS_PREFIX = "sync:deleted:";

export type SyncedTable = "profiles" | "decks" | "presets" | "setups" | "records" | "art";
export const SYNCED_TABLES: readonly SyncedTable[] = [
  "profiles",
  "decks",
  "presets",
  "setups",
  "records",
  "art",
];

const tablePrefix = (table: SyncedTable) => `${DELETIONS_PREFIX}${table}:`;

/**
 * Delete rows because the user asked to. Runs in (or joins) a read-write transaction over the
 * table and `kv`.
 */
export async function deleteByUser(
  db: TcgDb,
  table: SyncedTable,
  ids: readonly string[],
  now: number = Date.now(),
): Promise<void> {
  if (!ids.length) return;
  await db.transaction("rw", [db.table(table), db.kv], async () => {
    await db.table(table).bulkDelete([...ids]);
    await recordDeletions(db, table, new Map(ids.map((id) => [id, now])));
  });
}

/** Mark ids as deleted by the user (id → when) without touching the rows. */
export async function recordDeletions(
  db: TcgDb,
  table: SyncedTable,
  marks: ReadonlyMap<string, number>,
): Promise<void> {
  await db.kv.bulkPut([...marks].map(([id, value]) => ({ key: tablePrefix(table) + id, value })));
}

/** Ids of `table` the user deleted on this device → when (epoch ms). */
export async function readDeletions(db: TcgDb, table: SyncedTable): Promise<Map<string, number>> {
  const prefix = tablePrefix(table);
  const rows = await db.kv.where("key").startsWith(prefix).toArray();
  return new Map(
    rows.map((r) => [r.key.slice(prefix.length), typeof r.value === "number" ? r.value : 0]),
  );
}

/** Drop the marks of rows that exist again (an undone delete, a download). */
export async function forgetRestored(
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
    await db.kv.bulkDelete(found.map((id) => tablePrefix(table) + String(id)));
  });
}
