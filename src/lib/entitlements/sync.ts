"use client";
/**
 * Entitlement sync (T7.2, PAY-003): while a user is signed in, listen to
 * `users/{uid}/private/entitlements` (written by the payment functions: Stripe webhook,
 * refreshEntitlements) and mirror `pro` into the entitlement store (and the plan / renewal details
 * into ./details.ts). Every server-confirmed read is cached in Dexie kv; offline, the cached Pro
 * stays valid for 14 days after the last verification (GRACE_MS).
 *
 * A subscription doc whose renewal date has passed (./expiry.ts) is checked again: the server
 * re-reads Stripe (`refreshEntitlements`), so a renewal whose webhook got lost recovers by itself,
 * and a missed cancellation ends Pro 3 days after the paid period.
 *
 * `startPayments()` is idempotent; the cloud start-up (startCloud) and PaywallHost call it.
 *
 * When the server flips `pro`, the ID token is force-refreshed (B-4): syncEntitlements mirrors
 * `pro` into a custom claim and the art quota function clears / sets `artQuotaFull`, which
 * storage.rules reads from the token; a refresh makes the new limit apply immediately.
 */
import { useEffect } from "react";
import { useAuth } from "@/lib/auth/store";
import { isCloudConfigured } from "@/lib/firebase/config";
import { paths } from "@/lib/firebase/docs";
import {
  dexieEntitlementCache,
  proFromCache,
  type CacheStore,
  type EntitlementCache,
} from "./cache";
import { detailsFromDoc, useProDetails, type ProDetails } from "./details";
import { entitledNow, isPaymentFailed, renewalCheckAt } from "./expiry";
import { firebaseRemote, type RemotePort } from "./remote";
import { useEntitlements } from "./store";

export interface AuthView {
  uid: string | null;
  initialized: boolean;
}

export interface PaymentsDeps {
  remote: RemotePort;
  cache: CacheStore;
  now: () => number;
  authState: () => AuthView;
  subscribeAuth: (cb: () => void) => () => void;
  setPro: (pro: boolean) => void;
  /** Plan / renewal display details (null when not Pro or unknown); did the last payment fail? */
  setDetails: (details: ProDetails | null, paymentFailed: boolean) => void;
  /** Ask the server to re-read the purchase from Stripe (the listener then gets the new doc). */
  recheck: () => Promise<unknown>;
  /** Force-refresh the signed-in user's ID token (new custom claims). */
  refreshToken: () => Promise<void>;
}

/** At most one server re-check per hour (the server has its own limits too). */
export const RECHECK_INTERVAL_MS = 60 * 60 * 1000;
/** Longest single timer (setTimeout overflows after 24 days; yearly plans renew later). */
const MAX_TIMER_MS = 6 * 60 * 60 * 1000;

async function recheckPurchase(): Promise<void> {
  const { restorePurchases } = await import("./checkout");
  const r = await restorePurchases();
  if (r.status === "error") throw new Error(r.error);
}

async function refreshIdToken(): Promise<void> {
  const { getFirebaseAuth } = await import("@/lib/firebase/client");
  const auth = await getFirebaseAuth();
  await auth?.currentUser?.getIdToken(true);
}

const defaultDeps = (): PaymentsDeps => ({
  remote: firebaseRemote(),
  cache: dexieEntitlementCache(),
  now: () => Date.now(),
  authState: () => {
    const s = useAuth.getState();
    return { uid: s.user?.uid ?? null, initialized: s.initialized };
  },
  subscribeAuth: (cb) => useAuth.subscribe(cb),
  setPro: (pro) => useEntitlements.getState().setPro(pro),
  setDetails: (details, failed) => useProDetails.getState().setDetails(details, failed),
  recheck: recheckPurchase,
  refreshToken: refreshIdToken,
});

const warn = (msg: string, err?: unknown) => {
  if (process.env.NODE_ENV !== "test") console.warn(msg, err ?? "");
};

interface Session {
  stop: () => void;
  ready: Promise<void>;
}

let session: Session | null = null;

