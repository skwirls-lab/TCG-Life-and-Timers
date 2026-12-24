// @req ARCH-007 @req SYNC-002 @req SYNC-003 @req SYNC-004
import { describe, expect, it } from "vitest";
import { correctedRecord } from "./mappers";
import { createSyncEngine, isTransientError, kvKeys, readShadows, type SyncEngine } from "./engine";
import { MemoryKv, MemoryLocal, MemoryNetwork, MemoryRemote } from "./memory";
import { describeSyncStatus } from "./status";
import type { CollectionSpec, JsonObject, SyncStatus } from "./types";

interface Device {
  local: MemoryLocal;
  kv: MemoryKv;
  net: MemoryNetwork;
  engine: SyncEngine;
  statuses: SyncStatus[];
  logs: string[];
}

function device(
  remote: MemoryRemote,
  opts: {
    correct?: CollectionSpec["correct"];
    noDeletes?: boolean;
    kv?: MemoryKv;
    local?: MemoryLocal;
    net?: MemoryNetwork;
    now?: () => number;
  } = {},
): Device {
  const local = opts.local ?? new MemoryLocal();
  const kv = opts.kv ?? new MemoryKv();
  const net = opts.net ?? new MemoryNetwork();
  const statuses: SyncStatus[] = [];
  const logs: string[] = [];
  const engine = createSyncEngine({
    scope: "u1",
    collections: [
      { name: "profiles", local, remote, correct: opts.correct, noDeletes: opts.noDeletes },
    ],
    kv,
    network: net,
    debounceMs: 0,
    backoff: { baseMs: 5, maxMs: 20 },
    now: opts.now ?? (() => 5_000_000),
    onStatus: (s) => statuses.push(s),
    log: (m) => logs.push(m),
  });
  return { local, kv, net, engine, statuses, logs };
}

/** Documents that never change once they are stored. */
const asStored: CollectionSpec["correct"] = (_local, known) => known;

const item = (id: string, name: string, updatedAt: number) => ({
  id,
  updatedAt,
  data: { name },
});

const start = async (d: Device) => {
  await d.engine.start();
  await d.engine.whenIdle();
};

