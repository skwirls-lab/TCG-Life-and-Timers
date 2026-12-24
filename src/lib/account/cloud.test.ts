// @req AUTH-003 @req AUTH-004 @req AUTH-005 @req SYNC-004 @req ARCH-007
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAuthForTests, signInForTests, signOut, useAuth } from "@/lib/auth/store";
import type { AuthDriver, AuthUser } from "@/lib/auth/types";
import { TcgDb } from "@/lib/db";
import type { ChannelLike } from "@/lib/db/tabGuard";
import { startUserSync } from "@/lib/sync/cloudSync";
import { useSyncStatus } from "@/lib/sync/status";
import { FakeFirestore } from "../../../tests/sync/fakeFirestore";
import {
  deleteMyAccount,
  REMOVAL_KEY,
  removeMyData,
  resetCloudForTests,
  resolveMerge,
  startCloud,
  unsavedData,
  useCloud,
  type CloudDeps,
} from "./cloud";
import { LINKED_UID_KEY } from "./keys";
import { createPeers } from "./peers";

const callable = vi.fn(async () => ({ data: { ok: true } }));
const closeFirestore = vi.fn(async () => {});
vi.mock("firebase/functions", () => ({ httpsCallable: () => callable }));
vi.mock("@/lib/firebase/client", () => ({
  getFunctionsClient: async () => ({}),
  getDb: async () => null,
  getFirebaseApp: async () => null,
  closeFirestore: () => closeFirestore(),
}));

const user = (uid: string): AuthUser => ({
  uid,
  email: `${uid}@example.com`,
  displayName: "Alice",
  photoURL: null,
  isAnonymous: false,
});

/** Tabs of one browser: a message reaches every other open channel, a little later. */
function fakeChannels() {
  const open = new Set<ChannelLike>();
  return {
    open: (): ChannelLike => {
      const ch: ChannelLike = {
        onmessage: null,
        postMessage: (data) => {
          for (const other of open)
            if (other !== ch) setTimeout(() => other.onmessage?.({ data }), 0);
        },
        close: () => void open.delete(ch),
      };
      open.add(ch);
      return ch;
    },
  };
}

class Driver implements AuthDriver {
  user: AuthUser | null = null;
  cbs = new Set<(u: AuthUser | null) => void>();
  onAuthStateChanged(cb: (u: AuthUser | null) => void) {
    this.cbs.add(cb);
    queueMicrotask(() => cb(this.user));
    return () => this.cbs.delete(cb);
  }
  async completeRedirect() {}
  async signInWithGoogle() {}
  async signInAnonymously(): Promise<AuthUser> {
    throw new Error("unused");
  }
  async signOut() {
    this.set(null);
  }
  currentUser() {
    return this.user;
  }
  async signInForTests(email: string, uid = "u1") {
    this.set({ ...user(uid), email });
  }
  set(u: AuthUser | null) {
    this.user = u;
    for (const cb of this.cbs) cb(u);
  }
}

const until = async (cond: () => boolean | Promise<boolean>, ms = 4000) => {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
};

const ts = (s: number) => ({ seconds: s, nanoseconds: 0 });
let db: TcgDb;
let fake: FakeFirestore;
let driver: Driver;
let n = 0;
const reload = vi.fn(async () => {});
const artStart = vi.fn(async () => {});
const payStart = vi.fn(async () => {});

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "1");
  db = new TcgDb(`cloud-${++n}`);
  await db.open();
  fake = new FakeFirestore();
  artStart.mockClear();
  payStart.mockClear();
  resetCloudForTests();
  driver = new Driver();
  resetAuthForTests({
    cloudConfigured: () => true,
    loadDriver: async () => driver,
    preferRedirect: () => false,
  });
});
afterEach(async () => {
  await signOut().catch(() => {});
  resetCloudForTests();
  resetAuthForTests();
  vi.unstubAllEnvs();
  db.close();
  await db.delete();
});

