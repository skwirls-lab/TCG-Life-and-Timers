/**
 * In-memory adapters for the sync engine (unit tests and emulator-free experiments).
 * `MemoryRemote` imitates Firestore: it stamps a server clock on writes and notifies listeners.
 */
import {
  RemoteChangedError,
  type KvStore,
  type LocalAdapter,
  type NetworkMonitor,
  type RemoteAdapter,
  type RemoteSnapshot,
  type SyncItem,
  type Unsubscribe,
} from "./types";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class MemoryLocal implements LocalAdapter {
  readonly rows = new Map<string, SyncItem>();
  private listeners = new Set<() => void>();
  applied: SyncItem[] = [];
  /** Deletes made by the user (`remove`), like the repositories record them. */
  readonly deleted = new Map<string, number>();

  async list(): Promise<SyncItem[]> {
    return [...this.rows.values()].map(clone);
  }
  async apply(item: SyncItem): Promise<void> {
    this.applied.push(clone(item));
    if (item.deleted) this.rows.delete(item.id);
    else this.rows.set(item.id, { ...clone(item), deleted: false });
  }
  async deletions(): Promise<ReadonlyMap<string, number>> {
    return new Map(this.deleted);
  }
  async recordDeletions(marks: ReadonlyMap<string, number>): Promise<void> {
    for (const [id, at] of marks) this.deleted.set(id, at);
  }
  async forgetDeletions(ids: readonly string[]): Promise<void> {
    for (const id of ids) if (this.rows.has(id)) this.deleted.delete(id);
  }
  subscribe(onChange: () => void): Unsubscribe {
    this.listeners.add(onChange);
    return () => this.listeners.delete(onChange);
  }
  /** Simulate a user edit. */
  put(item: Omit<SyncItem, "deleted">): void {
    this.rows.set(item.id, { ...clone(item), deleted: false });
    this.changed();
  }
  /** Simulate a user delete. */
  remove(id: string, at: number = Date.now()): void {
    this.rows.delete(id);
    this.deleted.set(id, at);
    this.changed();
  }
  /** The rows vanish without the user deleting them (cleared by the browser or another tab). */
  lose(...ids: string[]): void {
    for (const id of ids.length ? ids : [...this.rows.keys()]) this.rows.delete(id);
    this.changed();
  }
  changed(): void {
    for (const l of this.listeners) l();
  }
}

export class MemoryRemote implements RemoteAdapter {
  readonly docs = new Map<string, SyncItem>();
  clock = 1_000_000;
  writes: SyncItem[] = [];
  /** Throw this from the next `failCount` writes (null = healthy). */
  failWith: unknown = null;
  failCount = Number.POSITIVE_INFINITY;
  fromServer = true;
  /** Documents this client can't read (still present in the cloud). */
  readonly unreadable = new Set<string>();
  private listeners = new Set<(s: RemoteSnapshot) => void>();
  private errorListeners = new Set<(e: unknown) => void>();

  subscribe(onSnapshot: (s: RemoteSnapshot) => void, onError: (e: unknown) => void): Unsubscribe {
    this.listeners.add(onSnapshot);
    this.errorListeners.add(onError);
    queueMicrotask(() => {
      if (this.listeners.has(onSnapshot)) onSnapshot(this.snapshot());
    });
    return () => {
      this.listeners.delete(onSnapshot);
      this.errorListeners.delete(onError);
    };
  }
  async write(item: SyncItem, seen: number): Promise<void> {
    if (this.failWith !== null && this.failCount > 0) {
      this.failCount -= 1;
      throw this.failWith;
    }
    const current = this.docs.get(item.id);
    if (current && current.updatedAt > seen)
      throw new RemoteChangedError(this.unreadable.has(item.id) ? null : clone(current));
    this.clock += 1000;
    const stored = { ...clone(item), updatedAt: this.clock };
    this.docs.set(item.id, stored);
    this.writes.push(stored);
    this.emit();
  }
  /** Another device writes directly (server time `updatedAt`, default: the next tick). */
  serverWrite(item: Omit<SyncItem, "updatedAt"> & { updatedAt?: number }): void {
    this.clock = Math.max(this.clock + 1000, item.updatedAt ?? 0);
    this.docs.set(item.id, { ...clone(item), updatedAt: item.updatedAt ?? this.clock });
    this.emit();
  }
  hardDelete(id: string): void {
    this.docs.delete(id);
    this.emit();
  }
  /** Break every listener (like a Firestore listener error). */
  fail(err: unknown): void {
    for (const l of [...this.errorListeners]) l(err);
  }
  get listenerCount(): number {
    return this.listeners.size;
  }
  snapshot(): RemoteSnapshot {
    return {
      items: [...this.docs.values()].filter((d) => !this.unreadable.has(d.id)).map(clone),
      unreadable: [...this.unreadable],
      fromServer: this.fromServer,
    };
  }
  emit(): void {
    const s = this.snapshot();
    for (const l of [...this.listeners]) l(s);
  }
}

export class MemoryKv implements KvStore {
  readonly map = new Map<string, unknown>();
  async get(key: string): Promise<unknown> {
    const v = this.map.get(key);
    return v === undefined ? undefined : clone(v);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.map.set(key, clone(value));
  }
  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }
  async entries(prefix: string): Promise<[string, unknown][]> {
    return [...this.map].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, clone(v)]);
  }
  async batch(changes: readonly (readonly [string, unknown])[]): Promise<void> {
    for (const [k, v] of changes) {
      if (v === undefined) this.map.delete(k);
      else this.map.set(k, clone(v));
    }
  }
}

export class MemoryNetwork implements NetworkMonitor {
  online = true;
  private listeners = new Set<(o: boolean) => void>();
  isOnline(): boolean {
    return this.online;
  }
  subscribe(onChange: (o: boolean) => void): Unsubscribe {
    this.listeners.add(onChange);
    return () => this.listeners.delete(onChange);
  }
  set(online: boolean): void {
    this.online = online;
    for (const l of [...this.listeners]) l(online);
  }
}
