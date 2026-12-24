/**
 * Bidirectional sync engine (T4.3: ARCH-007, SYNC-002, SYNC-004).
 *
 * Per collection it keeps:
 * - a remote cache fed by a full-collection listener (initial pull + realtime updates),
 * - a persisted shadow (last agreed state per document, see ./decide.ts), one entry per document,
 * and globally a queue of pending writes, flushed in order while online with exponential backoff
 * on transient failures. Permanent failures (rules / validation) are dropped, remembered (so they
 * are not retried in a loop) and surfaced as an error status; they get another try on later
 * starts and when `retryRefused` is called.
 *
 * What keeps the cloud copy safe:
 * - Nothing is reconciled for a collection until the server has confirmed its first snapshot, and
 *   nothing is sent until that comparison is done, after a start and after every reconnect. The
 *   queue is rebuilt by the comparison, so an old offline edit never replaces a newer cloud edit.
 * - Every write names the cloud version it is based on; if the cloud moved on, nothing is written
 *   and the document is compared again.
 * - A delete is only sent for rows the user deleted (LocalAdapter.deletions). A table that is
 *   suddenly empty is downloaded again.
 * - The engine belongs to one sync session (a token in the kv store). When another tab forgets
 *   the sync state (sign-out, "Remove my data"), this engine stops before it acts on the result.
 */
import { decide, type ShadowEntry } from "./decide";
import { jsonEqual, stableStringify } from "./json";
import {
  RemoteChangedError,
  type CollectionSpec,
  type KvStore,
  type NetworkMonitor,
  type SyncItem,
  type SyncStatus,
  type Timers,
  type Unsubscribe,
} from "./types";

interface PendingOp extends SyncItem {
  c: string;
}

/** A write the server refused: which content, how often, and when it was last tried. */
interface Refusal {
  k: string;
  n: number;
  at: number;
}

export interface SyncEngineOptions {
  /** Namespace for persisted state (the signed-in uid). */
  scope: string;
  collections: CollectionSpec[];
  kv: KvStore;
  network: NetworkMonitor;
  timers?: Timers;
  now?: () => number;
  onStatus?: (status: SyncStatus) => void;
  /** The sync state was cleared elsewhere (another tab signed out): the engine stopped itself. */
  onHalted?: () => void;
  log?: (message: string, detail?: unknown) => void;
  /** Local-change debounce (ms). */
  debounceMs?: number;
  backoff?: { baseMs: number; maxMs: number };
}

export interface SyncEngine {
  start(): Promise<void>;
  stop(): void;
  /** Start syncing one more collection (no-op when it is already synced). */
  addCollection(spec: CollectionSpec): Promise<void>;
  /** Stop syncing a collection. Its saved state stays, so it can be added again later. */
  removeCollection(name: string): Promise<void>;
  /** Try refused writes again (e.g. Pro was turned on). */
  retryRefused(collection?: string): Promise<void>;
  /** Push pending ops now (no-op while offline). */
  flush(): Promise<void>;
  /** Re-run reconciliation of every ready collection. */
  reconcileAll(): Promise<void>;
  status(): SyncStatus;
  /** Resolves once no reconcile, flush or debounce is outstanding (tests and UI). */
  whenIdle(): Promise<void>;
}

const TRANSIENT = new Set([
  "unavailable",
  "deadline-exceeded",
  "resource-exhausted",
  "aborted",
  "internal",
  "unknown",
  "cancelled",
]);