function start(overrides: Partial<CloudDeps> = {}) {
  return startCloud({
    loadFirestore: async () => ({ fs: fake.api(), firestore: fake.db }),
    db: () => db,
    historySync: () => false,
    reloadSettings: reload,
    startArtCloud: artStart,
    startPayments: payStart,
    settleMs: 0,
    ...overrides,
  });
}

describe("startCloud", () => {
  it("is idempotent and does nothing for guests", async () => {
    await Promise.all([start(), start()]);
    expect(useAuth.getState()).toMatchObject({ status: "signedOut", initialized: true });
    expect(useSyncStatus.getState().active).toBe(false);
    expect(artStart).not.toHaveBeenCalled(); // guests never load cloud art
  });

  // @req AUTH-003
  it("first sign-in with data on both sides asks, merges and starts syncing", async () => {
    await db.profiles.put({
      id: "l1",
      schemaVersion: 1,
      name: "Local",
      normalizedName: "local",
      color: "#fff",
      contrast: false,
      updatedAt: 5,
    });
    await db.games.put({ id: "active", schemaVersion: 1, updatedAt: 1, game: {} as never });
    await db.kv.put({ key: "activeGameId", value: "active" });
    await db.settings.put({ key: "app", value: { theme: "light" }, updatedAt: 1 });
    fake.docs.set("users/u1/profiles/r1", {
      name: "Cloud",
      normalizedName: "cloud",
      color: "#000",
      contrast: true,
      updatedAt: ts(10),
    });
    await start();
    await signInForTests("alice@example.com");
    await until(() => useCloud.getState().mergePrompt !== null);
    expect(useCloud.getState().mergePrompt).toMatchObject({
      needsChoice: true,
      counts: { local: 1, remote: 1 },
    });
    resolveMerge("merge");
    await until(() => fake.docs.has("users/u1/profiles/l1"));
    await until(async () => (await db.profiles.get("r1")) !== undefined);
    await until(
      () =>
        useSyncStatus.getState().state === "idle" && useSyncStatus.getState().lastSyncedAt !== null,
    );
    expect(useSyncStatus.getState().active).toBe(true);
    expect((await db.kv.get(LINKED_UID_KEY))?.value).toBe("u1");
    expect(fake.docs.get("users/u1")).toMatchObject({ displayName: "Alice" });
    // @req ART-022 cloud art starts once the account's sync engine runs
    expect(artStart).toHaveBeenCalledTimes(1);
    expect(payStart).toHaveBeenCalledTimes(1); // entitlement sync starts with account sync

    // AUTH-004: sign out and remove data; the active game stays.
    await signOut({ removeLocalData: true });
    expect(await db.profiles.count()).toBe(0);
    expect(await db.games.get("active")).toBeDefined();
    expect(useSyncStatus.getState().active).toBe(false);
    expect(await db.kv.get(LINKED_UID_KEY)).toBeUndefined();
    expect(reload).toHaveBeenCalled();
    // Nothing was tombstoned in the cloud by clearing the device.
    expect(fake.docs.get("users/u1/profiles/l1")).not.toHaveProperty("deleted");
  });

  it("cloudOnly replaces local data with the cloud copy", async () => {
    await db.profiles.put({
      id: "l1",
      schemaVersion: 1,
      name: "Local",
      normalizedName: "local",
      color: "#fff",
      contrast: false,
      updatedAt: 5,
    });
    fake.docs.set("users/u1/profiles/r1", {
      name: "Cloud",
      normalizedName: "cloud",
      color: "#000",
      contrast: true,
      updatedAt: ts(10),
    });
    await start();
    await signInForTests("alice@example.com");
    await until(() => useCloud.getState().mergePrompt !== null);
    resolveMerge("cloudOnly");
    await until(async () => (await db.profiles.get("r1")) !== undefined);
    expect(await db.profiles.get("l1")).toBeUndefined();
    expect(fake.docs.has("users/u1/profiles/l1")).toBe(false);
  });

  it("signing out while the merge prompt is open cancels it", async () => {
    await db.profiles.put({
      id: "l1",
      schemaVersion: 1,
      name: "Local",
      normalizedName: "local",
      color: "#fff",
      contrast: false,
      updatedAt: 5,
    });
    fake.docs.set("users/u1/profiles/r1", {
      name: "Cloud",
      normalizedName: "cloud",
      color: "#000",
      contrast: true,
      updatedAt: ts(10),
    });
    await start();
    await signInForTests("alice@example.com");
    await until(() => useCloud.getState().mergePrompt !== null);
    await signOut();
    expect(useCloud.getState()).toMatchObject({ mergePrompt: null, phase: "idle" });
    expect(await db.profiles.count()).toBe(1);
    expect(artStart).not.toHaveBeenCalled(); // no account sync → no cloud art
  });

  // @req ART-022
  it("a cloud-art start failure does not stop account sync", async () => {
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    artStart.mockRejectedValueOnce(new Error("no storage"));
    await start();
    await signInForTests("alice@example.com");
    await until(() => artStart.mock.calls.length === 1);
    await until(() => useSyncStatus.getState().lastSyncedAt !== null);
    expect(useSyncStatus.getState()).toMatchObject({ active: true, state: "idle" });
    expect(useCloud.getState().phase).toBe("syncing");
  });

  it("a returning user skips the merge and syncs directly; failures surface as errors", async () => {
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    await db.profiles.put({
      id: "l1",
      schemaVersion: 1,
      name: "Local",
      normalizedName: "local",
      color: "#fff",
      contrast: false,
      updatedAt: 5,
    });
    fake.failWrites = Object.assign(new Error("denied"), { code: "permission-denied" });
    await start();
    await signInForTests("alice@example.com");
    await until(() => useSyncStatus.getState().state === "error");
    expect(useCloud.getState().mergePrompt).toBeNull();
    expect(useSyncStatus.getState().error).toBe("denied");
  });

  it("reports a startup failure", async () => {
    await startCloud({
      loadFirestore: () => Promise.reject(new Error("no firestore")),
      db: () => db,
      historySync: () => false,
      reloadSettings: reload,
    });
    await signInForTests("alice@example.com");
    await until(() => useSyncStatus.getState().state === "error");
    expect(useSyncStatus.getState().error).toBe("no firestore");
  });

  // @req AUTH-005
  it("deleteMyAccount calls deleteUserData, signs out and clears the device", async () => {
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    await db.profiles.put({
      id: "l1",
      schemaVersion: 1,
      name: "Local",
      normalizedName: "local",
      color: "#fff",
      contrast: false,
      updatedAt: 5,
    });
    await start();
    await signInForTests("alice@example.com");
    await until(() => useSyncStatus.getState().active);
    await deleteMyAccount();
    expect(callable).toHaveBeenCalledWith({});
    expect(useAuth.getState().user).toBeNull();
    expect(await db.profiles.count()).toBe(0);
  });
});