describe("sync engine", () => {
  // @req SYNC-002
  it("pushes local-only docs and pulls remote-only docs on start", async () => {
    const remote = new MemoryRemote();
    remote.serverWrite({ id: "r1", deleted: false, data: { name: "Remote" } });
    const a = device(remote);
    a.local.put(item("l1", "Local", 10));
    await a.engine.start();
    await a.engine.whenIdle();
    expect(remote.docs.get("l1")?.data).toEqual({ name: "Local" });
    expect(a.local.rows.get("r1")?.data).toEqual({ name: "Remote" });
    expect(a.engine.status()).toMatchObject({ state: "idle", pending: 0 });
    expect(a.engine.status().lastSyncedAt).toBe(5_000_000);
    a.engine.stop();
  });

  // @req ARCH-007
  it("propagates a create, an edit and a delete from device A to device B", async () => {
    const remote = new MemoryRemote();
    const a = device(remote);
    const b = device(remote);
    await a.engine.start();
    await b.engine.start();
    a.local.put(item("p1", "Alice", 10));
    await a.engine.whenIdle();
    await b.engine.whenIdle();
    expect(b.local.rows.get("p1")?.data).toEqual({ name: "Alice" });

    b.local.put(item("p1", "Alicia", 20));
    await b.engine.whenIdle();
    await a.engine.whenIdle();
    expect(a.local.rows.get("p1")?.data).toEqual({ name: "Alicia" });

    a.local.remove("p1");
    await a.engine.whenIdle();
    await b.engine.whenIdle();
    expect(remote.docs.get("p1")).toMatchObject({ deleted: true, data: { name: "Alicia" } });
    expect(b.local.rows.has("p1")).toBe(false);
    // No echo loops: A wrote exactly create + tombstone, B wrote one edit.
    expect(remote.writes.map((w) => w.data.name)).toEqual(["Alice", "Alicia", "Alicia"]);
    a.engine.stop();
    b.engine.stop();
  });

  // @req SYNC-002
  it("conflict: the newer remote write wins over an older offline local edit", async () => {
    const remote = new MemoryRemote();
    const a = device(remote, { now: () => remote.clock });
    await a.engine.start();
    a.local.put(item("p1", "v1", 10));
    await a.engine.whenIdle();
    a.net.set(false);
    a.local.put(item("p1", "local-edit", 1_002_000)); // older than the next server write
    await a.engine.whenIdle();
    expect(a.engine.status()).toMatchObject({ state: "offline", pending: 1 });
    remote.serverWrite({
      id: "p1",
      deleted: false,
      data: { name: "remote-edit" },
      updatedAt: 1_500_000,
    });
    await a.engine.whenIdle();
    a.net.set(true);
    await a.engine.whenIdle();
    expect(a.local.rows.get("p1")?.data).toEqual({ name: "remote-edit" });
    expect(remote.docs.get("p1")?.data).toEqual({ name: "remote-edit" });
    expect(a.engine.status().pending).toBe(0);
    a.engine.stop();
  });

  // @req SYNC-002
  it("conflict: a newer local edit wins over an older remote write", async () => {
    const remote = new MemoryRemote();
    const a = device(remote, { now: () => remote.clock });
    await a.engine.start();
    a.local.put(item("p1", "v1", 10));
    await a.engine.whenIdle();
    a.net.set(false);
    remote.serverWrite({
      id: "p1",
      deleted: false,
      data: { name: "remote-edit" },
      updatedAt: 1_500_000,
    });
    remote.clock = 2_500_000; // time passes on both clocks
    a.local.put(item("p1", "local-edit", 2_000_000));
    await a.engine.whenIdle();
    a.net.set(true);
    await a.engine.whenIdle();
    expect(remote.docs.get("p1")?.data).toEqual({ name: "local-edit" });
    expect(a.local.rows.get("p1")?.data).toEqual({ name: "local-edit" });
    a.engine.stop();
  });

  it("first sync with the same id on both sides: newer updatedAt wins, equal data is adopted", async () => {
    const remote = new MemoryRemote();
    remote.serverWrite({
      id: "old",
      deleted: false,
      data: { name: "cloud" },
      updatedAt: 2_000_000,
    });
    remote.serverWrite({ id: "same", deleted: false, data: { name: "x" }, updatedAt: 2_100_000 });
    remote.serverWrite({ id: "tomb", deleted: true, data: { name: "t" }, updatedAt: 2_200_000 });
    const a = device(remote);
    a.local.put(item("old", "device", 3_000_000));
    a.local.put(item("same", "x", 1));
    a.local.put(item("tomb", "t2", 1));
    const writesBefore = remote.writes.length;
    await a.engine.start();
    await a.engine.whenIdle();
    expect(remote.docs.get("old")?.data).toEqual({ name: "device" });
    expect(a.local.rows.has("tomb")).toBe(false); // remote tombstone is newer
    expect(remote.writes.length - writesBefore).toBe(1); // only "old" was pushed
    a.engine.stop();
  });

  // @req SYNC-002
  it("remote hard deletes and tombstones remove local rows", async () => {
    const remote = new MemoryRemote();
    const a = device(remote);
    await a.engine.start();
    a.local.put(item("p1", "A", 1));
    a.local.put(item("p2", "B", 1));
    await a.engine.whenIdle();
    remote.hardDelete("p1");
    remote.serverWrite({ id: "p2", deleted: true, data: { name: "B" } });
    await a.engine.whenIdle();
    expect([...a.local.rows.keys()]).toEqual([]);
    expect([...(await readShadows(a.kv, "u1", "profiles")).keys()]).toEqual(["p2"]);
    a.engine.stop();
  });

  // @req SYNC-004
  // @req SYNC-001
  it("offline queue is persisted and flushed after a restart once online", async () => {
    const remote = new MemoryRemote();
    const kv = new MemoryKv();
    const local = new MemoryLocal();
    const net = new MemoryNetwork();
    net.online = false;
    const a = device(remote, { kv, local, net });
    await a.engine.start();
    local.put(item("p1", "offline", 10));
    await a.engine.whenIdle();
    expect(a.engine.status()).toMatchObject({ state: "offline", pending: 1 });
    expect(describeSyncStatus({ ...a.engine.status(), active: true }).key).toBe(
      "account.sync.offline",
    );
    expect(await kv.get(kvKeys.pending("u1"))).toEqual(["profiles/p1"]);
    a.engine.stop();
    expect(remote.docs.size).toBe(0);

    const b = device(remote, { kv, local, net });
    await b.engine.start();
    await b.engine.whenIdle();
    expect(b.engine.status().pending).toBe(1);
    net.set(true);
    await b.engine.whenIdle();
    expect(remote.docs.get("p1")?.data).toEqual({ name: "offline" });
    expect(b.engine.status()).toMatchObject({ state: "idle", pending: 0 });
    b.engine.stop();
  });

  it("drops a queued create when the row is deleted before it was pushed", async () => {
    const remote = new MemoryRemote();
    const a = device(remote);
    a.net.online = false;
    await a.engine.start();
    a.local.put(item("p1", "x", 1));
    await a.engine.whenIdle();
    expect(a.engine.status().pending).toBe(1);
    a.local.remove("p1");
    await a.engine.whenIdle();
    expect(a.engine.status().pending).toBe(0);
    a.engine.stop();
  });

  it("retries transient failures with backoff", async () => {
    const remote = new MemoryRemote();
    remote.failWith = Object.assign(new Error("offline-ish"), { code: "unavailable" });
    remote.failCount = 2;
    const a = device(remote);
    await a.engine.start();
    a.local.put(item("p1", "x", 1));
    await a.engine.whenIdle();
    expect(a.statuses.some((s) => s.state === "error")).toBe(true);
    for (let i = 0; i < 50 && remote.docs.size === 0; i++)
      await new Promise((r) => setTimeout(r, 5));
    await a.engine.whenIdle();
    expect(remote.docs.get("p1")?.data).toEqual({ name: "x" });
    expect(a.engine.status()).toMatchObject({ state: "idle", error: null });
    expect(a.logs.some((l) => l.includes("will retry"))).toBe(true);
    a.engine.stop();
  });

  it("drops permanently rejected writes and does not retry them", async () => {
    const remote = new MemoryRemote();
    remote.failWith = Object.assign(new Error("Missing or insufficient permissions."), {
      code: "permission-denied",
    });
    const a = device(remote);
    await a.engine.start();
    a.local.put(item("p1", "bad", 1));
    await a.engine.whenIdle();
    expect(a.engine.status()).toMatchObject({ state: "error", pending: 0 });
    const tries = a.logs.filter((l) => l.includes("rejected")).length;
    await a.engine.reconcileAll();
    await a.engine.whenIdle();
    expect(a.logs.filter((l) => l.includes("rejected")).length).toBe(tries);
    // A later different edit is attempted again (and succeeds once healed).
    remote.failWith = null;
    a.local.put(item("p1", "good", 2));
    await a.engine.whenIdle();
    expect(remote.docs.get("p1")?.data).toEqual({ name: "good" });
    a.engine.stop();
  });

  it("waits for a server-confirmed snapshot before reconciling", async () => {
    const remote = new MemoryRemote();
    remote.fromServer = false;
    const a = device(remote);
    a.local.put(item("p1", "x", 1));
    await a.engine.start();
    await a.engine.whenIdle();
    expect(remote.docs.size).toBe(0);
    expect(a.engine.status().state).toBe("syncing");
    remote.fromServer = true;
    remote.emit();
    await a.engine.whenIdle();
    expect(remote.docs.size).toBe(1);
    a.engine.stop();
  });

  it("resubscribes after a listener error", async () => {
    const remote = new MemoryRemote();
    const a = device(remote);
    await a.engine.start();
    await a.engine.whenIdle();
    remote.fail(new Error("listen failed"));
    expect(a.engine.status()).toMatchObject({ state: "error", error: "listen failed" });
    for (let i = 0; i < 50 && remote.listenerCount === 0; i++)
      await new Promise((r) => setTimeout(r, 5));
    await a.engine.whenIdle();
    expect(remote.listenerCount).toBe(1);
    expect(a.engine.status().error).toBeNull();
    a.engine.stop();
    expect(remote.listenerCount).toBe(0);
    expect(a.engine.status().state).toBe("idle");
  });

  it("ignores local apply failures without corrupting the shadow", async () => {
    const remote = new MemoryRemote();
    remote.serverWrite({ id: "r1", deleted: false, data: { name: "R" } });
    const a = device(remote);
    a.local.apply = () => Promise.reject(new Error("disk full"));
    await a.engine.start();
    await a.engine.whenIdle();
    expect(a.logs.some((l) => l.includes("could not apply"))).toBe(true);
    expect((await readShadows(a.kv, "u1", "profiles")).size).toBe(0);
    a.engine.stop();
  });

  // @req SYNC-003
  it("documents that stay as stored: creates and tombstones are pushed, other changes aren't", async () => {
    const remote = new MemoryRemote();
    const a = device(remote, { correct: asStored });
    await a.engine.start();
    a.local.put(item("g1", "game", 1));
    await a.engine.whenIdle();
    expect(remote.writes).toHaveLength(1);
    a.local.put(item("g1", "edited", 2));
    await a.engine.whenIdle();
    expect(remote.writes).toHaveLength(1);
    a.local.remove("g1");
    await a.engine.whenIdle();
    expect(remote.docs.get("g1")).toMatchObject({ deleted: true, data: { name: "game" } });
    a.engine.stop();
  });

  // @req SYNC-003
  it("a correction reaches the other device; the rest of the document stays as stored", async () => {
    const remote = new MemoryRemote();
    const correct = correctedRecord;
    const game = (name: string, updatedAt: number, over: JsonObject = {}) => ({
      id: "g1",
      updatedAt,
      data: { durationMs: 60, log: "L", seats: [{ name, winner: true }], ...over },
    });
    const a = device(remote, { correct });
    const b = device(remote, { correct });
    a.local.put(game("Dana", 10));
    await start(a);
    await start(b);
    expect(b.local.rows.get("g1")?.data).toMatchObject({ log: "L" });

    // Dropping the snapshot of an old game, or counting its time anew, is no correction.
    a.local.put({
      id: "g1",
      updatedAt: 10,
      data: { durationMs: 1, seats: [{ name: "Dana", winner: true }] },
    });
    await a.engine.whenIdle();
    expect(remote.writes).toHaveLength(1);

    a.local.put(game("Bob", 2_000_000, { durationMs: 1, log: "L2" }));
    await a.engine.whenIdle();
    await b.engine.whenIdle();
    const corrected = { durationMs: 60, log: "L2", seats: [{ name: "Bob", winner: true }] };
    expect(remote.docs.get("g1")?.data).toEqual(corrected);
    expect(b.local.rows.get("g1")?.data).toEqual(corrected);
    // A device without the snapshot corrects the seats and leaves the cloud's snapshot alone.
    b.local.put({
      id: "g1",
      updatedAt: 4_900_000,
      data: { durationMs: 60, seats: [{ name: "Kim", winner: true }] },
    });
    await b.engine.whenIdle();
    await a.engine.whenIdle();
    expect(remote.docs.get("g1")?.data).toEqual({
      ...corrected,
      seats: [{ name: "Kim", winner: true }],
    });
    expect(a.local.rows.get("g1")?.data).toMatchObject({ seats: [{ name: "Kim", winner: true }] });
    a.engine.stop();
    b.engine.stop();
  });

  // @req SYNC-003
  it("a device that knew nothing of a correction doesn't undo it", async () => {
    const remote = new MemoryRemote();
    const seats = (name: string) => ({ seats: [{ name, winner: true }] });
    remote.serverWrite({ id: "g1", deleted: false, data: seats("Bob"), updatedAt: 3_000_000 });
    // Signed in again: the same game as it was played, without a sync state.
    const b = device(remote, { correct: correctedRecord });
    b.local.put({ id: "g1", updatedAt: 1_000_000, data: seats("Dana") });
    await start(b);
    expect(b.local.rows.get("g1")?.data).toEqual(seats("Bob"));
    expect(remote.writes).toHaveLength(0);
    b.engine.stop();
  });

  it("noDeletes collections never push tombstones for missing local items", async () => {
    const remote = new MemoryRemote();
    const a = device(remote, { noDeletes: true });
    await a.engine.start();
    a.local.put(item("user", "x", 1));
    await a.engine.whenIdle();
    expect(remote.writes).toHaveLength(1);
    a.local.remove("user");
    await a.engine.whenIdle();
    expect(remote.writes).toHaveLength(1);
    remote.serverWrite({ id: "user", deleted: false, data: { name: "y" } });
    await a.engine.whenIdle();
    expect(a.local.rows.get("user")?.data).toEqual({ name: "y" });
    a.engine.stop();
  });

  // @req SYNC-004
  it("reports Synced only once every collection finished reconciling", async () => {
    const slowRemote = new MemoryRemote();
    slowRemote.serverWrite({ id: "r1", deleted: false, data: { name: "R" } });
    const slowLocal = new MemoryLocal();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const apply = slowLocal.apply.bind(slowLocal);
    slowLocal.apply = async (i) => {
      await gate;
      return apply(i);
    };
    const engine = createSyncEngine({
      scope: "u1",
      collections: [
        { name: "slow", local: slowLocal, remote: slowRemote },
        { name: "fast", local: new MemoryLocal(), remote: new MemoryRemote() },
      ],
      kv: new MemoryKv(),
      network: new MemoryNetwork(),
      debounceMs: 0,
    });
    await engine.start();
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 2));
    expect(engine.status()).toMatchObject({ state: "syncing", lastSyncedAt: null });
    release();
    await engine.whenIdle();
    expect(slowLocal.rows.has("r1")).toBe(true);
    expect(engine.status().state).toBe("idle");
    expect(engine.status().lastSyncedAt).not.toBeNull();
    engine.stop();
  });

  it("start is idempotent and flush is a no-op when stopped", async () => {
    const remote = new MemoryRemote();
    const a = device(remote);
    await a.engine.start();
    await a.engine.start();
    expect(remote.listenerCount).toBe(1);
    a.engine.stop();
    await a.engine.flush();
    expect(a.engine.status().state).toBe("idle");
  });
});