/** Network-ish failures are retried; rules/validation failures are not. */
export function isTransientError(err: unknown): boolean {
  if (err && typeof err === "object" && "code" in err) {
    const code = String((err as { code: unknown }).code).replace(/^firestore\//, "");
    return TRANSIENT.has(code);
  }
  return err instanceof TypeError; // fetch/network errors
}

const isDenied = (err: unknown) =>
  /permission-denied$/.test(String((err as { code?: unknown } | null)?.code ?? ""));

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/** Refused content is tried once per start, this many times, then once a day. */
const REFUSED_TRIES = 5;
const REFUSED_PAUSE_MS = 24 * 60 * 60 * 1000;
/** After this many refusals in a row (e.g. Pro has lapsed) the rest of a collection waits. */
const DENIED_IN_A_ROW = 5;
/** An emptied table with at least this many documents is never read as "delete them all". */
const WHOLE_TABLE_MIN = 3;
/** Ignore clock samples from slow writes: they say little about the server's clock. */
const CLOCK_SAMPLE_MAX_MS = 5000;
/** Differences below this are network noise, not a wrong clock. */
const CLOCK_NOISE_MS = 2000;

export const kvKeys = {
  prefix: "sync:",
  session: (scope: string) => `sync:${scope}:session`,
  /** Shadow entry of one document. */
  doc: (scope: string, c: string, id: string) => `sync:${scope}:doc:${c}/${id}`,
  docs: (scope: string, c: string) => `sync:${scope}:doc:${c}/`,
  /** Keys ("collection/id") of the writes still to be sent; the content is read from the device. */
  pending: (scope: string) => `sync:${scope}:pending`,
  refused: (scope: string, c: string) => `sync:${scope}:refused:${c}`,
  lastSyncedAt: (scope: string) => `sync:${scope}:lastSyncedAt`,
  clockOffset: (scope: string) => `sync:${scope}:clockOffset`,
  /** Until v1.3: the whole queue / shadow / refused list of a collection in one value each. */
  legacyQueue: (scope: string) => `sync:${scope}:queue`,
  legacyShadow: (scope: string, c: string) => `sync:${scope}:shadow:${c}`,
  legacyRejected: (scope: string, c: string) => `sync:${scope}:rejected:${c}`,
};

const defaultTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

const asRecord = <T>(v: unknown): Record<string, T> =>
  (v && typeof v === "object" ? v : {}) as Record<string, T>;

/** 53-bit string hash (cyrb53): enough to recognise the same refused content again. */
function hash(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761);
    b = Math.imul(b ^ ch, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** The shadows of one collection as saved on the device (tests, the sign-out check). */
export async function readShadows(
  kv: Pick<KvStore, "get" | "entries">,
  scope: string,
  c: string,
): Promise<Map<string, ShadowEntry>> {
  const prefix = kvKeys.docs(scope, c);
  const own = (await kv.entries(prefix)).map(
    ([k, v]) => [k.slice(prefix.length), v as ShadowEntry] as const,
  );
  const out = new Map(own);
  // State written by an older version. It is removed when it has been converted, so finding it
  // next to newer entries means an older version ran again: per document, the later sync counts.
  for (const [id, entry] of Object.entries(
    asRecord<ShadowEntry>(await kv.get(kvKeys.legacyShadow(scope, c))),
  )) {
    const cur = out.get(id);
    if (!cur || entry.remote >= cur.remote) out.set(id, entry);
  }
  return out;
}

export function createSyncEngine(opts: SyncEngineOptions): SyncEngine {
  const { scope, kv, network } = opts;
  const timers = opts.timers ?? defaultTimers;
  const now = opts.now ?? (() => Date.now());
  const log = opts.log ?? (() => {});
  const debounceMs = opts.debounceMs ?? 250;
  const backoff = opts.backoff ?? { baseMs: 1000, maxMs: 60_000 };
  const specs = new Map(opts.collections.map((c) => [c.name, c]));

  const shadows = new Map<string, Map<string, ShadowEntry>>();
  const refused = new Map<string, Map<string, Refusal>>();
  /** "collection/id" → content already refused since this engine started. */
  const refusedNow = new Map<string, string>();
  const deniedInARow = new Map<string, number>();
  const remoteCache = new Map<string, Map<string, SyncItem>>();
  const unreadable = new Map<string, ReadonlySet<string>>();
  /** Versions read by a write that lost the race, newer than the last snapshot. */
  const ahead = new Map<string, Map<string, SyncItem>>();
  /** The server confirmed a snapshot: the remote cache is complete. */
  const ready = new Set<string>();
  /** Compared with a snapshot received since the last (re)connect: writes may be sent. */
  const compared = new Set<string>();
  let queue = new Map<string, PendingOp>();
  /** Pending writes of the previous run, until the first comparison replaces them. */
  const restored = new Set<string>();
  const unsubs = new Map<string, Unsubscribe[]>();
  let unsubNetwork: Unsubscribe | null = null;
  const debounces = new Map<string, unknown>();
  let retryTimer: unknown = null;
  let attempt = 0;
  let running = false;
  let session: string | null = null;
  let clockOffset = 0;
  let clockProbe: { key: string; at: number; seen: number } | null = null;
  let flushing: Promise<void> | null = null;
  let flushAgain = false;
  let chain: Promise<unknown> = Promise.resolve();
  let busy = 0;
  /** last write failure (cleared by a successful write) */
  let writeError: string | null = null;
  /** last listener failure (cleared by the next server snapshot) */
  let listenError: string | null = null;
  let retrying = false;
  let lastSyncedAt: number | null = null;
  /** Requested reconciles per collection: the ids to look at, or null for all of them. */
  const wanted = new Map<string, { ids: Set<string> | null; done: Promise<boolean> }>();
  let reconciling = 0;
  let lastEmitted = "";

  const opKey = (c: string, id: string) => `${c}/${id}`;

  /** Serialise all state mutations. */
  function run<T>(fn: () => Promise<T>): Promise<T> {
    busy += 1;
    const p = chain.then(fn);
    chain = p.catch(() => {}).finally(() => (busy -= 1));
    return p;
  }

  function status(): SyncStatus {
    const pending = new Set([...restored, ...queue.keys()]).size;
    const error = writeError ?? listenError;
    let state: SyncStatus["state"];
    if (!running) state = "idle";
    else if (!network.isOnline()) state = "offline";
    else if (retrying || (error && pending === 0)) state = "error";
    else if (flushing || pending > 0 || compared.size < specs.size || reconciling > 0)
      state = "syncing";
    else state = "idle";
    return { state, lastSyncedAt, pending, error };
  }

  function emit(stopping = false) {
    if (!running && !stopping) return; // work that ends after stop() has nothing to report
    const s = status();
    const key = JSON.stringify(s);
    if (key === lastEmitted) return;
    lastEmitted = key;
    opts.onStatus?.(s);
  }

  /** Nothing left to do: every collection compared, no reconcile pending, nothing queued. */
  function clean(): boolean {
    return (
      running &&
      network.isOnline() &&
      queue.size === 0 &&
      compared.size === specs.size &&
      reconciling === 0 &&
      debounces.size === 0
    );
  }

  async function markSyncedIfClean() {
    if (clean() && (await ownsState())) {
      lastSyncedAt = now();
      await kv.set(kvKeys.lastSyncedAt(scope), lastSyncedAt);
    }
  }

  const pendingChange = (): [string, unknown] => {
    const keys = [...queue.keys()];
    return [kvKeys.pending(scope), keys.length ? keys : undefined];
  };
  const refusedChange = (c: string): [string, unknown] => {
    const m = refused.get(c);
    return [kvKeys.refused(scope, c), m?.size ? Object.fromEntries(m) : undefined];
  };

  /** Is the saved sync state still ours? False once another tab signed out or cleared it. */
  async function ownsState(): Promise<boolean> {
    return session !== null && (await kv.get(kvKeys.session(scope))) === session;
  }

  function halt() {
    if (!running) return;
    log("sync: the sync state was cleared elsewhere; stopping");
    stop();
    opts.onHalted?.();
  }

  const contentKey = (item: SyncItem) =>
    hash(stableStringify({ d: item.data, x: item.deleted, p: item.parent ?? null }));

  function isRefused(c: string, item: SyncItem): boolean {
    const tried = refusedNow.get(opKey(c, item.id));
    const before = refused.get(c)?.get(item.id);
    if (!tried && !before) return false;
    const k = contentKey(item);
    if (tried === k) return true;
    return before?.k === k && before.n >= REFUSED_TRIES && now() - before.at < REFUSED_PAUSE_MS;
  }

  /**
   * Compare a collection (or just `ids`) and queue what has to be sent. Requests made while one
   * is waiting join it, so a burst of snapshots costs one pass. Resolves to whether it worked.
   */
  function reconcile(c: string, ids: Iterable<string> | null = null): Promise<boolean> {
    const waiting = wanted.get(c);
    if (waiting) {
      if (ids === null) waiting.ids = null;
      else if (waiting.ids) for (const id of ids) waiting.ids.add(id);
      return waiting.done;
    }
    const spec = specs.get(c);
    if (!spec || !running || !ready.has(c)) return Promise.resolve(false);
    reconciling += 1;
    const request = { ids: ids === null ? null : new Set(ids), done: Promise.resolve(false) };
    wanted.set(c, request);
    request.done = run(async () => {
      wanted.delete(c);
      await reconcileNow(c, spec, request.ids);
      return true;
    })
      .catch((err: unknown) => {
        log(`sync: comparing ${c} failed`, err);
        return false;
      })
      .finally(() => {
        reconciling -= 1;
        emit();
        void flush();
      });
    return request.done;
  }

  async function reconcileNow(
    c: string,
    spec: CollectionSpec,
    only: Set<string> | null,
  ): Promise<void> {
    if (!running || specs.get(c) !== spec) return;
    // Order matters: rows, then delete marks (a delete stores both at once), then the session. A
    // tab that clears this device drops the session first, so rows missing because of that are
    // never acted on.
    const rows = only && spec.local.get ? await spec.local.get([...only]) : await spec.local.list();
    const local = new Map(rows.map((i) => [i.id, i]));
    const deletions = await spec.local.deletions();
    if (!(await ownsState())) return halt();
    if (!running) return;

    const remote = remoteCache.get(c) ?? new Map<string, SyncItem>();
    const held = unreadable.get(c) ?? new Set<string>();
    const shadow = shadows.get(c)!;
    let ids: Set<string>;
    if (only) ids = only;
    else {
      ids = new Set([...local.keys(), ...remote.keys(), ...shadow.keys()]);
      for (const op of queue.values()) if (op.c === c) ids.add(op.id);
      const lost = [...shadow].filter(([id, s]) => !s.deleted && !deletions.has(id)).length;
      if (!spec.noDeletes && local.size === 0 && lost >= WHOLE_TABLE_MIN)
        log(`sync: ${c} is suddenly empty on this device; restoring it from the cloud`);
    }

    const changes: [string, unknown][] = [];
    const setShadow = (id: string, entry: ShadowEntry | null) => {
      if (entry) shadow.set(id, entry);
      else shadow.delete(id);
      changes.push([kvKeys.doc(scope, c, id), entry ?? undefined]);
    };
    let queueDirty = false;
    const enqueue = (item: SyncItem) => {
      const k = opKey(c, item.id);
      if (isRefused(c, item)) {
        if (queue.delete(k)) queueDirty = true;
        return;
      }
      const prev = queue.get(k);
      const next: PendingOp = { ...item, c };
      if (prev && stableStringify(prev) === stableStringify(next)) return;
      queue.delete(k);
      queue.set(k, next);
      queueDirty = true;
    };
    const t = now();
    const incoming: { item: SyncItem; then: () => void }[] = [];

    for (const id of ids) {
      const k = opKey(c, id);
      const mine = local.get(id);
      if (held.has(id)) {
        // Exists in the cloud but can't be read right now: leave both sides alone.
        if (queue.delete(k)) queueDirty = true;
        continue;
      }
      const d = decide(id, mine, remote.get(id), shadow.get(id), {
        writeOnce: spec.writeOnce,
        noDeletes: spec.noDeletes,
        merge: spec.merge,
        now: t,
        deletedAt: deletions.get(id),
        clockOffset,
      });
      if (d.kind === "push") {
        enqueue(d.item);
        continue;
      }
      if (d.kind === "none") {
        if (!d.localChanged && queue.delete(k)) queueDirty = true;
        continue;
      }
      // applyRemote / adopt / merge: the remote version is now the agreed state.
      if (d.kind !== "merge" && queue.delete(k)) queueDirty = true;
      const theirs = d.kind === "merge" ? d.remote : d.item;
      const agree = () => {
        if (d.kind === "applyRemote" && d.gone) return setShadow(id, null);
        setShadow(id, {
          data: theirs.data,
          deleted: theirs.deleted,
          parent: theirs.parent,
          local: d.kind === "applyRemote" ? theirs.updatedAt : (mine?.updatedAt ?? t),
          remote: theirs.updatedAt,
        });
        if (d.kind === "merge") enqueue(d.item);
      };
      if (d.kind === "adopt" || (d.kind === "merge" && jsonEqual(d.item.data, mine?.data))) agree();
      else incoming.push({ item: d.item, then: agree });
    }

    await applyIncoming(c, spec, incoming);
    if (queueDirty || restored.size) {
      for (const k of [...restored]) if (k.startsWith(`${c}/`)) restored.delete(k);
      changes.push(pendingChange());
    }
    if (changes.length) await kv.batch(changes);
    const back = [...local.keys()].filter((id) => deletions.has(id));
    if (back.length) await spec.local.forgetDeletions(back);
  }

  async function applyIncoming(
    c: string,
    spec: CollectionSpec,
    incoming: { item: SyncItem; then: () => void }[],
  ): Promise<void> {
    if (incoming.length > 1 && spec.local.applyAll) {
      try {
        await spec.local.applyAll(incoming.map((x) => x.item));
        for (const x of incoming) x.then();
        return;
      } catch (err) {
        log(`sync: could not apply ${incoming.length} ${c} at once; one by one`, err);
      }
    }
    for (const x of incoming) {
      try {
        await spec.local.apply(x.item);
      } catch (err) {
        log(`sync: could not apply ${c}/${x.item.id} locally`, err);
        continue;
      }
      x.then();
    }
  }

  function scheduleReconcile(c: string) {
    if (!running) return;
    const prev = debounces.get(c);
    if (prev !== undefined) timers.clearTimeout(prev);
    debounces.set(
      c,
      timers.setTimeout(() => {
        debounces.delete(c);
        void reconcile(c);
      }, debounceMs),
    );
  }

  function scheduleRetry() {
    if (retryTimer !== null || !running) return;
    const delay = Math.min(backoff.baseMs * 2 ** attempt, backoff.maxMs);
    attempt += 1;
    retryTimer = timers.setTimeout(() => {
      retryTimer = null;
      void flush();
    }, delay);
  }

  /** The write lost a race: remember the version it found and compare that document again. */
  async function onChangedRemotely(op: PendingOp, current: SyncItem | null): Promise<void> {
    log(`sync: ${op.c}/${op.id} changed in the cloud; comparing again`);
    if (current) {
      const cache = remoteCache.get(op.c) ?? new Map<string, SyncItem>();
      remoteCache.set(op.c, cache.set(op.id, current));
      const newer = ahead.get(op.c) ?? new Map<string, SyncItem>();
      ahead.set(op.c, newer.set(op.id, current));
    } else unreadable.set(op.c, new Set([...(unreadable.get(op.c) ?? []), op.id]));
    await reconcile(op.c, [op.id]);
  }

  async function onRefused(op: PendingOp, err: unknown): Promise<void> {
    log(`sync: ${op.c}/${op.id} was rejected`, err);
    writeError = errorMessage(err);
    const denied = isDenied(err) ? (deniedInARow.get(op.c) ?? 0) + 1 : 0;
    deniedInARow.set(op.c, denied);
    await run(async () => {
      const drop = (o: PendingOp) => {
        const k = opKey(o.c, o.id);
        if (queue.get(k) === o) queue.delete(k); // a newer edit may have taken its place
        refusedNow.set(k, contentKey(o));
      };
      drop(op);
      if (denied >= DENIED_IN_A_ROW) for (const o of [...queue.values()]) if (o.c === op.c) drop(o);
      const list = refused.get(op.c);
      if (!list || !running) return;
      const k = contentKey(op);
      const prev = list.get(op.id);
      list.set(op.id, { k, n: prev?.k === k ? prev.n + 1 : 1, at: now() });
      await kv.batch([refusedChange(op.c), pendingChange()]);
    });
  }

  async function flushLoop(): Promise<void> {
    while (running && network.isOnline()) {
      const op = [...queue.values()].find((o) => compared.has(o.c));
      if (!op) break;
      const spec = specs.get(op.c);
      if (!spec) {
        queue.delete(opKey(op.c, op.id));
        continue;
      }
      if (!(await ownsState())) return halt();
      const { c: _c, ...item } = op;
      const seen = remoteCache.get(op.c)?.get(op.id)?.updatedAt ?? 0;
      const sentAt = now();
      try {
        await spec.remote.write(item, seen);
      } catch (err) {
        if (!running) break;
        if (err instanceof RemoteChangedError) {
          await onChangedRemotely(op, err.current);
          continue;
        }
        if (isTransientError(err)) {
          log(`sync: transient failure writing ${op.c}/${op.id}; will retry`, err);
          writeError = errorMessage(err);
          retrying = true;
          scheduleRetry();
          break;
        }
        await onRefused(op, err);
        emit();
        continue;
      }
      const took = now() - sentAt;
      clockProbe =
        took <= CLOCK_SAMPLE_MAX_MS
          ? { key: opKey(op.c, op.id), at: sentAt + took / 2, seen }
          : null;
      attempt = 0;
      retrying = false;
      writeError = null;
      deniedInARow.delete(op.c);
      await run(async () => {
        const k = opKey(op.c, op.id);
        if (queue.get(k) === op) queue.delete(k);
        const shadow = shadows.get(op.c);
        if (!shadow || !(await ownsState())) return;
        const entry: ShadowEntry = {
          data: op.data,
          deleted: op.deleted,
          parent: op.parent,
          local: op.updatedAt,
          remote: shadow.get(op.id)?.remote ?? 0,
        };
        shadow.set(op.id, entry);
        const changes: [string, unknown][] = [
          [kvKeys.doc(scope, op.c, op.id), entry],
          pendingChange(),
        ];
        if (refused.get(op.c)?.delete(op.id)) changes.push(refusedChange(op.c));
        await kv.batch(changes);
      });
      sampleClock();
      emit();
    }
  }

  function flush(): Promise<void> {
    if (!running) return Promise.resolve();
    if (flushing) {
      flushAgain = true; // something may have become sendable since the loop last looked
      return flushing;
    }
    busy += 1;
    flushAgain = false;
    flushing = flushLoop()
      .then(markSyncedIfClean)
      .catch((err: unknown) => log("sync: flush failed", err))
      .finally(() => {
        flushing = null;
        busy -= 1;
        emit();
        if (flushAgain) return flush();
      });
    emit();
    return flushing;
  }

  /** Our last write came back with its server time: how far is this device's clock off? */
  function sampleClock() {
    if (!clockProbe) return;
    const { key, at, seen } = clockProbe;
    const [c, id] = [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)];
    const echoed = remoteCache.get(c)?.get(id)?.updatedAt ?? 0;
    if (echoed <= seen) return;
    clockProbe = null;
    const offset = Math.round(echoed - at);
    if (Math.abs(offset - clockOffset) < CLOCK_NOISE_MS) return;
    clockOffset = offset;
    ownsState()
      .then((mine) => (mine ? kv.set(kvKeys.clockOffset(scope), offset) : undefined))
      .catch(() => {});
  }

  /** Take a server-confirmed snapshot; returns the ids that differ from the previous one. */
  function takeSnapshot(c: string, items: SyncItem[], held: readonly string[]): Set<string> {
    const next = new Map(items.map((i) => [i.id, i]));
    const newer = ahead.get(c);
    for (const [id, item] of newer ?? []) {
      // A snapshot older than what a write already found: keep the newer version until it shows.
      if ((next.get(id)?.updatedAt ?? 0) < item.updatedAt && !held.includes(id)) next.set(id, item);
      else newer!.delete(id);
    }
    const prev = remoteCache.get(c) ?? new Map<string, SyncItem>();
    const prevHeld = unreadable.get(c) ?? new Set<string>();
    const nextHeld = new Set(held);
    const changed = new Set<string>();
    for (const [id, i] of next) {
      const p = prev.get(id);
      if (!p || p.updatedAt !== i.updatedAt || p.deleted !== i.deleted || p.parent !== i.parent)
        changed.add(id);
    }
    for (const id of prev.keys()) if (!next.has(id)) changed.add(id);
    for (const id of prevHeld) if (!nextHeld.has(id)) changed.add(id);
    for (const id of nextHeld) if (!prevHeld.has(id)) changed.add(id);
    remoteCache.set(c, next);
    unreadable.set(c, nextHeld);
    return changed;
  }

  function addUnsub(c: string, u: Unsubscribe) {
    const list = unsubs.get(c);
    if (list) list.push(u);
    else unsubs.set(c, [u]);
  }

  function subscribeRemote(spec: CollectionSpec, tries = 0) {
    const c = spec.name;
    let unsub: Unsubscribe | null = null;
    let live = true;
    const end = () => {
      live = false;
      unsub?.();
    };
    unsub = spec.remote.subscribe(
      (snap) => {
        // Cached snapshots can be incomplete: only the server's answer is compared.
        if (!running || !live || !snap.fromServer) return;
        tries = 0;
        listenError = null;
        const changed = takeSnapshot(c, snap.items, snap.unreadable ?? []);
        sampleClock();
        const first = !ready.has(c) || !compared.has(c);
        ready.add(c);
        if (!first && !changed.size) return emit();
        void reconcile(c, first ? null : changed).then((ok) => {
          if (ok && running && live) compared.add(c);
          return flush();
        });
      },
      (err) => {
        if (!live) return;
        log(`sync: listener for ${c} failed`, err);
        listenError = errorMessage(err);
        emit();
        end();
        if (!running || specs.get(c) !== spec) return;
        const delay = Math.min(backoff.baseMs * 2 ** tries, backoff.maxMs);
        const h = timers.setTimeout(() => {
          if (running && specs.get(c) === spec) subscribeRemote(spec, tries + 1);
        }, delay);
        addUnsub(c, () => timers.clearTimeout(h));
      },
    );
    addUnsub(c, end);
  }

  function open(spec: CollectionSpec) {
    if (unsubs.has(spec.name)) return;
    addUnsub(
      spec.name,
      spec.local.subscribe(() => scheduleReconcile(spec.name)),
    );
    subscribeRemote(spec);
  }

  function close(c: string) {
    for (const u of unsubs.get(c) ?? []) u();
    unsubs.delete(c);
  }

  /** Back online: listen afresh, so nothing is sent before the server's current state is known. */
  function reconnect() {
    compared.clear();
    for (const spec of specs.values()) {
      close(spec.name);
      open(spec);
    }
  }

  async function loadCollection(spec: CollectionSpec) {
    const c = spec.name;
    const legacyShadow = await kv.get(kvKeys.legacyShadow(scope, c));
    const shadow = await readShadows(kv, scope, c);
    shadows.set(c, shadow);
    refused.set(
      c,
      new Map(Object.entries(asRecord<Refusal>(await kv.get(kvKeys.refused(scope, c))))),
    );
    if (legacyShadow !== undefined)
      await kv.batch([
        ...[...shadow].map(([id, e]) => [kvKeys.doc(scope, c, id), e] as const),
        [kvKeys.legacyShadow(scope, c), undefined],
        [kvKeys.legacyRejected(scope, c), undefined],
      ]);
    await convertLegacyQueue(spec, shadow);
  }

  const readLegacyQueue = async (): Promise<PendingOp[]> => {
    const q = await kv.get(kvKeys.legacyQueue(scope));
    return Array.isArray(q) ? (q as PendingOp[]).filter((o) => typeof o?.id === "string") : [];
  };

  /** Queued writes of an older version: edits are found again by comparing, deletes are not. */
  async function convertLegacyQueue(spec: CollectionSpec, shadow: Map<string, ShadowEntry>) {
    const ops = await readLegacyQueue();
    const mine = ops.filter((o) => o.c === spec.name);
    if (!mine.length) return;
    const deletes = spec.noDeletes ? [] : mine.filter((o) => o.deleted === true);
    const known = [...shadow.values()].filter((s) => !s.deleted).length;
    // That version also queued deletes when the device was cleared: never trust a full sweep.
    if (deletes.length >= WHOLE_TABLE_MIN && deletes.length >= known)
      log(`sync: ignoring ${deletes.length} queued deletes that would empty ${spec.name}`);
    else if (deletes.length)
      await spec.local.recordDeletions(new Map(deletes.map((o) => [o.id, o.updatedAt])));
    await kv.set(
      kvKeys.legacyQueue(scope),
      ops.filter((o) => o.c !== spec.name),
    );
  }

  async function loadState() {
    const key = kvKeys.session(scope);
    const existing = await kv.get(key);
    session = typeof existing === "string" ? existing : `${now()}-${Math.random()}`;
    if (existing !== session) await kv.set(key, session);
    queue = new Map();
    restored.clear();
    const pending = await kv.get(kvKeys.pending(scope));
    const waiting = [
      ...(Array.isArray(pending) ? (pending as string[]) : []),
      ...(await readLegacyQueue()).map((o) => opKey(o.c, o.id)),
    ];
    for (const k of waiting) if (specs.has(k.split("/")[0]!)) restored.add(k);
    for (const spec of specs.values()) await loadCollection(spec);
    // Entries for a collection that isn't synced now (history without Pro) wait for it.
    if (!(await readLegacyQueue()).length) await kv.delete(kvKeys.legacyQueue(scope));
    const last = await kv.get(kvKeys.lastSyncedAt(scope));
    lastSyncedAt = typeof last === "number" ? last : null;
    const offset = await kv.get(kvKeys.clockOffset(scope));
    clockOffset = typeof offset === "number" ? offset : 0;
  }

  function stop() {
    running = false;
    for (const c of [...unsubs.keys()]) close(c);
    unsubNetwork?.();
    unsubNetwork = null;
    for (const h of debounces.values()) timers.clearTimeout(h);
    debounces.clear();
    if (retryTimer !== null) timers.clearTimeout(retryTimer);
    retryTimer = null;
    ready.clear();
    compared.clear();
    remoteCache.clear();
    unreadable.clear();
    ahead.clear();
    refusedNow.clear();
    deniedInARow.clear();
    clockProbe = null;
    retrying = false;
    emit(true);
  }

  return {
    async start() {
      if (running) return;
      running = true;
      await loadState();
      if (!running) return;
      emit();
      unsubNetwork = network.subscribe((online) => {
        if (online) {
          attempt = 0;
          if (retryTimer !== null) timers.clearTimeout(retryTimer);
          retryTimer = null;
          reconnect();
        }
        emit();
      });
      for (const spec of specs.values()) open(spec);
    },
    stop,
    async addCollection(spec) {
      if (specs.has(spec.name)) return;
      if (!running) return void specs.set(spec.name, spec);
      await run(() => loadCollection(spec));
      if (!running || specs.has(spec.name)) return;
      specs.set(spec.name, spec);
      open(spec);
      emit();
    },
    async removeCollection(c) {
      if (!specs.delete(c)) return;
      close(c);
      const h = debounces.get(c);
      if (h !== undefined) timers.clearTimeout(h);
      debounces.delete(c);
      for (const set of [ready, compared]) set.delete(c);
      for (const map of [remoteCache, unreadable, ahead, deniedInARow]) map.delete(c);
      await run(async () => {
        queue = new Map([...queue].filter(([, op]) => op.c !== c));
        for (const k of [...restored]) if (k.startsWith(`${c}/`)) restored.delete(k);
        if (await ownsState()) await kv.batch([pendingChange()]);
      });
      emit();
      void flush();
    },
    async retryRefused(only) {
      const names = only === undefined ? [...specs.keys()] : [only];
      await run(async () => {
        for (const c of names) {
          refused.get(c)?.clear();
          deniedInARow.delete(c);
          for (const k of [...refusedNow.keys()]) if (k.startsWith(`${c}/`)) refusedNow.delete(k);
        }
        writeError = null;
        if (await ownsState()) await kv.batch(names.map(refusedChange));
      });
      await Promise.all(names.map((c) => reconcile(c)));
    },
    flush,
    async reconcileAll() {
      for (const c of specs.keys()) await reconcile(c);
    },
    status,
    async whenIdle() {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        await chain;
        if (flushing) await flushing;
        await new Promise((r) => setTimeout(r, 2));
        if (busy === 0 && !flushing && debounces.size === 0) return;
      }
    },
  };
}