const profile = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  schemaVersion: 1,
  name: id,
  normalizedName: id,
  color: "#fff",
  contrast: false,
  updatedAt: 5,
  ...over,
});
const game = (id: string) => ({
  id,
  schemaVersion: 1,
  presetId: "mtg.commander",
  game: "Magic",
  startedAt: 1000,
  endedAt: 2000,
  durationMs: 1000,
  seats: [{ name: "A", winner: true }],
});
const cloudGame = () => {
  const { id: _id, ...data } = game("x");
  return { ...data, updatedAt: ts(100) };
};
const synced = () =>
  until(
    () =>
      useSyncStatus.getState().state === "idle" && useSyncStatus.getState().lastSyncedAt !== null,
  );
const signIn = async (uid: string) => {
  const email = `${uid}@example.com`;
  await driver.signInForTests(email, uid);
};
const live = (path: string) => fake.docs.has(path) && fake.docs.get(path)!.deleted !== true;

/** `can('historySync')` as a switch, like the entitlement store. */
function proSwitch(on: boolean) {
  const listeners = new Set<() => void>();
  return {
    deps: {
      historySync: () => on,
      watchHistorySync: (cb: () => void) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    },
    listeners,
    set(v: boolean) {
      on = v;
      for (const l of listeners) l();
    },
  };
}

