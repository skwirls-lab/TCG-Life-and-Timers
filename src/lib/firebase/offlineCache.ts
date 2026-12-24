/**
 * Firestore's offline copy of the account (its own IndexedDB databases and localStorage keys).
 * "Remove my data from this device" deletes it without the Firebase SDK, so it also works for
 * someone who is signed out. When it can't be deleted right now (another tab still uses it), it
 * is remembered and done before Firestore is opened the next time (./client.ts).
 */
export const CACHE_REMOVAL_KEY = "tcg.cloudCache.remove";
const DB_PREFIX = "firestore/";
const STORAGE_PREFIX = "firestore_";

export interface OfflineCacheEnv {
  idb: IDBFactory | null;
  storage: Storage | null;
  timeoutMs: number;
}

function defaultEnv(): OfflineCacheEnv {
  let storage: Storage | null = null;
  try {
    storage = typeof window === "undefined" ? null : window.localStorage;
  } catch {
    // Storage is blocked: nothing was kept there either.
  }
  return { idb: typeof indexedDB === "undefined" ? null : indexedDB, storage, timeoutMs: 3000 };
}

function deleteDatabase(idb: IDBFactory, name: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    const req = idb.deleteDatabase(name);
    req.onsuccess = () => done(true);
    req.onerror = () => done(false);
    // onblocked: another tab closes its connection when asked to; the timeout covers the rest.
  });
}

/** Delete the offline copy. False when something is still in use; it is then done later. */
export async function deleteOfflineCache(
  overrides: Partial<OfflineCacheEnv> = {},
): Promise<boolean> {
  const { idb, storage, timeoutMs } = { ...defaultEnv(), ...overrides };
  let ok = true;
  if (idb && typeof idb.databases === "function") {
    const names = (await idb.databases().catch(() => []))
      .map((d) => d.name)
      .filter((n): n is string => typeof n === "string" && n.startsWith(DB_PREFIX));
    const results = await Promise.all(names.map((n) => deleteDatabase(idb, n, timeoutMs)));
    ok = results.every(Boolean);
  }
  if (storage) {
    for (const key of Object.keys(storage))
      if (key.startsWith(STORAGE_PREFIX)) storage.removeItem(key);
    if (ok) storage.removeItem(CACHE_REMOVAL_KEY);
    else storage.setItem(CACHE_REMOVAL_KEY, "1");
  }
  return ok;
}

/** Delete the offline copy before Firestore is opened the next time (it is in use now). */
export function deleteOfflineCacheLater(storage: Storage | null = defaultEnv().storage): void {
  storage?.setItem(CACHE_REMOVAL_KEY, "1");
}

export function cacheRemovalPending(storage: Storage | null = defaultEnv().storage): boolean {
  return storage?.getItem(CACHE_REMOVAL_KEY) === "1";
}