/** Start mirroring entitlements. Returns a stop function (tests); safe to call many times. */
export function startPayments(overrides: Partial<PaymentsDeps> = {}): Session {
  if (session) return session;
  const deps = { ...defaultDeps(), ...overrides };
  let cache: EntitlementCache | null = null;
  let listenUid: string | null = null;
  let unsubDoc: (() => void) | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastRecheck: number | null = null;
  /** The last server-confirmed doc of `listenUid`. */
  let current: Record<string, unknown> | null = null;

  const stopDoc = () => {
    unsubDoc?.();
    unsubDoc = null;
    listenUid = null;
    clearTimeout(timer);
    lastRecheck = null;
    current = null;
  };

  /** Pro (+ its details) from the cache, as proFromCache decides. */
  const applyCache = (uid?: string | null) => {
    const pro = proFromCache(cache, deps.now(), uid);
    const details = pro ? (cache?.details ?? null) : null;
    deps.setPro(pro);
    deps.setDetails(details, isPaymentFailed(details));
  };

  /**
   * Once the renewal date of `doc` has passed, ask the server to re-read Stripe, then `apply` the
   * doc again (if the answer changed anything, the listener has replaced it by then). Offline the
   * question fails and nothing changes; it is asked again later.
   */
  const watchRenewal = (doc: Record<string, unknown> | null, apply: () => void) => {
    clearTimeout(timer);
    const due = renewalCheckAt(doc);
    if (due === null) return;
    const at = lastRecheck === null ? due : Math.max(due, lastRecheck + RECHECK_INTERVAL_MS);
    const wait = Math.max(0, at - deps.now());
    timer = setTimeout(
      () => {
        if (deps.now() < at) return watchRenewal(doc, apply); // a capped timer: not yet
        lastRecheck = deps.now();
        deps.recheck().then(
          () => current === doc && apply(),
          (e: unknown) => {
            warn("pay: renewal check failed", e);
            if (current === doc) watchRenewal(doc, apply);
          },
        );
      },
      Math.min(wait, MAX_TIMER_MS),
    );
  };

  const onAuth = () => {
    if (stopped) return;
    const { uid, initialized } = deps.authState();
    if (!initialized) {
      // Auth not known yet (offline start-up): trust a fresh cache for now (PAY-003).
      applyCache();
      return;
    }
    if (!uid) {
      stopDoc();
      deps.setPro(false);
      deps.setDetails(null, false);
      return;
    }
    if (listenUid === uid) return;
    stopDoc();
    listenUid = uid;
    // The last server-confirmed value for this user (from the cache, if it is theirs).
    let lastPro: boolean | null = cache?.uid === uid ? cache.pro : null;
    applyCache(uid);
    unsubDoc = deps.remote.onDoc(
      paths.entitlements(uid),
      (snap) => {
        if (snap.fromCache || listenUid !== uid) return; // only server-confirmed reads verify
        const doc = snap.data;
        const verifiedAt = deps.now();
        current = doc;
        const apply = () => {
          const pro = entitledNow(doc, deps.now());
          const details = pro ? detailsFromDoc(doc) : null;
          deps.setPro(pro);
          deps.setDetails(details, isPaymentFailed(doc));
          if (lastPro === null ? pro : lastPro !== pro)
            deps.refreshToken().catch((e: unknown) => warn("pay: token refresh failed", e));
          lastPro = pro;
          cache = { uid, pro, verifiedAt, ...(details ? { details } : {}) };
          deps.cache.write(cache).catch((e: unknown) => warn("pay: cache write failed", e));
          watchRenewal(doc, apply);
        };
        apply();
      },
      (err) => warn("pay: entitlement listener failed (keeping cached state)", err),
    );
  };

  const ready = (async () => {
    cache = await deps.cache.read().catch(() => null);
    if (stopped) return;
    onAuth();
  })();
  const unsubAuth = deps.subscribeAuth(onAuth);

  session = {
    ready,
    stop: () => {
      stopped = true;
      unsubAuth();
      stopDoc();
      session = null;
    },
  };
  return session;
}

/** Test hook: forget the running session. */
export function resetPaymentsForTests(): void {
  session?.stop();
  session = null;
}

/** React entry point: start entitlement sync when this deployment has cloud config. */
export function useEntitlementSync(): void {
  useEffect(() => {
    if (!isCloudConfigured()) return;
    startPayments();
  }, []);
}