describe("history sync follows Pro", () => {
  // @req SYNC-003 @req ARCH-008
  it("starts when Pro turns on, stops when it turns off, without a restart", async () => {
    const pro = proSwitch(false);
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    await db.records.put(game("local"));
    fake.docs.set("users/u1/games/cloud", cloudGame());
    await start(pro.deps);
    await signIn("u1");
    await synced();
    expect(await db.records.count()).toBe(1);
    expect(fake.docs.has("users/u1/games/local")).toBe(false);

    pro.set(true);
    await until(() => fake.docs.has("users/u1/games/local"));
    await until(async () => (await db.records.count()) === 2);

    pro.set(false);
    await until(() => ![...fake.listeners].some((l) => l.ref.path === "users/u1/games"));
    await db.records.put(game("later"));
    await synced();
    expect(fake.docs.has("users/u1/games/later")).toBe(false);
    expect(await db.records.count()).toBe(3);

    pro.set(true);
    await until(() => fake.docs.has("users/u1/games/later"));
    await signOut();
    expect(pro.listeners.size).toBe(0);
  });
});

describe("signing out and removing the data", () => {
  // @req AUTH-004
  it("games the account doesn't have are kept unless the user says otherwise", async () => {
    const pro = proSwitch(false);
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    await db.records.put(game("g1"));
    await db.profiles.put(profile("p1"));
    await start(pro.deps);
    await signIn("u1");
    await synced();
    expect(live("users/u1/profiles/p1")).toBe(true);
    expect(await unsavedData()).toEqual({ records: ["g1"] });

    await signOut({ removeLocalData: true });
    expect(await db.profiles.count()).toBe(0);
    expect((await db.records.toArray()).map((r) => r.id)).toEqual(["g1"]);
    expect(live("users/u1/profiles/p1")).toBe(true);
    expect(useCloud.getState().removal).toBe("done");
    // What was kept is still u1's: signing in again continues, without questions.
    pro.set(true);
    await signIn("u1");
    await until(() => live("users/u1/games/g1"));
    await until(async () => (await db.profiles.count()) === 1);
    expect(useCloud.getState().mergePrompt).toBeNull();
    await synced();
    expect(await unsavedData()).toEqual({});

    // Everything is in the account now, so nothing has to stay.
    await signOut({ removeLocalData: true });
    expect(await db.records.count()).toBe(0);
    expect(await db.kv.count()).toBe(0);
    expect(live("users/u1/games/g1")).toBe(true);
  });

  it("`keep: nothing` removes the only copy too; a last change is sent first", async () => {
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    await db.records.put(game("g1"));
    await start();
    await signIn("u1");
    await synced();
    await db.profiles.put(profile("p1"));
    await signOut({ removeLocalData: true, keep: "nothing" });
    expect(live("users/u1/profiles/p1")).toBe(true);
    expect(await db.records.count()).toBe(0);
    expect(await db.profiles.count()).toBe(0);
  });

  // @req AUTH-004
  it("other tabs stop first, and what they still see is never deleted from the cloud", async () => {
    // Tab 2: its own connection and engine over the same database.
    const db2 = new TcgDb(db.name);
    await db2.open();
    const channels = fakeChannels();
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    await db.profiles.bulkPut(["p1", "p2", "p3", "p4"].map((id) => profile(id)));
    await start({ channel: channels.open });
    await signIn("u1");
    await synced();
    const tab2 = await startUserSync(
      { uid: "u1", displayName: null },
      {
        fs: fake.api(),
        firestore: fake.db,
        db: db2,
        historySync: false,
        debounceMs: 0,
        network: { isOnline: () => true, subscribe: () => () => {} },
      },
    );
    await tab2.whenIdle();
    const events: string[] = [];
    createPeers({
      channel: channels.open,
      onStop: async () => {
        await new Promise((r) => setTimeout(r, 50));
        events.push(`stopped with ${await db2.profiles.count()} profiles`);
        tab2.stop();
      },
      onChange: () => events.push("changed"),
    });
    await signOut({ removeLocalData: true });
    await until(() => events.length === 2);
    expect(events).toEqual(["stopped with 4 profiles", "changed"]);
    await new Promise((r) => setTimeout(r, 50));
    expect(["p1", "p2", "p3", "p4"].every((id) => live(`users/u1/profiles/${id}`))).toBe(true);
    expect(await db2.profiles.count()).toBe(0);
    db2.close();
  });

  it("a tab that can't be asked stops by itself (no channel)", async () => {
    const db2 = new TcgDb(db.name);
    await db2.open();
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    await db.profiles.bulkPut(["p1", "p2", "p3"].map((id) => profile(id)));
    await start();
    await signIn("u1");
    await synced();
    let halted = false;
    const tab2 = await startUserSync(
      { uid: "u1", displayName: null },
      {
        fs: fake.api(),
        firestore: fake.db,
        db: db2,
        historySync: false,
        debounceMs: 0,
        network: { isOnline: () => true, subscribe: () => () => {} },
        onHalted: () => (halted = true),
      },
    );
    await tab2.whenIdle();
    await signOut({ removeLocalData: true });
    await until(() => halted);
    expect(["p1", "p2", "p3"].every((id) => live(`users/u1/profiles/${id}`))).toBe(true);
    expect(await db.profiles.count()).toBe(0);
    db2.close();
  });

  it("this tab stops when another one asks, and does not start again while signed in", async () => {
    const channels = fakeChannels();
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    await start({ channel: channels.open });
    await signIn("u1");
    await synced();
    const other = createPeers({
      channel: channels.open,
      onStop: async () => {},
      onChange: () => {},
    });
    expect(await other.stopOthers({ answerMs: 10 })).toBe("stopped");
    expect(useSyncStatus.getState().active).toBe(false);
    expect(closeFirestore).toHaveBeenCalled();
    useAuth.setState({ error: "x" }); // any auth update
    await new Promise((r) => setTimeout(r, 20));
    expect(useSyncStatus.getState().active).toBe(false);
    driver.set(null); // the sign-out arrives here as well
    await signIn("u1");
    await synced();
    expect(useSyncStatus.getState().active).toBe(true);
    other.close();
  });

  // @req AUTH-002 @req AUTH-004
  it("a guest can remove everything", async () => {
    await db.profiles.put(profile("p1"));
    await db.records.put(game("g1"));
    await db.settings.put({ key: "app", value: { theme: "light" }, updatedAt: 1 });
    await start();
    expect(await unsavedData()).toEqual({ profiles: ["p1"], records: ["g1"] });
    await removeMyData();
    for (const table of [db.profiles, db.records, db.settings, db.kv])
      expect(await table.count()).toBe(0);
    expect(useCloud.getState().removal).toBe("done");
    expect(reload).toHaveBeenCalled();
  });

  it("an interrupted removal is finished on the next start", async () => {
    await db.profiles.put(profile("p1"));
    await db.records.bulkPut([game("g1"), game("g2")]);
    // Confirmed with p1 and g1 on the device (g2 stays); p2 was added since.
    const rows = { profiles: ["p1"], records: ["g1"] };
    await db.kv.put({ key: REMOVAL_KEY, value: { rows, owner: "u1" } });
    await db.profiles.put(profile("p2"));
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    driver.user = user("u1"); // closed before the sign-out went through
    await start();
    expect(useAuth.getState().user).toBeNull();
    expect((await db.profiles.toArray()).map((r) => r.id)).toEqual(["p2"]);
    expect((await db.records.toArray()).map((r) => r.id)).toEqual(["g2"]);
    expect(await db.kv.get(REMOVAL_KEY)).toBeUndefined();
    await signIn("u1");
    await synced(); // and signing in works again
  });

  it("reports a removal that failed", async () => {
    await start({ reloadSettings: () => Promise.reject(new Error("no")) });
    await expect(removeMyData()).rejects.toThrow("no");
    expect(useCloud.getState().removal).toBe("failed");
  });
});