/** Several devices or restarts of one device, over one cloud. */
describe("the cloud copy survives", () => {
  const MIN = 60_000;
  // @req SYNC-002
  it("a table that was cleared is downloaded again, never deleted from the cloud", async () => {
    const remote = new MemoryRemote();
    const a = device(remote);
    for (const id of ["p1", "p2", "p3", "p4"]) a.local.put(item(id, id, 10));
    await start(a);
    a.local.lose();
    await a.engine.whenIdle();
    expect([...remote.docs.values()].filter((d) => d.deleted)).toEqual([]);
    expect([...a.local.rows.keys()].sort()).toEqual(["p1", "p2", "p3", "p4"]);
    expect(a.logs.some((l) => l.includes("suddenly empty"))).toBe(true);
    // One lost row next to a real delete: only the real delete is sent.
    a.local.lose("p1");
    a.local.remove("p2");
    await a.engine.whenIdle();
    expect(remote.docs.get("p1")?.deleted).toBe(false);
    expect(remote.docs.get("p2")?.deleted).toBe(true);
    expect([...a.local.rows.keys()].sort()).toEqual(["p1", "p3", "p4"]);
    a.engine.stop();
  });

  // @req SYNC-002
  it("the user can still delete every document, one restart later too", async () => {
    const remote = new MemoryRemote();
    const a = device(remote);
    for (const id of ["p1", "p2", "p3"]) a.local.put(item(id, id, 10));
    await start(a);
    a.net.set(false);
    for (const id of ["p1", "p2", "p3"]) a.local.remove(id, 20);
    await a.engine.whenIdle();
    a.engine.stop();
    const b = device(remote, { kv: a.kv, local: a.local });
    await start(b);
    expect([...remote.docs.values()].every((d) => d.deleted)).toBe(true);
    expect(b.local.rows.size).toBe(0);
    b.engine.stop();
  });

  it("an undone delete is not sent", async () => {
    const remote = new MemoryRemote();
    const a = device(remote);
    a.local.put(item("p1", "x", 10));
    await start(a);
    a.net.set(false);
    a.local.remove("p1");
    await a.engine.whenIdle();
    a.local.put(item("p1", "x", 10));
    await a.engine.whenIdle();
    a.net.set(true);
    await a.engine.whenIdle();
    expect(remote.docs.get("p1")?.deleted).toBe(false);
    expect(a.local.deleted.size).toBe(0);
    a.engine.stop();
  });

  // @req AUTH-004
  it("stops when another tab clears the sync state, without deleting or restoring", async () => {
    const remote = new MemoryRemote();
    const kv = new MemoryKv();
    const local = new MemoryLocal();
    let halted = 0;
    const tab = createSyncEngine({
      scope: "u1",
      collections: [{ name: "profiles", local, remote }],
      kv,
      network: new MemoryNetwork(),
      debounceMs: 0,
      onHalted: () => (halted += 1),
    });
    for (const id of ["p1", "p2", "p3"]) local.put(item(id, id, 10));
    await tab.start();
    await tab.whenIdle();
    kv.map.clear();
    local.lose();
    await tab.whenIdle();
    expect(halted).toBe(1);
    expect(tab.status().state).toBe("idle");
    expect([...remote.docs.values()].some((d) => d.deleted)).toBe(false);
    expect(local.rows.size).toBe(0);
    expect(kv.map.size).toBe(0); // and it writes nothing back
    expect(remote.listenerCount).toBe(0);
  });

  // @req SYNC-002
  it("an old offline edit does not overwrite a newer edit from another device", async () => {
    const remote = new MemoryRemote();
    const now = () => remote.clock;
    const kv = new MemoryKv();
    const local = new MemoryLocal();
    const net = new MemoryNetwork();
    const other = { local: new MemoryLocal(), remote: new MemoryRemote() };
    const engineOf = () =>
      createSyncEngine({
        scope: "u1",
        // The first collection confirms first and flushes the queue as soon as it can.
        collections: [
          { name: "profiles", ...other },
          { name: "setups", local, remote },
        ],
        kv,
        network: net,
        debounceMs: 0,
        now,
      });
    remote.serverWrite({ id: "s1", deleted: false, data: { name: "v1" } });
    const monday = engineOf();
    await monday.start();
    await monday.whenIdle();
    net.set(false);
    remote.clock += MIN;
    local.put(item("s1", "Monday, offline", remote.clock));
    await monday.whenIdle();
    expect(monday.status().pending).toBe(1);
    monday.stop();
    remote.clock += MIN;
    remote.serverWrite({ id: "s1", deleted: false, data: { name: "Tuesday" } });
    remote.clock += MIN;
    net.set(true);
    const wednesday = engineOf();
    await wednesday.start();
    await wednesday.whenIdle();
    expect(remote.docs.get("s1")?.data).toEqual({ name: "Tuesday" });
    expect(local.rows.get("s1")?.data).toEqual({ name: "Tuesday" });
    expect(remote.writes).toEqual([]);
    expect(wednesday.status()).toMatchObject({ state: "idle", pending: 0 });
    wednesday.stop();
  });

  // @req SYNC-002
  it("after a reconnect, nothing is sent before the server's current state is known", async () => {
    const remote = new MemoryRemote();
    const a = device(remote, { now: () => remote.clock });
    a.local.put(item("p1", "v1", 10));
    await start(a);
    a.net.set(false);
    a.local.put(item("p1", "offline edit", remote.clock));
    await a.engine.whenIdle();
    // The other device's edit isn't announced to this one while it is offline.
    remote.clock += MIN;
    remote.docs.set("p1", {
      id: "p1",
      deleted: false,
      data: { name: "newer edit" },
      updatedAt: remote.clock,
    });
    a.net.set(true);
    await a.engine.whenIdle();
    expect(remote.docs.get("p1")?.data).toEqual({ name: "newer edit" });
    expect(a.local.rows.get("p1")?.data).toEqual({ name: "newer edit" });
    a.engine.stop();
  });

  // @req SYNC-002
  it("a write that finds a newer version in the cloud compares again instead", async () => {
    const remote = new MemoryRemote();
    const a = device(remote, { now: () => remote.clock });
    a.local.put(item("p1", "v1", 10));
    await start(a);
    const emit = remote.emit.bind(remote);
    remote.emit = () => {}; // the listener is behind
    remote.clock += MIN;
    remote.serverWrite({ id: "p1", deleted: false, data: { name: "newest" } });
    a.local.put(item("p1", "older edit", remote.clock - MIN / 2));
    await a.engine.whenIdle();
    expect(remote.docs.get("p1")?.data).toEqual({ name: "newest" });
    expect(a.local.rows.get("p1")?.data).toEqual({ name: "newest" });
    // A late snapshot from before that version changes nothing.
    remote.docs.delete("p1");
    emit();
    await a.engine.whenIdle();
    expect(a.local.rows.get("p1")?.data).toEqual({ name: "newest" });
    a.engine.stop();
  });

  // @req SYNC-002
  it("a document this version can't read is neither deleted here nor overwritten", async () => {
    const remote = new MemoryRemote();
    const a = device(remote, { now: () => remote.clock });
    a.local.put(item("p1", "Alice", 10));
    await start(a);
    remote.unreadable.add("p1");
    remote.serverWrite({ id: "p1", deleted: false, data: { name: "Alice", pronouns: "she" } });
    await a.engine.whenIdle();
    expect(a.local.rows.get("p1")?.data).toEqual({ name: "Alice" });
    const writes = remote.writes.length;
    a.local.put(item("p1", "Alicia", remote.clock));
    await a.engine.whenIdle();
    expect(remote.writes.length).toBe(writes);
    remote.unreadable.delete("p1");
    remote.emit();
    await a.engine.whenIdle();
    expect(remote.writes.length).toBe(writes + 1); // readable again: the edit goes out
    remote.hardDelete("p1");
    await a.engine.whenIdle();
    expect(a.local.rows.has("p1")).toBe(false); // truly gone
    a.engine.stop();
  });

  // @req SYNC-002
  it("a device with a wrong clock still compares edits by when they really happened", async () => {
    const remote = new MemoryRemote();
    const behind = 60 * MIN;
    const a = device(remote, { now: () => remote.clock - behind });
    a.local.put(item("p1", "v1", 10));
    await start(a); // the first write tells how far this clock is off
    a.net.set(false);
    remote.clock += MIN;
    remote.serverWrite({ id: "p1", deleted: false, data: { name: "other device" } });
    remote.clock += MIN;
    a.local.put(item("p1", "one minute later", remote.clock - behind));
    await a.engine.whenIdle();
    a.net.set(true);
    await a.engine.whenIdle();
    expect(remote.docs.get("p1")?.data).toEqual({ name: "one minute later" });
    a.engine.stop();
  });

  // @req SYNC-003
  it("refused documents are tried again on later starts (a few times) and on request", async () => {
    const remote = new MemoryRemote();
    const denied = Object.assign(new Error("denied"), { code: "permission-denied" });
    const kv = new MemoryKv();
    const local = new MemoryLocal();
    local.put(item("g1", "game", 10));
    let tried = 0;
    const write = remote.write.bind(remote);
    remote.write = (i, seen) => {
      tried += 1;
      return write(i, seen);
    };
    remote.failWith = denied;
    for (let n = 1; n <= 7; n++) {
      const d = device(remote, { kv, local, correct: asStored });
      await start(d);
      await d.engine.reconcileAll();
      await d.engine.whenIdle();
      expect(tried).toBe(Math.min(n, 5)); // once per start, then it pauses for a day
      d.engine.stop();
    }
    remote.failWith = null;
    const c = device(remote, { kv, local, correct: asStored });
    await start(c);
    expect(remote.docs.has("g1")).toBe(false);
    await c.engine.retryRefused("profiles");
    await c.engine.whenIdle();
    expect(remote.docs.has("g1")).toBe(true);
    expect(c.engine.status().error).toBeNull();
    c.engine.stop();
  });

  it("stops asking after a few refusals in a row", async () => {
    const remote = new MemoryRemote();
    remote.failWith = Object.assign(new Error("denied"), { code: "permission-denied" });
    const a = device(remote, { correct: asStored });
    for (let i = 0; i < 40; i++) a.local.put(item(`g${i}`, `game ${i}`, 10));
    await start(a);
    expect(a.logs.filter((l) => l.includes("rejected"))).toHaveLength(5);
    expect(a.engine.status()).toMatchObject({ state: "error", pending: 0, error: "denied" });
    remote.failWith = null;
    await a.engine.retryRefused();
    await a.engine.whenIdle();
    expect(remote.docs.size).toBe(40);
    a.engine.stop();
  });

  it("an edit made while an earlier one is being refused is still sent", async () => {
    const remote = new MemoryRemote();
    const a = device(remote);
    await start(a);
    const write = remote.write.bind(remote);
    remote.write = async (i, seen) => {
      if (i.data.name !== "bad") return write(i, seen);
      a.local.put(item("p1", "good", 2));
      await a.engine.reconcileAll();
      throw Object.assign(new Error("denied"), { code: "permission-denied" });
    };
    a.local.put(item("p1", "bad", 1));
    await a.engine.whenIdle();
    expect(remote.docs.get("p1")?.data).toEqual({ name: "good" });
    a.engine.stop();
  });

  it("a newer version this app can't read, found by a write, stops that write only", async () => {
    const remote = new MemoryRemote();
    const a = device(remote);
    a.local.put(item("p1", "Alice", 10));
    await start(a);
    const emit = remote.emit.bind(remote);
    remote.emit = () => {}; // the listener is behind
    remote.unreadable.add("p1");
    remote.serverWrite({ id: "p1", deleted: false, data: { name: "Alice", pronouns: "she" } });
    remote.emit = () => {
      if (remote.docs.has("p2")) emit();
    };
    a.local.put(item("p1", "Alicia", 5_000_000));
    a.local.put(item("p2", "Bob", 5_000_000));
    await a.engine.whenIdle();
    expect(remote.docs.get("p1")?.data).toHaveProperty("pronouns");
    expect(remote.docs.has("p2")).toBe(true);
    expect(a.engine.status()).toMatchObject({ state: "idle", pending: 0 });
    a.engine.stop();
  });

  // @req SYNC-003
  it("a collection can join and leave while the engine runs", async () => {
    const remote = new MemoryRemote();
    const a = device(new MemoryRemote());
    const games = { name: "records", local: new MemoryLocal(), remote, correct: asStored };
    games.local.put(item("mine", "local game", 10));
    remote.serverWrite({ id: "theirs", deleted: false, data: { name: "cloud game" } });
    await start(a);
    await a.engine.addCollection(games);
    await a.engine.addCollection(games);
    await a.engine.whenIdle();
    expect(remote.docs.has("mine")).toBe(true);
    expect(games.local.rows.has("theirs")).toBe(true);
    expect(remote.listenerCount).toBe(1);
    await a.engine.removeCollection("records");
    games.local.put(item("later", "x", 20));
    remote.serverWrite({ id: "theirs", deleted: true, data: { name: "cloud game" } });
    await a.engine.whenIdle();
    expect(remote.listenerCount).toBe(0);
    expect(remote.docs.has("later")).toBe(false);
    expect(games.local.rows.has("theirs")).toBe(true);
    expect(a.engine.status()).toMatchObject({ state: "idle", pending: 0 });
    await a.engine.addCollection(games);
    await a.engine.whenIdle();
    expect(remote.docs.has("later")).toBe(true);
    expect(games.local.rows.has("theirs")).toBe(false);
    a.engine.stop();
  });

  // @req SYNC-002
  it("`merge` combines two edits of one document", async () => {
    const remote = new MemoryRemote();
    const local = new MemoryLocal();
    const net = new MemoryNetwork();
    const engine = createSyncEngine({
      scope: "u1",
      collections: [
        {
          name: "settings",
          local,
          remote,
          noDeletes: true,
          merge: (l, r, base) => ({ ...base, ...r, ...(l.a !== base?.a ? { a: l.a! } : {}) }),
        },
      ],
      kv: new MemoryKv(),
      network: net,
      debounceMs: 0,
      now: () => remote.clock,
    });
    local.put({ id: "user", updatedAt: 1, data: { a: 1, b: 1 } });
    await engine.start();
    await engine.whenIdle();
    net.set(false);
    local.put({ id: "user", updatedAt: remote.clock, data: { a: 2, b: 1 } });
    remote.serverWrite({ id: "user", deleted: false, data: { a: 1, b: 2 } });
    await engine.whenIdle();
    net.set(true);
    await engine.whenIdle();
    expect(remote.docs.get("user")?.data).toEqual({ a: 2, b: 2 });
    expect(local.rows.get("user")?.data).toEqual({ a: 2, b: 2 });
    expect(remote.writes).toHaveLength(2); // the first upload and one merged write
    engine.stop();
  });
});

