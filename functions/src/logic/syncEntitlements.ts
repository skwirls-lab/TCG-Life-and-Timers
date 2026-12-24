/**
 * syncEntitlements (T7.2, PAY-002, PAY-003, SEC-002): recompute a user's entitlement and write
 * the client-readable `users/{uid}/private/entitlements` = { pro, source, updatedAt } (+ the
 * `pro` custom claim).
 *
 * The caller supplies `load`, which fetches the user's CURRENT subscriptions and one-time payments
 * (./billing.ts re-fetches them from Stripe on every webhook / refresh). Recomputing from the full
 * current state makes it order-independent and idempotent: a late "subscription.updated" event
 * can never resurrect a canceled subscription, and a duplicate event changes nothing.
 *
 * Overlapping runs: each run takes a number (`readSeq` in the server-only
 * `users/{uid}/private/stripe`) BEFORE it reads Stripe, and writes in a transaction only when no
 * run with a higher number has written (`appliedSeq`). So a slow run can't put an older Stripe
 * read over a newer one. Whatever changed after a run's read has its own event and its own run.
 *
 * B-3: when the Auth user no longer exists (account deleted, a late Stripe webhook), nothing is
 * loaded or written: a deleted uid never gets an entitlements doc again.
 * An owner-granted entitlement (source "manual", e.g. a comp) is never revoked by Stripe, and
 * its doc is left exactly as the owner wrote it.
 *
 * Optional display fields (additive; older docs lack them and clients show "Pro" without dates):
 *   plan               "monthly" | "yearly" | "lifetime" (+ "manual", which clients derive
 *                      from the source because a manual doc is never rewritten)
 *   currentPeriodEnd   epoch ms: the renewal date, or the end date when cancelAtPeriodEnd; when
 *                      past_due, the end of the last paid period. Pro ends RENEWAL_GRACE_MS later
 *                      unless a renewal moved it on (./entitlements.ts entitledNow).
 *   cancelAtPeriodEnd  the subscription ends instead of renewing
 *   status             the granting subscription's Stripe status; without Pro, "past_due" or
 *                      "unpaid" when a failed payment is the reason
 */
import {
  entitlementDetails,
  entitlementsFromSubscriptions,
  type EntitlementDetails,
  type EntitlementPlan,
  type Entitlements,
  type EntitlementSource,
  type PaymentLike,
  type SubscriptionLike,
} from "./entitlements";
import { isNotFound, isSafeUid } from "./deleteUserData";

interface SnapLike {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}
interface RefLike {
  get(): Promise<SnapLike>;
}
export interface EntitlementsTransaction {
  get(ref: RefLike): Promise<SnapLike>;
  set(ref: RefLike, data: Record<string, unknown>, options?: { merge: true }): unknown;
}
export interface EntitlementsFirestoreLike {
  doc(path: string): RefLike;
  runTransaction<T>(fn: (tx: EntitlementsTransaction) => Promise<T>): Promise<T>;
}
export interface ClaimsAuthLike {
  getUser(uid: string): Promise<{ customClaims?: Record<string, unknown> | null }>;
  setCustomUserClaims(uid: string, claims: Record<string, unknown> | null): Promise<void>;
}
export interface SyncEntitlementsDeps {
  firestore: EntitlementsFirestoreLike;
  /** Optional: also mirror `pro` into the user's custom claims. */
  auth?: ClaimsAuthLike;
  /** Server timestamp sentinel (FieldValue.serverTimestamp()). */
  serverTimestamp: () => unknown;
  now?: () => number;
  lifetimePriceIds?: ReadonlySet<string>;
  /** Fallback plan of a price when Stripe gave no interval (billing.ts: the known price ids). */
  planByPrice?: ReadonlyMap<string, EntitlementPlan>;
}

export interface PurchaseState {
  subscriptions: ReadonlyArray<SubscriptionLike>;
  payments: ReadonlyArray<PaymentLike>;
}

export interface SyncEntitlementsResult extends Entitlements {
  uid: string;
  /** The display fields written (empty for a manual entitlement, whose doc is kept as is). */
  details?: EntitlementDetails;
  /** false when the stored doc already matched (no write), or a newer read had been written. */
  written: boolean;
  claimUpdated: boolean;
  /** true when the Auth user is gone: nothing was written (B-3). */
  userDeleted?: boolean;
  /** true when a run that read Stripe later had already written: this run's read was dropped. */
  superseded?: boolean;
}

