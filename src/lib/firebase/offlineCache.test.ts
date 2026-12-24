// @req AUTH-004 @req SYNC-001
import { afterEach, describe, expect, it } from "vitest";
import {
  CACHE_REMOVAL_KEY,
  cacheRemovalPending,
  deleteOfflineCache,
  deleteOfflineCacheLater,
} from "./offlineCache";

const open = (name: string) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const names = async () => (await indexedDB.databases()).map((d) => d.name).sort();

afterEach(() => localStorage.clear());

describe("Firestore's offline copy", () => {
  it("is deleted with its localStorage keys; other databases stay", async () => {
    (await open("firestore/[DEFAULT]/demo/main")).close();
    (await open("tcg-life-test")).close();
    localStorage.setItem("firestore_clients_x", "1");
    localStorage.setItem("tcg.consent.v1", "no");
    deleteOfflineCacheLater();
    expect(cacheRemovalPending()).toBe(true);
    expect(await deleteOfflineCache()).toBe(true);
    expect(await names()).toEqual(["tcg-life-test"]);
    expect(Object.keys(localStorage)).toEqual(["tcg.consent.v1"]);
    expect(cacheRemovalPending()).toBe(false);
  });

  it("is remembered for later while another tab keeps it open", async () => {
    const held = await open("firestore/[DEFAULT]/demo/main");
    expect(await deleteOfflineCache({ timeoutMs: 20 })).toBe(false);
    expect(localStorage.getItem(CACHE_REMOVAL_KEY)).toBe("1");
    held.close();
    await expect.poll(names).not.toContain("firestore/[DEFAULT]/demo/main");
    expect(await deleteOfflineCache()).toBe(true);
    expect(cacheRemovalPending()).toBe(false);
  });

  it("does nothing without storage", async () => {
    expect(await deleteOfflineCache({ idb: null, storage: null })).toBe(true);
    expect(cacheRemovalPending(null)).toBe(false);
    deleteOfflineCacheLater(null);
  });
});
