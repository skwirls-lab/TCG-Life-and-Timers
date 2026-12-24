"use client";
/**
 * Cloud entry point: `startCloud()` = App Check + auth init + (when signed in with Google) the
 * guest → account merge, the sync engine and cloud art (ART-022). Idempotent; guests who never open an account
 * feature never load Firebase (AUTH-002, PERF-003).
 */
import { create } from "zustand";
import {
  configureAuth,
  initAuth,
  signInForTests,
  signOut,
  useAuth,
  type AuthState,
  type SignOutOptions,
} from "@/lib/auth/store";
import type { AuthUser } from "@/lib/auth/types";
import { getDb as getLocalDb, SYNCED_TABLES, type TcgDb } from "@/lib/db";
import type { ChannelLike } from "@/lib/db/tabGuard";
import { can } from "@/lib/entitlements/policy";
import { useEntitlements } from "@/lib/entitlements/store";
import { initAppCheck } from "@/lib/firebase/appCheck";
import { emulatorsEnabled, isCloudConfigured } from "@/lib/firebase/config";
import { deleteOfflineCache, deleteOfflineCacheLater } from "@/lib/firebase/offlineCache";
import {
  clearSyncState,
  setHistorySync,
  startUserSync,
  type StartSyncDeps,
} from "@/lib/sync/cloudSync";
import { dexieKv } from "@/lib/sync/dexieLocal";
import type { SyncEngine } from "@/lib/sync/engine";
import type { FirestoreApi } from "@/lib/sync/firestoreRemote";
import { useSyncStatus } from "@/lib/sync/status";
import { useGameStore } from "@/state/gameStore";
import { useSettingsStore } from "@/state/settingsStore";
import { deleteAccount as deleteAccountCore } from "./export";
import { LINKED_UID_KEY } from "./keys";
import { snapshotLocal, wipeLocalData } from "./localData";
import { allRows, countRows, findLocalOnly, type RowIds } from "./localOnly";
import {
  executeMerge,
  planMerge,
  renameProfilesInGame,
  type MergeChoice,
  type MergePlan,
} from "./merge";
import { browserAccountChannel, createPeers, type Peers } from "./peers";

/** B-7: the open game (and its undo snapshots) follows merged profile ids. */
export function applyProfileRenamesToOpenGame(plan: MergePlan): void {
  if (!plan.profileRenames.length) return;
  const renames = new Map(plan.profileRenames.map((r) => [r.from, r.to]));
  const s = useGameStore.getState().session;
  if (!s) return;
  const game = renameProfilesInGame(s.game, renames);
  if (game === s.game) return;
  const patch = (g: typeof game) => renameProfilesInGame(g, renames);
  useGameStore.setState({
    session: { ...s, game, past: s.past.map(patch), future: s.future.map(patch) },
  });
}

/**
 * kv key: what the last signed-out account had not synced yet (see `SignedOut`). Lets the next
 * sign-in on a shared device say what would be lost.
 */
export const SIGNED_OUT_KEY = "account:signedOut";
interface SignedOut {
  uid: string;
  at: number;
  localOnly: RowIds;
}

/** kv key: "Remove my data" was confirmed but hasn't finished yet (see `Removal`). */
export const REMOVAL_KEY = "account:removing";
interface Removal {
  /** The rows that were there when it was confirmed: anything added later isn't touched. */
  rows: RowIds;
  /** The account that rows left behind belong to (null: none stay, or they are a guest's). */
  owner: string | null;
}

interface CloudState {
  phase: "idle" | "merging" | "syncing";
  /** Set while waiting for the user's Merge / Keep cloud only choice (AUTH-003). */
  mergePrompt: MergePlan | null;
  /** Progress of "Remove my data from this device". */
  removal: "idle" | "working" | "done" | "failed";
}

export const useCloud = create<CloudState>(() => ({
  phase: "idle",
  mergePrompt: null,
  removal: "idle",
}));

let resolveChoice: ((c: MergeChoice | null) => void) | null = null;

/** Answer the merge prompt. */
export function resolveMerge(choice: MergeChoice): void {
  resolveChoice?.(choice);
}

function askChoice(plan: MergePlan): Promise<MergeChoice | null> {
  return new Promise((resolve) => {
    resolveChoice = (c) => {
      resolveChoice = null;
      useCloud.setState({ mergePrompt: null });
      resolve(c);
    };
    useCloud.setState({ mergePrompt: plan });
  });
}

