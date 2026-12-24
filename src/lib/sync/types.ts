/**
 * Storage-agnostic sync contracts (T4.3, SYNC-002). The engine in ./engine.ts only talks to these
 * interfaces, so it is unit-tested with in-memory adapters; Dexie and Firestore adapters live in
 * ./dexieLocal.ts and ./firestoreRemote.ts.
 */

/** JSON-compatible value (what Firestore and IndexedDB both store). */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/**
 * One synced document in the remote ("client data") shape of src/lib/firebase/docs.ts, without
 * `updatedAt` / `deleted` (those are carried alongside).
 */
export interface SyncItem {
  id: string;
  /** Parent document id for nested collections (decks live under their profile). */
  parent?: string;
  /** Epoch ms. Local: the row's own clock. Remote: the server timestamp of the last write. */
  updatedAt: number;
  /** Tombstone (SYNC-002 deletes propagate as `deleted: true`). */
  deleted: boolean;
  data: JsonObject;
}

export type Unsubscribe = () => void;

/** The device-side half of one collection. */
export interface LocalAdapter {
  /** Current local documents (live ones only; a missing id means "deleted locally"). */
  list(): Promise<SyncItem[]>;
  /** Like `list`, but only these ids (missing rows are left out). Default: filter `list()`. */
  get?(ids: readonly string[]): Promise<SyncItem[]>;
  /** Write a remote change locally: upsert, or delete when `item.deleted`. */
  apply(item: SyncItem): Promise<void>;
  /** `apply` for many documents at once (all or nothing). Default: one `apply` per item. */
  applyAll?(items: readonly SyncItem[]): Promise<void>;
  /**
   * Ids the user deleted on this device → when (epoch ms). Only these may be deleted from the
   * cloud: any other row that is missing here was lost, and is downloaded again.
   */
  deletions(): Promise<ReadonlyMap<string, number>>;
  /** Add such marks (deletes queued by an older app version). */
  recordDeletions(marks: ReadonlyMap<string, number>): Promise<void>;
  /** These rows exist again: drop their delete marks. */
  forgetDeletions(ids: readonly string[]): Promise<void>;
  /** Call `onChange` whenever local data may have changed. */
  subscribe(onChange: () => void): Unsubscribe;
}

export interface RemoteSnapshot {
  items: SyncItem[];
  /**
   * Ids of documents that exist but can't be read right now: written by a newer app version, or
   * still waiting for the server to confirm a write. They are neither applied nor overwritten.
   */
  unreadable?: readonly string[];
  /** False while the data only comes from a local cache (not yet confirmed by the server). */
  fromServer: boolean;
}

/** The cloud-side half of one collection. */
export interface RemoteAdapter {
  /** Full-collection listener: every call carries the complete current set. */
  subscribe(
    onSnapshot: (snap: RemoteSnapshot) => void,
    onError: (err: unknown) => void,
  ): Unsubscribe;
  /**
   * Upsert (or tombstone when `item.deleted`); the server stamps `updatedAt`. `seen` is the
   * server time of the version this write is based on (0 = the document didn't exist). When the
   * cloud holds a newer version, nothing is written and `RemoteChangedError` is thrown.
   */
  write(item: SyncItem, seen: number): Promise<void>;
}

/** The document changed in the cloud since it was last compared (see RemoteAdapter.write). */
export class RemoteChangedError extends Error {
  /** The version now in the cloud; null when this app version can't read it. */
  readonly current: SyncItem | null;
  constructor(current: SyncItem | null) {
    super("document changed in the cloud");
    this.name = "RemoteChangedError";
    this.current = current;
  }
}

export interface CollectionSpec {
  name: string;
  local: LocalAdapter;
  remote: RemoteAdapter;
  /**
   * Documents that stay as they were first stored except for a correction (game records,
   * SYNC-003): what a local version amounts to, given the version both sides know. Anything it
   * leaves as it is in `known` never counts as a change.
   */
  correct?(local: JsonObject, known: JsonObject): JsonObject;
  /** Documents are never deleted (users/{uid}): a missing local item means "nothing to push". */
  noDeletes?: boolean;
  /**
   * Combine two versions of one document that changed on both sides, field by field, instead of
   * letting the newer one replace the other. `base` is what both sides last agreed on.
   */
  merge?(
    local: JsonObject,
    remote: JsonObject,
    base: JsonObject | undefined,
    localIsNewer: boolean,
  ): JsonObject;
}

/** Minimal persisted key/value store (Dexie `kv` in production). */
export interface KvStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  /** Every entry whose key starts with `prefix`. */
  entries(prefix: string): Promise<[string, unknown][]>;
  /** Apply several writes in one transaction (`undefined` deletes the key). */
  batch(changes: readonly (readonly [string, unknown])[]): Promise<void>;
}

export type SyncState = "idle" | "syncing" | "offline" | "error";

export interface SyncStatus {
  state: SyncState;
  /** Epoch ms of the last moment everything was confirmed in sync. */
  lastSyncedAt: number | null;
  /** Pending local writes not yet confirmed by the server. */
  pending: number;
  error: string | null;
}

export interface NetworkMonitor {
  isOnline(): boolean;
  /** Subscribe to online/offline transitions. */
  subscribe(onChange: (online: boolean) => void): Unsubscribe;
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