/** uid → Stripe customer mapping and sync bookkeeping (server-only, see firestore.rules). */
export const stripeDocPath = (uid: string) => `users/${uid}/private/stripe`;
export const entitlementsDocPath = (uid: string) => `users/${uid}/private/entitlements`;

const seqOf = (snap: SnapLike, key: "readSeq" | "appliedSeq"): number => {
  const v = snap.exists ? snap.data()?.[key] : undefined;
  return typeof v === "number" ? v : 0;
};

/** The number of a Stripe read that starts now: higher than that of every earlier read. */
async function startRead(fs: EntitlementsFirestoreLike, uid: string): Promise<number> {
  const ref = fs.doc(stripeDocPath(uid));
  return fs.runTransaction(async (tx) => {
    const next = seqOf(await tx.get(ref), "readSeq") + 1;
    tx.set(ref, { readSeq: next }, { merge: true });
    return next;
  });
}

export async function syncEntitlements(
  deps: SyncEntitlementsDeps,
  uid: string,
  load: () => Promise<PurchaseState>,
): Promise<SyncEntitlementsResult> {
  if (!isSafeUid(uid)) throw new Error(`invalid uid: ${JSON.stringify(uid)}`);
  const { firestore: fs } = deps;
  // B-3: never (re)create data for a deleted account.
  if (deps.auth) {
    try {
      await deps.auth.getUser(uid);
    } catch (err) {
      if (!isNotFound(err)) throw err;
      return {
        uid,
        pro: false,
        source: "none",
        written: false,
        claimUpdated: false,
        userDeleted: true,
      };
    }
  }
  const seq = await startRead(fs, uid);
  const state = await load();
  const now = (deps.now ?? Date.now)();
  const computed = entitlementsFromSubscriptions(
    state.subscriptions,
    state.payments,
    deps.lifetimePriceIds,
    now,
  );

  const ref = fs.doc(entitlementsDocPath(uid));
  const stripeRef = fs.doc(stripeDocPath(uid));
  const result = await fs.runTransaction(async (tx) => {
    const [cur, seqs] = await Promise.all([tx.get(ref), tx.get(stripeRef)]);
    const prev = cur.exists ? cur.data() : undefined;
    if (seqOf(seqs, "appliedSeq") > seq)
      return {
        pro: prev?.pro === true,
        source: (typeof prev?.source === "string" ? prev.source : "none") as EntitlementSource,
        written: false,
        superseded: true,
      };
    const manual = prev?.source === "manual" && prev.pro === true;
    const ent: Entitlements = manual ? { pro: true, source: "manual" } : computed;
    const details: EntitlementDetails = manual
      ? {}
      : entitlementDetails(ent.source, state.subscriptions, deps.planByPrice, now);
    const same =
      prev?.pro === ent.pro &&
      prev?.source === ent.source &&
      (manual || DETAIL_KEYS.every((k) => prev?.[k] === details[k]));
    tx.set(stripeRef, { appliedSeq: seq }, { merge: true });
    if (!same)
      tx.set(ref, {
        pro: ent.pro,
        source: ent.source,
        ...details,
        updatedAt: deps.serverTimestamp(),
      });
    return { ...ent, details, written: !same };
  });

  return { uid, ...result, claimUpdated: deps.auth ? await syncClaim(deps.auth, ref, uid) : false };
}

/**
 * Mirror the stored `pro` into the custom claim (display only: rules and functions read the doc).
 * Claims aren't transactional, so the doc is read again after each write until both agree.
 */
async function syncClaim(auth: ClaimsAuthLike, ref: RefLike, uid: string): Promise<boolean> {
  let updated = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    const pro = (await ref.get()).data()?.pro === true;
    try {
      const claims = { ...((await auth.getUser(uid)).customClaims ?? {}) };
      if (claims.pro === pro) break;
      await auth.setCustomUserClaims(uid, { ...claims, pro });
      updated = true;
    } catch (err) {
      if (!isNotFound(err)) throw err; // deleted between the check and now
      break;
    }
  }
  return updated;
}

const DETAIL_KEYS = ["plan", "currentPeriodEnd", "cancelAtPeriodEnd", "status"] as const;
