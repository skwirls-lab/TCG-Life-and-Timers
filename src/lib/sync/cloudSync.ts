"use client";
/**
 * Wires the sync engine to Dexie + Firestore for the signed-in (non-anonymous) user (T4.3).
 * Firebase is loaded lazily via src/lib/firebase/client.ts (PERF-003).
 */
import type { Firestore } from "firebase/firestore";
import { getDb as getLocalDb, type TcgDb } from "@/lib/db";
import { can } from "@/lib/entitlements/policy";
import { useEntitlements } from "@/lib/entitlements/store";
import { defaultAppSettings } from "@/state/settingsStore";
import { dexieKv, localAdapters, settingsAdapter } from "./dexieLocal";
import { createSyncEngine, kvKeys, type SyncEngine } from "./engine";
import { remoteAdapters, type FirestoreApi, type RemoteContext } from "./firestoreRemote";
import { correctedRecord, mergeSettings } from "./mappers";
import { useSyncStatus } from "./status";
import type { CollectionSpec, NetworkMonitor } from "./types";

export interface SyncUser {
  uid: string;
  displayName: string | null;
}

export interface StartSyncDeps {
  fs: FirestoreApi;
  firestore: Firestore;
  db?: TcgDb;
  network?: NetworkMonitor;
  historySync?: boolean;
  onSettingsApplied?: () => void;
  /** Another tab signed out or cleared this device: the engine stopped itself. */
  onHalted?: () => void;
  debounceMs?: number;
}

export function browserNetwork(): NetworkMonitor {
  return {
    isOnline: () => typeof navigator === "undefined" || navigator.onLine !== false,
    subscribe(onChange) {
      if (typeof window === "undefined") return () => {};
      const on = () => onChange(true);
      const off = () => onChange(false);
      window.addEventListener("online", on);
      window.addEventListener("offline", off);
      return () => {
        window.removeEventListener("online", on);
        window.removeEventListener("offline", off);
      };
    },
  };
}

const warn = (msg: string, detail?: unknown) => {
  if (process.env.NODE_ENV !== "test") console.warn(msg, detail ?? "");
};

type ResolvedDeps = StartSyncDeps & { db: TcgDb };
const contextOf = (user: SyncUser, deps: ResolvedDeps): RemoteContext => ({
  fs: deps.fs,
  db: deps.firestore,
  uid: user.uid,
  log: warn,
});

/** Game records: synced only while `can('historySync')` (PRD §17.2). */
function recordsCollection(user: SyncUser, deps: ResolvedDeps): CollectionSpec {
  return {
    name: "records",
    local: localAdapters.records(deps.db, warn),
    remote: remoteAdapters.records(contextOf(user, deps)),
    correct: correctedRecord,
  };
}

/** Synced collections for a user. */
export function buildCollections(user: SyncUser, deps: ResolvedDeps): CollectionSpec[] {
  const ctx = contextOf(user, deps);
  const db = deps.db;
  const specs: CollectionSpec[] = [
    {
      name: "profiles",
      local: localAdapters.profiles(db, warn),
      remote: remoteAdapters.profiles(ctx),
    },
    { name: "decks", local: localAdapters.decks(db, warn), remote: remoteAdapters.decks(ctx) },
    {
      name: "presets",
      local: localAdapters.presets(db, warn),
      remote: remoteAdapters.presets(ctx),
    },
    { name: "setups", local: localAdapters.setups(db, warn), remote: remoteAdapters.setups(ctx) },
    {
      name: "settings",
      local: settingsAdapter(db, { log: warn, onApplied: deps.onSettingsApplied }),
      remote: remoteAdapters.settings(ctx, () => user.displayName ?? ""),
      noDeletes: true,
      merge: mergeSettings(defaultAppSettings),
    },
    { name: "art", local: localAdapters.art(db, warn), remote: remoteAdapters.art(ctx) },
  ];
  const history = deps.historySync ?? can(useEntitlements.getState(), "historySync");
  if (history) specs.push(recordsCollection(user, deps));
  return specs;
}

/** Create and start an engine for `user`. Status flows into `useSyncStatus`. */
export async function startUserSync(user: SyncUser, deps: StartSyncDeps): Promise<SyncEngine> {
  const db = deps.db ?? getLocalDb();
  const engine = createSyncEngine({
    scope: user.uid,
    collections: buildCollections(user, { ...deps, db }),
    kv: dexieKv(db),
    network: deps.network ?? browserNetwork(),
    debounceMs: deps.debounceMs,
    log: warn,
    onStatus: (s) => useSyncStatus.getState().set({ ...s, active: true }),
    onHalted: deps.onHalted,
  });
  await engine.start();
  return engine;
}

/**
 * Follow the entitlement while the engine runs: Pro turned on → sync the history from now on and
 * send games the server refused while it was off; turned off → stop, keeping both copies.
 */
export async function setHistorySync(
  engine: SyncEngine,
  on: boolean,
  user: SyncUser,
  deps: StartSyncDeps,
): Promise<void> {
  if (!on) return engine.removeCollection("records");
  await engine.addCollection(recordsCollection(user, { ...deps, db: deps.db ?? getLocalDb() }));
  await engine.retryRefused("records");
}

/** Forget all persisted sync state (queue, shadows) for every user on this device. */
export async function clearSyncState(db: TcgDb = getLocalDb()): Promise<void> {
  await db.kv.where("key").startsWith(kvKeys.prefix).delete();
}