describe("a shared phone", () => {
  const leaveDataOf = async (uid: string) => {
    await start();
    await signIn(uid);
    await db.profiles.put(profile("p1", { name: "Private" }));
    await until(() => live(`users/${uid}/profiles/p1`));
    await db.records.put(game("g1"));
    await synced();
    await signOut();
    expect(await db.profiles.count()).toBe(1); // kept by default
  };

  // @req AUTH-003
  it("the next account is asked before anything is uploaded; its own data can replace it", async () => {
    await leaveDataOf("alice");
    await signIn("bob");
    await until(() => useCloud.getState().mergePrompt !== null);
    expect(useCloud.getState().mergePrompt).toMatchObject({
      otherAccount: true,
      counts: { local: 2, remote: 0 },
      unsaved: { records: ["g1"] }, // the profile is in alice's account
    });
    expect([...fake.docs.keys()].filter((k) => k.startsWith("users/bob"))).toEqual([]);
    expect(await db.profiles.count()).toBe(1);
    resolveMerge("cloudOnly");
    await synced();
    expect(await db.profiles.count()).toBe(0);
    expect(await db.records.count()).toBe(0);
    expect([...fake.docs.keys()].filter((k) => k.startsWith("users/bob/"))).toEqual([]);
    expect(live("users/alice/profiles/p1")).toBe(true);
  });

  it("adding it to the account is a choice; signing out instead changes nothing", async () => {
    await leaveDataOf("alice");
    await signIn("bob");
    await until(() => useCloud.getState().mergePrompt !== null);
    await signOut();
    expect(await db.profiles.count()).toBe(1);
    expect((await db.kv.get(LINKED_UID_KEY))?.value).toBe("alice");
    await signIn("bob");
    await until(() => useCloud.getState().mergePrompt !== null);
    resolveMerge("merge");
    await until(() => live("users/bob/profiles/p1"));
    expect((await db.kv.get(LINKED_UID_KEY))?.value).toBe("bob");
  });

  it("after a sign-out by an older version, everything counts as possibly unsaved", async () => {
    await db.kv.put({ key: LINKED_UID_KEY, value: "alice" });
    await db.profiles.put(profile("p1"));
    await start();
    await signIn("bob");
    await until(() => useCloud.getState().mergePrompt !== null);
    expect(useCloud.getState().mergePrompt!.unsaved).toEqual({ profiles: ["p1"] });
  });
});

describe("deleting the account", () => {
  // @req AUTH-005
  it("keeps the game history when asked to, as a guest's", async () => {
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    await db.records.put(game("g1"));
    await db.profiles.put(profile("p1"));
    await start();
    await signIn("u1");
    await synced();
    await deleteMyAccount({ keepHistory: true });
    expect(await db.records.count()).toBe(1);
    expect(await db.profiles.count()).toBe(0);
    expect(await db.kv.get(LINKED_UID_KEY)).toBeUndefined();
  });

  it("goes on syncing when the server couldn't delete it", async () => {
    await db.kv.put({ key: LINKED_UID_KEY, value: "u1" });
    await start();
    await signIn("u1");
    await synced();
    callable.mockRejectedValueOnce(new Error("offline"));
    await expect(deleteMyAccount()).rejects.toThrow("offline");
    await synced();
    expect(useSyncStatus.getState().active).toBe(true);
  });
});