describe("saved sync state", () => {
  class CountingKv extends MemoryKv {
    written = 0;
    override async set(key: string, value: unknown) {
      this.written += JSON.stringify(value).length;
      await super.set(key, value);
    }
    override async batch(changes: readonly (readonly [string, unknown])[]) {
      for (const [, v] of changes) this.written += v === undefined ? 0 : JSON.stringify(v).length;
      await super.batch(changes);
    }
  }

  it("uploading history writes each game a constant number of times", async () => {
    const remote = new MemoryRemote();
    const kv = new CountingKv();
    const a = device(remote, { kv, correct: asStored });
    const games = 60;
    const log = "x".repeat(10_000);
    for (let i = 0; i < games; i++)
      a.local.rows.set(`g${i}`, { id: `g${i}`, updatedAt: i, deleted: false, data: { log } });
    await a.engine.start();
    await a.engine.whenIdle();
    expect(remote.docs.size).toBe(games);
    expect(kv.written).toBeLessThan(games * log.length * 4); // was ~games² / 2 per game
    a.engine.stop();
  });

  const shadow = (name: string, remote: number, deleted = false) => ({
    data: { name },
    deleted,
    local: 10,
    remote,
  });
  const older = (entries: Record<string, unknown>, queue: unknown[] = []) => {
    const kv = new MemoryKv();
    kv.map.set(kvKeys.legacyShadow("u1", "profiles"), entries);
    kv.map.set(kvKeys.legacyRejected("u1", "profiles"), { p9: "x" });
    kv.map.set(kvKeys.legacyQueue("u1"), queue);
    return kv;
  };

  it("converts the state of an older version: nothing is sent or deleted again", async () => {
    const remote = new MemoryRemote();
    remote.serverWrite({ id: "p1", deleted: false, data: { name: "A" }, updatedAt: 1_500_000 });
    const kv = older({ p1: shadow("A", 1_500_000), gone: shadow("G", 1_400_000) });
    const local = new MemoryLocal();
    local.put(item("p1", "A", 10));
    local.put(item("gone", "G", 10)); // hard-deleted in the cloud since
    const a = device(remote, { kv, local });
    await a.engine.start();
    await a.engine.whenIdle();
    expect(remote.writes).toEqual([]);
    expect([...local.rows.keys()]).toEqual(["p1"]);
    expect([...kv.map.keys()].filter((k) => /queue|shadow|rejected/.test(k))).toEqual([]);
    expect([...(await readShadows(kv, "u1", "profiles")).keys()]).toEqual(["p1"]);
    a.engine.stop();
  });

  it("after a return to the older version, the later state of each document counts", async () => {
    const kv = older({ p1: shadow("new", 300), p2: shadow("old", 100) });
    kv.map.set(kvKeys.doc("u1", "profiles", "p1"), shadow("old", 200));
    kv.map.set(kvKeys.doc("u1", "profiles", "p2"), shadow("new", 200));
    const both = await readShadows(kv, "u1", "profiles");
    expect([...both.values()].map((s) => s.data.name)).toEqual(["new", "new"]);
  });

  it("keeps single queued deletes of an older version, but not a full sweep", async () => {
    const run = async (deletes: string[]) => {
      const remote = new MemoryRemote();
      const ids = ["p1", "p2", "p3"];
      for (const id of ids) remote.serverWrite({ id, deleted: false, data: { name: id } });
      const entries = ids.map((id) => [id, shadow(id, remote.docs.get(id)!.updatedAt)]);
      const kv = older(
        Object.fromEntries(entries),
        deletes.map((id) => ({
          c: "profiles",
          id,
          deleted: true,
          data: { name: id },
          updatedAt: 2_000_000,
        })),
      );
      const local = new MemoryLocal();
      for (const id of ids) if (!deletes.includes(id)) local.put(item(id, id, 10));
      const a = device(remote, { kv, local });
      await a.engine.start();
      await a.engine.whenIdle();
      a.engine.stop();
      return [...remote.docs.values()].filter((d) => d.deleted).map((d) => d.id);
    };
    expect(await run(["p2"])).toEqual(["p2"]);
    expect(await run(["p1", "p2", "p3"])).toEqual([]);
  });
});