export interface CloudDeps {
  loadFirestore: () => Promise<{
    fs: FirestoreApi;
    firestore: import("firebase/firestore").Firestore;
  } | null>;
  /** Close Firestore in this tab, so that its offline copy can be deleted. */
  closeFirestore: () => Promise<void>;
  /** Delete Firestore's offline copy (false = still in use; it is retried on the next start). */
  deleteOfflineCache: () => Promise<boolean>;
  db: () => TcgDb;
  historySync: () => boolean;
  /** Runs the callback whenever `historySync()` may have changed. */
  watchHistorySync: (onChange: () => void) => () => void;
  reloadSettings: () => Promise<unknown>;
  /** Start cloud art (ART-022): uploads/downloads follow the signed-in Google account. */
  startArtCloud: () => Promise<void>;
  /** Start entitlement sync (PAY). */
  startPayments: () => Promise<void>;
  /** Channel to the other open tabs (null = none). */
  channel: () => ChannelLike | null;
  /**
   * After signing out, how long tabs running an older app version get to notice it before the
   * data is removed (they don't answer the "stop" request).
   */
  settleMs: number;
}

const isVitest = () =>
  typeof process !== "undefined" && typeof process.env === "object" && !!process.env.VITEST;

const defaultDeps = (): CloudDeps => ({
  loadFirestore: async () => {
    const { getDb } = await import("@/lib/firebase/client");
    const firestore = await getDb();
    if (!firestore) return null;
    const fs = await import("firebase/firestore");
    return { fs, firestore };
  },
  closeFirestore: () => import("@/lib/firebase/client").then((m) => m.closeFirestore()),
  deleteOfflineCache: () => deleteOfflineCache(),
  db: getLocalDb,
  historySync: () => can(useEntitlements.getState(), "historySync"),
  watchHistorySync: (onChange) => useEntitlements.subscribe(onChange),
  reloadSettings: () => useSettingsStore.getState().load(),
  // Lazy: the art runtime (and Firebase Storage behind it) loads only for signed-in users.
  startArtCloud: () =>
    import("@/lib/art/cloudRuntime").then((m) => {
      m.watchArtCloud();
      void m.syncArtNow().catch(() => null); // images waited for the account to be settled
    }),
  startPayments: () =>
    import("@/lib/entitlements/sync").then((m) => {
      m.startPayments();
    }),
  channel: () => (isVitest() ? null : browserAccountChannel()),
  settleMs: 1200,
});

let deps: CloudDeps = defaultDeps();
let startPromise: Promise<void> | null = null;
let engine: SyncEngine | null = null;
let engineUid: string | null = null;
/** "Remove my data" in progress: a new sign-in waits for it. */
let removing: Promise<void> | null = null;
let unwatchHistory: (() => void) | null = null;
let flow: Promise<void> | null = null;
let flowUid: string | null = null;
let peers: Peers | null = null;
/** This account is being signed out (here or in another tab): don't start syncing it again. */
let leavingUid: string | null = null;
let leavingTimer: ReturnType<typeof setTimeout> | null = null;
/** If the other tab never finishes signing out, syncing resumes after this long. */
const LEAVING_MS = 120_000;

