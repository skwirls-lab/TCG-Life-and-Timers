/**
 * The recently played game types without the picker (starting a game records one; the board loads
 * this, so it brings nothing else along).
 */
import { getDb } from "@/lib/db";

/** kv: preset ids, newest first. */
export const RECENT_KEY = "presets.recent";
export const MAX_RECENT = 5;

/** Move `id` to the front of the recent list (deduplicated, capped). */
export function pushRecent(list: readonly string[], id: string, max = MAX_RECENT): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, max);
}

/** Parse a stored id list (kv values are unknown). */
export function idList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** The game type of the newest game started on this device. */
export async function lastPlayedPreset(): Promise<string | undefined> {
  return idList((await getDb().kv.get(RECENT_KEY))?.value)[0];
}

/** Record a preset as recently used (e.g. when a game starts) without rendering the picker. */
export async function rememberPresetUse(id: string): Promise<void> {
  const db = getDb();
  const row = await db.kv.get(RECENT_KEY);
  await db.kv.put({ key: RECENT_KEY, value: pushRecent(idList(row?.value), id) });
}