describe("isTransientError", () => {
  it("classifies Firestore codes and network errors", () => {
    expect(isTransientError({ code: "unavailable" })).toBe(true);
    expect(isTransientError({ code: "firestore/deadline-exceeded" })).toBe(true);
    expect(isTransientError({ code: "permission-denied" })).toBe(false);
    expect(isTransientError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isTransientError(new Error("nope"))).toBe(false);
    expect(isTransientError("x")).toBe(false);
  });
});

describe("describeSyncStatus", () => {
  const base = { state: "idle" as const, lastSyncedAt: 0, pending: 0, error: null, active: true };
  it("maps engine status to the SYNC-004 line", () => {
    expect(describeSyncStatus({ ...base, active: false }).key).toBe("account.sync.off");
    expect(describeSyncStatus({ ...base, state: "error", error: "x" })).toEqual({
      key: "account.sync.error",
      error: "x",
    });
    expect(describeSyncStatus({ ...base, state: "error" })).toEqual({
      key: "account.sync.error",
      error: "",
    });
    expect(describeSyncStatus({ ...base, state: "syncing", pending: 2 })).toEqual({
      key: "account.sync.syncing",
      pending: 2,
    });
    expect(describeSyncStatus({ ...base, lastSyncedAt: null }).key).toBe("account.sync.syncing");
    expect(describeSyncStatus(base, 30_000).key).toBe("account.sync.syncedNow");
    expect(describeSyncStatus(base, 150_000)).toEqual({ key: "account.sync.synced", minutes: 2 });
  });
});