const warn = (msg: string, err?: unknown) => {
  if (process.env.NODE_ENV !== "test") console.warn(msg, err ?? "");
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Rows without a copy in `uid`'s account, for data that account left on this device. */
async function unsavedOf(db: TcgDb, uid: string): Promise<RowIds> {
  const all = await findLocalOnly(db, null);
  const info = (await db.kv.get(SIGNED_OUT_KEY))?.value as SignedOut | undefined;
  if (info?.uid !== uid) return all; // signed out by an older version: we can't know
  const out: RowIds = {};
  for (const table of SYNCED_TABLES) {
    const known = new Set(info.localOnly[table] ?? []);
    const candidates = all[table] ?? [];
    const rows = (await db.table(table).bulkGet(candidates)) as (StoredRow | undefined)[];
    const ids = candidates.filter((id, n) => known.has(id) || changedAt(rows[n]) > info.at);
    if (ids.length) out[table] = ids;
  }
  return out;
}

interface StoredRow {
  updatedAt?: unknown;
  endedAt?: unknown;
  meta?: { updatedAt?: unknown };
}
const changedAt = (row: StoredRow | undefined): number =>
  Math.max(
    0,
    ...[row?.updatedAt, row?.endedAt, row?.meta?.updatedAt].filter(
      (v): v is number => typeof v === "number",
    ),
  );

async function runAccountFlow(user: AuthUser): Promise<void> {
  await removing?.catch(() => {});
  const ctx = await deps.loadFirestore();
  if (!ctx) return;
  const db = deps.db();
  const kv = dexieKv(db);
  const linked = await kv.get(LINKED_UID_KEY);
  if (linked !== user.uid) {
    useCloud.setState({ phase: "merging" });
    const { fetchRemoteItems } = await import("@/lib/sync/firestoreRemote");
    const other = typeof linked === "string" ? linked : null;
    const plan = planMerge(
      await snapshotLocal(db),
      await fetchRemoteItems({ fs: ctx.fs, db: ctx.firestore, uid: user.uid, log: warn }),
      other ? { otherAccount: true, localOnly: await unsavedOf(db, other) } : {},
    );
    const choice = plan.needsChoice
      ? await askChoice(plan)
      : plan.otherAccount
        ? "cloudOnly" // nothing here but the other account's settings
        : "merge";
    if (choice === null || useAuth.getState().user?.uid !== user.uid) return;
    // Another tab may have answered the same question while this one was waiting.
    const settled = (await kv.get(LINKED_UID_KEY)) === user.uid;
    if (!settled && choice === "cloudOnly" && plan.otherAccount) await closeFinishedGame();
    if (!settled) await executeMerge(plan, choice, { db });
    if (choice === "merge") applyProfileRenamesToOpenGame(plan);
    if (choice === "cloudOnly" && !settled) {
      // Firestore is in use right now: the other account's offline copy goes on the next start.
      if (plan.otherAccount) deleteOfflineCacheLater();
      await deps.reloadSettings();
      peers?.announceChange();
    }
    await kv.set(LINKED_UID_KEY, user.uid);
  }
  await kv.delete(SIGNED_OUT_KEY);
  if (useAuth.getState().user?.uid !== user.uid) return;
  useCloud.setState({ phase: "syncing" });
  let halted = false;
  const syncDeps: StartSyncDeps = {
    fs: ctx.fs,
    firestore: ctx.firestore,
    db,
    historySync: deps.historySync(),
    onSettingsApplied: () => void deps.reloadSettings(),
    onHalted: () => {
      halted = true;
      if (engineUid === user.uid) void stopEngine();
    },
  };
  const started = await startUserSync(user, syncDeps);
  if (halted) return;
  engine = started;
  engineUid = user.uid;
  followHistorySync(started, user, syncDeps);
  // Idempotent; it also re-runs an upload pass on every later Google sign-in.
  void deps.startArtCloud().catch((err: unknown) => warn("cloud: art sync failed to start", err));
  // PAY: entitlement sync (idempotent; PaywallHost also starts it).
  void deps.startPayments().catch((err: unknown) => warn("cloud: payments failed to start", err));
}

/** History sync follows Pro: it often becomes known (or is bought) after the engine started. */
function followHistorySync(running: SyncEngine, user: AuthUser, syncDeps: StartSyncDeps): void {
  let on = syncDeps.historySync;
  let steps = Promise.resolve();
  const check = () => {
    const next = deps.historySync();
    if (next === on || engine !== running) return;
    on = next;
    steps = steps
      .then(() => setHistorySync(running, next, user, syncDeps))
      .catch((err: unknown) => warn("cloud: could not switch history sync", err));
  };
  unwatchHistory = deps.watchHistorySync(check);
  check();
}

function onAuthChange(state: AuthState): void {
  const u = state.user;
  if (u?.uid !== leavingUid) setLeaving(null);
  if (u && !u.isAnonymous) {
    if (engineUid === u.uid || flowUid === u.uid || leavingUid === u.uid) return;
    flowUid = u.uid;
    flow = (async () => {
      await stopEngine();
      await runAccountFlow(u);
    })()
      .catch((err: unknown) => {
        warn("cloud: account sync failed to start", err);
        useSyncStatus.getState().set({
          active: true,
          state: "error",
          error: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => {
        flow = null;
        flowUid = null;
        if (!engine) useCloud.setState({ phase: "idle" });
      });
  } else if (engine || flow) void stopSync();
}

function setLeaving(uid: string | null): void {
  if (leavingTimer) clearTimeout(leavingTimer);
  leavingTimer = null;
  leavingUid = uid;
}

async function stopEngine(): Promise<void> {
  unwatchHistory?.();
  unwatchHistory = null;
  engine?.stop();
  engine = null;
  engineUid = null;
  useSyncStatus.getState().reset();
}

/** Stop syncing (sign-out / account deletion). Cancels a pending merge prompt. */
export async function stopSync(): Promise<void> {
  resolveChoice?.(null);
  const pending = flow;
  if (pending) await pending.catch(() => {});
  await stopEngine();
  useCloud.setState({ phase: "idle", mergePrompt: null });
}

/** Another tab is signing out: stop here too, and let go of Firestore's offline copy. */
async function onPeerStop(): Promise<void> {
  setLeaving(useAuth.getState().user?.uid ?? null);
  // Still signed in after all? Then carry on.
  if (leavingUid !== null) leavingTimer = setTimeout(resumeSync, LEAVING_MS);
  await stopSync();
  await deps.closeFirestore();
}

function resumeSync(): void {
  setLeaving(null);
  onAuthChange(useAuth.getState());
}

const googleUid = () => {
  const u = useAuth.getState().user;
  return u && !u.isAnonymous ? u.uid : null;
};

/**
 * What "Remove my data" would delete for good: rows that aren't in the signed-in account (yet),
 * or everything for a guest.
 */
export async function unsavedData(): Promise<RowIds> {
  const db = deps.db();
  const uid = googleUid();
  const linked = (await db.kv.get(LINKED_UID_KEY))?.value;
  return findLocalOnly(db, uid !== null && linked === uid ? uid : null);
}

/** Send what is waiting before the device is cleared (bounded: this may be offline). */
async function finishSyncing(): Promise<void> {
  const e = engine;
  if (!e || e.status().state === "offline") return;
  await Promise.race([e.reconcileAll().then(() => e.flush()), sleep(5000)]);
}

async function planRemoval(keep: SignOutOptions["keep"], uid: string | null): Promise<Removal> {
  const db = deps.db();
  if (keep === "nothing") return { rows: await allRows(db), owner: null };
  if (keep === "history") {
    const { records: _records, ...rows } = await allRows(db);
    return { rows, owner: null };
  }
  // Confirmed before, but interrupted: the sync state is gone, so go by what was decided then.
  const earlier = (await db.kv.get(REMOVAL_KEY))?.value as Removal | undefined;
  if (earlier) return earlier;
  const unsaved = await unsavedData();
  return { rows: await allRows(db, unsaved), owner: countRows(unsaved) ? uid : null };
}

/** Stop syncing in every tab because `user` is leaving. */
async function stopEverywhere(): Promise<void> {
  setLeaving(useAuth.getState().user?.uid ?? null);
  await peers?.stopOthers();
  await stopSync();
}

/**
 * Before Firebase sign-out: stop sync in every tab, then forget the sync state. That state also
 * marks the engines' right to run, so a tab that didn't answer stops by itself. Rows are only
 * removed after the sign-out (`afterSignOut`), when no tab can write to the account any more.
 */
async function beforeSignOut(opts: SignOutOptions): Promise<void> {
  const db = deps.db();
  const uid = googleUid();
  if (opts.removeLocalData) {
    useCloud.setState({ removal: "working" });
    await finishSyncing();
  }
  await stopEverywhere();
  if (uid !== null && (await db.kv.get(LINKED_UID_KEY))?.value === uid) {
    const value: SignedOut = { uid, at: Date.now(), localOnly: await findLocalOnly(db, uid) };
    await db.kv.put({ key: SIGNED_OUT_KEY, value });
  }
  if (opts.removeLocalData)
    await db.kv.put({ key: REMOVAL_KEY, value: await planRemoval(opts.keep, uid) });
  await clearSyncState(db);
}

async function afterSignOut(opts: SignOutOptions): Promise<void> {
  if (opts.removeLocalData) await finishRemoval(deps.settleMs);
}

/** A finished game in memory would be saved to the history again: let go of it. */
async function closeFinishedGame(): Promise<void> {
  const s = useGameStore.getState();
  if (s.session?.game.status === "ended") await s.clear();
}

/** Remove the data of a confirmed "Remove my data" (also after an interruption). */
function finishRemoval(waitMs = 0): Promise<void> {
  useCloud.setState({ removal: "working" });
  const job = sleep(waitMs)
    .then(removeEverything)
    .then(
      () => useCloud.setState({ removal: "done" }),
      (err: unknown) => {
        useCloud.setState({ removal: "failed" });
        throw err;
      },
    );
  removing = job;
  const over = () => {
    if (removing === job) removing = null;
  };
  job.then(over, over);
  return job;
}

async function removeEverything(): Promise<void> {
  const db = deps.db();
  const removal = (await db.kv.get(REMOVAL_KEY))?.value as Removal | undefined;
  if (!removal) return;
  await closeFinishedGame();
  // Rows that stay still belong to that account: the next person to sign in is asked about them.
  const keepKv = [REMOVAL_KEY, ...(removal.owner ? [LINKED_UID_KEY, SIGNED_OUT_KEY] : [])];
  await wipeLocalData({ rows: removal.rows, keepKv }, db);
  await deps.closeFirestore();
  if (!(await deps.deleteOfflineCache())) warn("cloud: the offline copy will be deleted later");
  await db.kv.delete(REMOVAL_KEY);
  await deps.reloadSettings();
  peers?.announceChange();
}

/** The app was closed during "Remove my data": finish it before anything syncs again. */
async function resumeRemoval(): Promise<void> {
  const db = deps.db();
  if ((await db.kv.get(REMOVAL_KEY)) === undefined) return;
  await initAuth();
  if (useAuth.getState().user) await signOut({ removeLocalData: true });
  else await finishRemoval();
  setLeaving(null);
}

/**
 * "Remove my data from this device" (AUTH-004) for everyone: a signed-in user is signed out (the
 * account keeps its copy), a guest's data is simply gone.
 */
export async function removeMyData(keep: "unsaved" | "nothing" = "unsaved"): Promise<void> {
  await Promise.race([startCloud(), sleep(8000)]); // an account may still be loading
  if (useAuth.getState().user)
    return signOut({ removeLocalData: true, keep: googleUid() ? keep : "nothing" });
  await peers?.stopOthers();
  const value = await planRemoval("nothing", null);
  await deps.db().kv.put({ key: REMOVAL_KEY, value });
  await finishRemoval();
}

declare global {
  interface Window {
    __tcgAuth?: {
      signInForTests: typeof signInForTests;
      signOut: typeof signOut;
      auth: () => AuthState;
      sync: () => ReturnType<typeof useSyncStatus.getState>;
    };
  }
}

function exposeTestHooks() {
  if (process.env.NEXT_PUBLIC_TEST_HOOKS !== "1" || !emulatorsEnabled()) return;
  if (typeof window === "undefined") return;
  window.__tcgAuth = {
    signInForTests,
    signOut,
    auth: () => useAuth.getState(),
    sync: () => useSyncStatus.getState(),
  };
}

/** App Check + auth + sync. Safe to call many times (pages call it on mount). */
export function startCloud(overrides: Partial<CloudDeps> = {}): Promise<void> {
  startPromise ??= (async () => {
    deps = { ...defaultDeps(), ...overrides };
    configureAuth({ beforeSignOut, afterSignOut });
    peers = createPeers({
      channel: deps.channel,
      onStop: onPeerStop,
      onChange: () => void deps.reloadSettings(),
    });
    await resumeRemoval().catch((err: unknown) => warn("cloud: could not finish removing", err));
    if (!isCloudConfigured()) {
      await initAuth();
      return;
    }
    exposeTestHooks();
    await initAppCheck().catch((err: unknown) => warn("cloud: App Check init failed", err));
    useAuth.subscribe(onAuthChange);
    await initAuth();
    onAuthChange(useAuth.getState());
  })();
  return startPromise;
}

/**
 * AUTH-005: delete the account server-side, then sign out and remove the data from this device
 * (`keepHistory` leaves the game history here).
 */
export async function deleteMyAccount(opts: { keepHistory?: boolean } = {}): Promise<void> {
  await deleteAccountCore({
    stopSync: stopEverywhere,
    callDelete: async () => {
      const { getFunctionsClient } = await import("@/lib/firebase/client");
      const fns = await getFunctionsClient();
      if (!fns) throw new Error("cloud not configured");
      const { httpsCallable } = await import("firebase/functions");
      await httpsCallable(fns, "deleteUserData")({});
    },
    signOutAndClear: () =>
      signOut({ removeLocalData: true, keep: opts.keepHistory ? "history" : "nothing" }),
  }).catch((err: unknown) => {
    resumeSync(); // the account still exists: keep it up to date
    throw err;
  });
}

/** Test hook: forget module state. */
export function resetCloudForTests(): void {
  startPromise = null;
  unwatchHistory?.();
  unwatchHistory = null;
  engine?.stop();
  engine = null;
  engineUid = null;
  peers?.close();
  peers = null;
  removing = null;
  setLeaving(null);
  flow = null;
  flowUid = null;
  resolveChoice = null;
  deps = defaultDeps();
  useCloud.setState({ phase: "idle", mergePrompt: null, removal: "idle" });
}
