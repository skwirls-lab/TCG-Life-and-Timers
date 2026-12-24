/**
 * Pro payments with the app's own Stripe integration (PAY-002, PAY-003, SEC-002, D-082).
 *
 *   createCheckoutSession  signed-in (non-anonymous) caller buys an allowlisted price
 *   createPortalSession    Stripe Billing Portal ("Manage subscription")
 *   refreshEntitlements    "Restore purchases": re-fetch from Stripe and recompute
 *   handleStripeWebhook    signed Stripe events → re-fetch from Stripe and recompute; a full
 *                          refund or a dispute of a subscription payment cancels it (./refunds.ts)
 * The three callables are rate-limited per user (./rateLimit.ts).
 *
 * The Stripe account is shared with the company's other products: only subscriptions to the
 * TCGTempo product, Checkout sessions this file created and the portal configuration tagged
 * `metadata.app = tcgtempo` are ever changed.
 *
 * Data (all server-only except the entitlements doc, see firestore.rules):
 *   users/{uid}/private/stripe        { customerId,                       uid → Stripe customer
 *                                       readSeq, appliedSeq,              ./syncEntitlements.ts
 *                                       doubleSubscriptions? }            last double reported
 *   users/{uid}/private/limits        { checkout, portal, refresh }       recent call times
 *   users/{uid}/private/entitlements  { pro, source, updatedAt,           client-readable (owner)
 *                                       plan?, currentPeriodEnd?, cancelAtPeriodEnd?, status? }
 *   stripeEvents/{eventId}            { type, processedAt, expireAt }     webhook idempotency (TTL)
 *
 * Every webhook and refresh recomputes from the customer's CURRENT state in Stripe (all
 * subscriptions, plus one-time payments when a lifetime price is configured), never from the
 * event payload, so out-of-order and duplicate deliveries always converge on the right answer.
 * Dependencies are structural (D-016); the Stripe client is a `StripePort` (./stripe.ts).
 */
import { ALERT, silentLog, type LogLike } from "./alerts";
import { isLifetimePayment, type EntitlementPlan, type PaymentLike } from "./entitlements";
import { isSafeUid } from "./deleteUserData";
import { forgetPortalConfiguration, portalConfiguration } from "./portalConfig";
import { allowCall, type RateLimitKind } from "./rateLimit";
import { matchCharge } from "./refunds";
import {
  APP_TAG,
  constructWebhookEvent,
  isPermanentStripeError,
  isStripeId,
  stripeErrorText,
  type PaidInvoice,
  type StripeCharge,
  type StripePayment,
  type StripePort,
  type StripeSubscription,
} from "./stripe";
import {
  stripeDocPath,
  syncEntitlements,
  type ClaimsAuthLike,
  type PurchaseState,
  type SyncEntitlementsResult,
} from "./syncEntitlements";

// ---------- config ----------

/** The two prices of "TCGTempo Pro" (monthly $1.99, yearly $19.99). */
export const DEFAULT_PRICE_IDS = [
  "price_1UdwGcArytmUxb6t7Ik7ScRb",
  "price_1UdwGcArytmUxb6tJrrS0mpq",
] as const;
/**
 * The plan of each known price, used only when Stripe's subscription carries no interval
 * (the interval of the price is the primary source, ./entitlements.ts planOfSubscription).
 */
export const DEFAULT_PLAN_BY_PRICE: ReadonlyMap<string, EntitlementPlan> = new Map([
  [DEFAULT_PRICE_IDS[0], "monthly"],
  [DEFAULT_PRICE_IDS[1], "yearly"],
]);
export const DEFAULT_APP_BASE_URL = "https://tcgtempo.skwirls.com";
export const DEFAULT_RETURN_ORIGINS = ["https://tcgtempo.skwirls.com", "https://tcgtempo.web.app"];
export const STRIPE_EVENT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface BillingConfig {
  /** Recurring prices that may be bought (STRIPE_PRICE_IDS). */
  priceIds: ReadonlySet<string>;
  /** One-time prices that grant lifetime Pro (LIFETIME_PRICE_IDS); also purchasable. */
  lifetimePriceIds: ReadonlySet<string>;
  /** Default origin for success / cancel / return URLs (APP_BASE_URL). */
  baseUrl: string;
  /** Client-supplied return origins accepted as-is (APP_RETURN_ORIGINS). */
  returnOrigins: ReadonlySet<string>;
  /** Emulator only: also accept http://127.0.0.1:* and http://localhost:* origins. */
  allowLocalOrigins?: boolean;
  /** STRIPE_AUTOMATIC_TAX: Stripe Tax on Checkout. */
  automaticTax: boolean;
  /**
   * STRIPE_ALLOW_PROMOTION_CODES: show the promotion code field on Checkout. Off by default: codes
   * belong to the whole shared Stripe account, so one made for another product could apply here.
   */
  allowPromotionCodes?: boolean;
  /** Plan fallback per price id (default DEFAULT_PLAN_BY_PRICE). */
  planByPrice?: ReadonlyMap<string, EntitlementPlan>;
}

// ---------- dependencies ----------

interface Snap {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}
export interface BillingDocRef {
  get(): Promise<Snap>;
  set(data: Record<string, unknown>): Promise<unknown>;
}
export interface BillingTransaction {
  get(ref: BillingDocRef): Promise<Snap>;
  set(ref: BillingDocRef, data: Record<string, unknown>, options?: { merge: true }): unknown;
}
export interface BillingFirestore {
  doc(path: string): BillingDocRef;
  runTransaction<T>(fn: (tx: BillingTransaction) => Promise<T>): Promise<T>;
}

export interface BillingDeps {
  firestore: BillingFirestore;
  auth: ClaimsAuthLike;
  stripe: StripePort;
  serverTimestamp: () => unknown;
  now: () => number;
  config: BillingConfig;
  log?: LogLike;
  /** Called after the entitlements doc changed (art quota recompute, B-4). */
  onEntitlementsChanged?: (uid: string) => Promise<unknown>;
}

/** Who is calling a callable (from the verified ID token). */
export interface Caller {
  uid: string;
  anonymous: boolean;
  email: string | null;
}

export type BillingErrorCode =
  | "unauthenticated"
  | "failed-precondition"
  | "invalid-argument"
  | "not-found"
  | "resource-exhausted";

/** Mapped 1:1 to an HttpsError by index.ts; `reason` is a stable machine-readable detail. */
export class BillingError extends Error {
  constructor(
    readonly code: BillingErrorCode,
    readonly reason: string,
    message: string,
  ) {
    super(message);
    this.name = "BillingError";
  }
}

// ---------- helpers ----------

const logOf = (deps: BillingDeps): LogLike => deps.log ?? silentLog;

/** Refuses the call when this user made too many (counted per kind, ./rateLimit.ts). */
async function requireRate(deps: BillingDeps, uid: string, kind: RateLimitKind): Promise<void> {
  if (await allowCall(deps.firestore, uid, kind, deps.now())) return;
  throw new BillingError(
    "resource-exhausted",
    "rate-limited",
    kind === "refresh"
      ? "Checked a moment ago. Try again in a few seconds."
      : "Too many tries. Wait a few minutes and try again.",
  );
}

function requireCaller(caller: Caller | null): Caller {
  if (!caller || !isSafeUid(caller.uid))
    throw new BillingError("unauthenticated", "unauthenticated", "Sign in first.");
  return caller;
}

function requireAccount(caller: Caller | null): Caller {
  const c = requireCaller(caller);
  if (c.anonymous)
    throw new BillingError(
      "failed-precondition",
      "sign-in-required",
      "Sign in with Google before buying, so the purchase follows your account.",
    );
  return c;
}

function field(data: unknown, key: string): unknown {
  return data && typeof data === "object" ? (data as Record<string, unknown>)[key] : undefined;
}

/** The origin for success / cancel / portal-return URLs: an allowlisted request, else the base. */
export function resolveOrigin(config: BillingConfig, requested: unknown): string {
  if (typeof requested === "string" && requested.length <= 200) {
    try {
      const u = new URL(requested);
      if (config.returnOrigins.has(u.origin) || u.origin === new URL(config.baseUrl).origin)
        return u.origin;
      const local = u.hostname === "127.0.0.1" || u.hostname === "localhost";
      if (config.allowLocalOrigins && local && u.protocol === "http:") return u.origin;
    } catch {
      // not a URL: fall through to the base
    }
  }
  return new URL(config.baseUrl).origin;
}

export async function mappedCustomer(deps: BillingDeps, uid: string): Promise<string | null> {
  const snap = await deps.firestore.doc(stripeDocPath(uid)).get();
  const id = snap.exists ? snap.data()?.customerId : undefined;
  return isStripeId(id, "cus") ? id : null;
}

/**
 * The caller's Stripe customer, created on first use with metadata.firebaseUID. The idempotency
 * key is deterministic per uid, so concurrent calls (two taps, two tabs) get the SAME customer
 * back from Stripe; the mapping is written in a transaction that keeps a value another call
 * wrote meanwhile. A mapped customer that no longer exists (deleted in the dashboard, or a
 * test-mode id after switching to live keys) is replaced, under a key that names the stale id.
 */
export async function getOrCreateCustomer(deps: BillingDeps, caller: Caller): Promise<string> {
  const stale = await mappedCustomer(deps, caller.uid);
  if (stale) {
    const c = await deps.stripe.retrieveCustomer(stale);
    if (c && !c.deleted) return stale;
  }
  const created = await deps.stripe.createCustomer(
    { uid: caller.uid, email: caller.email },
    `tcgtempo-customer-${caller.uid}${stale ? `-after-${stale}` : ""}`,
  );
  const ref = deps.firestore.doc(stripeDocPath(caller.uid));
  return deps.firestore.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const cur = snap.exists ? snap.data()?.customerId : undefined;
    if (isStripeId(cur, "cus") && cur !== stale) return cur;
    tx.set(ref, { customerId: created.id }, { merge: true });
    return created.id;
  });
}

/** Stripe objects → the shapes entitlements.ts computes from. */
export function paymentLike(p: StripePayment): PaymentLike {
  return {
    status: p.status,
    price: p.priceId,
    amount: p.amount,
    amount_received: p.amountReceived,
    amount_refunded: p.amountRefunded,
    refunded: p.refunded,
    disputed: p.disputed,
  };
}

/** TCGTempo's Stripe product ids, derived from the configured price ids (cached for an hour). */
const productCache = new Map<string, { at: number; ids: ReadonlySet<string> }>();
const PRODUCT_CACHE_MS = 60 * 60 * 1000;

/**
 * The Stripe account is shared with the owner's other products, so a subscription counts toward
 * TCGTempo Pro only when it is for the TCGTempo product. The product ids are looked up from the
 * allowlisted price ids, so adding a new price to the same product needs no other setting.
 */
export async function tcgtempoProductIds(deps: BillingDeps): Promise<ReadonlySet<string>> {
  const prices = [...deps.config.priceIds, ...deps.config.lifetimePriceIds].sort();
  const key = prices.join(",");
  const now = deps.now();
  const hit = productCache.get(key);
  if (hit && now - hit.at < PRODUCT_CACHE_MS) return hit.ids;
  const found = await Promise.all(prices.map((id) => deps.stripe.retrievePrice(id)));
  const ids = new Set(found.map((p) => p?.product).filter((x): x is string => !!x));
  // Never compute "nobody is Pro" from a misconfiguration: fail (the webhook retries) instead.
  if (ids.size === 0) throw new Error("No Stripe product found for the configured price ids");
  productCache.set(key, { at: now, ids });
  return ids;
}

/** For tests: forget the cached product ids. */
export function clearProductCache(): void {
  productCache.clear();
}

export function isOurSubscription(s: StripeSubscription, products: ReadonlySet<string>): boolean {
  return s.productIds.some((id) => products.has(id));
}

/** A live subscription the Billing Portal manages: buying again would double-charge. */
const LIVE_SUB = new Set(["active", "trialing", "past_due", "unpaid", "paused"]);
const isLive = (s: StripeSubscription) => LIVE_SUB.has(s.status);

export async function loadPurchases(
  deps: BillingDeps,
  customerId: string,
): Promise<PurchaseState & { raw: StripeSubscription[] }> {
  const [allSubs, payments, products] = await Promise.all([
    deps.stripe.listSubscriptions(customerId),
    // One-time payments matter only when a lifetime price is configured (none is sold today).
    deps.config.lifetimePriceIds.size > 0
      ? deps.stripe.listPayments(customerId)
      : Promise.resolve([]),
    tcgtempoProductIds(deps),
  ]);
  const subs = allSubs.filter((s) => isOurSubscription(s, products));
  return {
    raw: subs,
    subscriptions: subs.map((s) => ({
      status: s.status,
      interval: s.interval,
      priceIds: s.priceIds,
      currentPeriodStart: s.currentPeriodStart,
      currentPeriodEnd: s.currentPeriodEnd,
      cancelAtPeriodEnd: s.cancelAtPeriodEnd,
      cancelAt: s.cancelAt,
    })),
    payments: payments.map(paymentLike),
  };
}

export interface SyncFromStripeResult extends SyncEntitlementsResult {
  /** The user's TCGTempo subscriptions as just read from Stripe, any status. */
  subscriptions: StripeSubscription[];
}

/** Re-fetch the user's state from Stripe and rewrite their entitlement (+ claim, art quota). */
export async function syncFromStripe(
  deps: BillingDeps,
  uid: string,
): Promise<SyncFromStripeResult> {
  let subscriptions: StripeSubscription[] = [];
  const r = await syncEntitlements(
    {
      firestore: deps.firestore,
      auth: deps.auth,
      serverTimestamp: deps.serverTimestamp,
      now: deps.now,
      lifetimePriceIds: deps.config.lifetimePriceIds,
      planByPrice: deps.config.planByPrice ?? DEFAULT_PLAN_BY_PRICE,
    },
    uid,
    async () => {
      const customerId = await mappedCustomer(deps, uid);
      if (!customerId) return { subscriptions: [], payments: [] };
      const state = await loadPurchases(deps, customerId);
      subscriptions = state.raw;
      return state;
    },
  );
  if (r.written && !r.userDeleted) await deps.onEntitlementsChanged?.(uid);
  await reportDouble(deps, uid, subscriptions.filter(isLive));
  return { ...r, subscriptions };
}

/**
 * Two live subscriptions on one account (bought on two devices at the same moment): Pro stays on
 * and nothing is refunded automatically; the owner gets one error log per pair.
 */
async function reportDouble(
  deps: BillingDeps,
  uid: string,
  live: readonly StripeSubscription[],
): Promise<void> {
  if (live.length < 2) return;
  const key = live
    .map((s) => s.id)
    .sort()
    .join(",");
  const ref = deps.firestore.doc(stripeDocPath(uid));
  const isNew = await deps.firestore.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.data()?.doubleSubscriptions === key) return false;
    tx.set(ref, { doubleSubscriptions: key }, { merge: true });
    return true;
  });
  if (isNew)
    logOf(deps).error("Two live TCGTempo subscriptions on one account: refund and cancel one", {
      alert: ALERT.doubleSubscription,
      uid,
      customerId: live[0]!.customer,
      subscriptions: live.map((s) => `${s.id} ${s.interval ?? "?"} ${s.status}`),
    });
}

// ---------- callables ----------

export type CheckoutResult = { url: string } | { status: "alreadyPro" };

/**
 * Close the customer's other open TCGTempo Checkout pages, so a page left open on another device
 * can't be paid as well. Best effort: selling must not depend on it.
 */
async function expireOpenCheckouts(
  deps: BillingDeps,
  uid: string,
  customer: string,
): Promise<void> {
  try {
    for (const s of await deps.stripe.listOpenCheckoutSessions(customer)) {
      // Sessions made before the app tag existed carry only the uid (they live for a day).
      const ours = s.metadata.app
        ? s.metadata.app === APP_TAG
        : s.clientReferenceId === uid && s.metadata.firebaseUID === uid;
      if (ours) await deps.stripe.expireCheckoutSession(s.id);
    }
  } catch (err) {
    logOf(deps).warn("Couldn't close the customer's other Checkout sessions", {
      uid,
      customerId: customer,
      error: stripeErrorText(err),
    });
  }
}

export async function createCheckoutSession(
  deps: BillingDeps,
  callerIn: Caller | null,
  input: unknown,
): Promise<CheckoutResult> {
  const caller = requireAccount(callerIn);
  const priceId = field(input, "priceId");
  const { priceIds, lifetimePriceIds } = deps.config;
  if (typeof priceId !== "string" || !(priceIds.has(priceId) || lifetimePriceIds.has(priceId)))
    throw new BillingError("invalid-argument", "price-not-allowed", "Unknown price.");
  const lifetime = lifetimePriceIds.has(priceId);
  await requireRate(deps, caller.uid, "checkout");

  const price = await deps.stripe.retrievePrice(priceId);
  if (!price || !price.active)
    throw new BillingError("failed-precondition", "price-unavailable", "This plan isn't on sale.");
  // A one-time price must be a lifetime price (it grants nothing otherwise), and vice versa.
  if (price.recurring === lifetime)
    throw new BillingError(
      "failed-precondition",
      "price-misconfigured",
      "This plan is misconfigured.",
    );

  const origin = resolveOrigin(deps.config, field(input, "returnOrigin"));
  const customer = await getOrCreateCustomer(deps, caller);

  // In this order: a page paid just before it could be closed shows up as a subscription here.
  await expireOpenCheckouts(deps, caller.uid, customer);
  const current = await loadPurchases(deps, customer);
  const lifetimeOwned = current.payments.some((p) => isLifetimePayment(p, lifetimePriceIds));
  if (lifetimeOwned || current.raw.some(isLive)) {
    // Make sure the app sees it too (e.g. a missed webhook), then send them to the portal.
    await syncFromStripe(deps, caller.uid);
    return { status: "alreadyPro" };
  }

  const session = await deps.stripe.createCheckoutSession({
    mode: lifetime ? "payment" : "subscription",
    customer,
    priceId,
    uid: caller.uid,
    successUrl: `${origin}/pro?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${origin}/pro?checkout=cancel`,
    automaticTax: deps.config.automaticTax,
    allowPromotionCodes: deps.config.allowPromotionCodes === true,
  });
  return { url: session.url };
}

export async function createPortalSession(
  deps: BillingDeps,
  callerIn: Caller | null,
  input: unknown,
): Promise<{ url: string }> {
  const caller = requireCaller(callerIn);
  const customer = await mappedCustomer(deps, caller.uid);
  if (!customer)
    throw new BillingError("not-found", "no-customer", "No purchase is linked to this account.");
  await requireRate(deps, caller.uid, "portal");
  const origin = resolveOrigin(deps.config, field(input, "returnOrigin"));
  const session = { customer, returnUrl: `${origin}/pro` };
  const configuration = await portalConfiguration({
    stripe: deps.stripe,
    now: deps.now,
    log: logOf(deps),
    config: deps.config,
  });
  if (!configuration) return deps.stripe.createPortalSession(session);
  try {
    return await deps.stripe.createPortalSession({ ...session, configuration });
  } catch (err) {
    if (!isPermanentStripeError(err)) throw err;
    // e.g. the configuration was switched off in Stripe: open the default one this time.
    forgetPortalConfiguration();
    logOf(deps).warn("Portal refused the TCGTempo configuration; using the account's default", {
      configuration,
      error: stripeErrorText(err),
    });
    return deps.stripe.createPortalSession(session);
  }
}

/** "Restore purchases", and the app's own check when a renewal date has passed. */
export async function refreshEntitlements(
  deps: BillingDeps,
  callerIn: Caller | null,
): Promise<{ pro: boolean; source: string }> {
  const caller = requireCaller(callerIn);
  await requireRate(deps, caller.uid, "refresh");
  const r = await syncFromStripe(deps, caller.uid);
  return { pro: r.pro, source: r.source };
}

// ---------- webhook ----------

export const HANDLED_EVENTS: ReadonlySet<string> = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
  "invoice.payment_failed",
  "charge.refunded",
  "charge.dispute.created",
]);

interface EventLike {
  id: string;
  type: string;
  data: { object: unknown };
}

const idOf = (v: unknown): string | null =>
  typeof v === "string"
    ? v
    : typeof field(v, "id") === "string"
      ? (field(v, "id") as string)
      : null;

/** The charge of a refund or dispute event as it is in Stripe now; null for other events. */
async function eventCharge(deps: BillingDeps, event: EventLike): Promise<StripeCharge | null> {
  if (event.type !== "charge.refunded" && event.type !== "charge.dispute.created") return null;
  const obj = event.data.object;
  const id = idOf(event.type === "charge.refunded" ? obj : field(obj, "charge"));
  return isStripeId(id, "ch") || isStripeId(id, "py") ? deps.stripe.retrieveCharge(id) : null;
}

/** The Firebase uid an event is about: server-set metadata first, else the customer's metadata. */
async function resolveEventUid(
  deps: BillingDeps,
  event: EventLike,
  charge: StripeCharge | null,
): Promise<string | null> {
  const obj = event.data.object;
  const candidates = [
    field(field(obj, "metadata"), "firebaseUID"),
    field(obj, "client_reference_id"),
    // invoices carry the subscription's metadata under parent.subscription_details
    field(field(field(field(obj, "parent"), "subscription_details"), "metadata"), "firebaseUID"),
  ];
  for (const c of candidates) if (typeof c === "string" && isSafeUid(c)) return c;

  const customer = idOf(field(obj, "customer")) ?? charge?.customer ?? null;
  if (!isStripeId(customer, "cus")) return null;
  const c = await deps.stripe.retrieveCustomer(customer);
  const uid = c?.metadata.firebaseUID;
  return typeof uid === "string" && isSafeUid(uid) ? uid : null;
}

/** The invoice a charge paid, when the key may read it; else null (matched by time and amount). */
async function paidInvoiceOf(deps: BillingDeps, charge: StripeCharge): Promise<PaidInvoice | null> {
  if (!isStripeId(charge.paymentIntent, "pi")) return null;
  try {
    return await deps.stripe.paidInvoice(charge.paymentIntent);
  } catch (err) {
    if (!isPermanentStripeError(err)) throw err;
    logOf(deps).info("Matching the charge by time and amount (the key can't read invoices)", {
      charge: charge.id,
      error: stripeErrorText(err),
    });
    return null;
  }
}

/**
 * A fully refunded or disputed subscription payment ends the subscription at once: a refunded user
 * doesn't keep Pro, and a disputed card isn't charged again. Only subscriptions to the TCGTempo
 * product, never for a partial refund or the refund of an older period. Safe to repeat: a
 * canceled subscription is no longer live. Returns the canceled subscription's id.
 */
async function endSubscriptionOf(
  deps: BillingDeps,
  event: EventLike,
  charge: StripeCharge,
): Promise<string | null> {
  const reason = event.type === "charge.refunded" ? "refund" : "dispute";
  if (reason === "refund" && !charge.refunded) return null;
  if (!isStripeId(charge.customer, "cus")) return null;
  let live: StripeSubscription[];
  try {
    live = (await deps.stripe.listSubscriptions(charge.customer)).filter(isLive);
  } catch (err) {
    if (!isPermanentStripeError(err)) throw err;
    return null; // the customer was deleted, and its subscriptions with it
  }
  if (live.length === 0) return null;
  const products = await tcgtempoProductIds(deps);
  const ours = live.filter((s) => isOurSubscription(s, products));
  if (ours.length === 0) return null;
  const others = live.filter((s) => !isOurSubscription(s, products));
  const paid = await paidInvoiceOf(deps, charge);
  const match = matchCharge(charge, reason, ours, others, paid);
  if (match.kind === "none") return null;

  const byHand = (why: string, extra: Record<string, unknown>) =>
    logOf(deps).error(`Cancel this subscription by hand in Stripe (${reason}): ${why}`, {
      alert: ALERT.cancelByHand,
      charge: charge.id,
      customerId: charge.customer,
      subscriptions: ours.map((s) => s.id),
      ...extra,
    });
  if (match.kind === "unclear") {
    byHand("couldn't tell which payment the charge was", {});
    return null;
  }
  try {
    await deps.stripe.cancelSubscription(match.id);
  } catch (err) {
    if (!isPermanentStripeError(err)) throw err; // Stripe sends the event again
    byHand("Stripe refused to cancel it", {
      subscriptions: [match.id],
      error: stripeErrorText(err),
    });
    return null;
  }
  logOf(deps).info(`Canceled a subscription after a ${reason}`, {
    charge: charge.id,
    customerId: charge.customer,
    subscription: match.id,
  });
  return match.id;
}

/** Did this event say that money for TCGTempo Pro arrived? */
function isPaidEvent(event: EventLike, uid: string): boolean {
  const obj = event.data.object;
  if (event.type === "invoice.paid") {
    const details = field(field(obj, "parent"), "subscription_details");
    return field(field(details, "metadata"), "app") === APP_TAG;
  }
  if (!event.type.startsWith("checkout.session.")) return false;
  const metadata = field(obj, "metadata");
  const ours = field(metadata, "app") === APP_TAG || field(metadata, "firebaseUID") === uid;
  return ours && field(obj, "payment_status") !== "unpaid";
}

export interface WebhookRequest {
  method: string;
  rawBody: Buffer | string | undefined;
  signature: string | string[] | undefined;
}
export interface WebhookResponse {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Verify, de-duplicate, re-fetch, recompute. Throws only on a processing failure (index.ts answers
 * 500, so Stripe retries); bad signatures are 400 and never processed.
 */
export async function handleStripeWebhook(
  deps: BillingDeps,
  req: WebhookRequest,
  webhookSecret: string,
): Promise<WebhookResponse> {
  if (req.method !== "POST") return { status: 405, body: { error: "method not allowed" } };
  let event: EventLike;
  try {
    event = constructWebhookEvent(req.rawBody ?? "", req.signature, webhookSecret);
  } catch {
    return { status: 400, body: { error: "invalid signature" } };
  }
  if (!HANDLED_EVENTS.has(event.type)) return { status: 200, body: { ignored: event.type } };
  if (!isStripeId(event.id, "evt")) return { status: 400, body: { error: "invalid event id" } };

  const marker = deps.firestore.doc(`stripeEvents/${event.id}`);
  if ((await marker.get()).exists) return { status: 200, body: { duplicate: true } };

  const charge = await eventCharge(deps, event);
  // Before the recompute below, which then reads the canceled state.
  if (charge) await endSubscriptionOf(deps, event, charge);

  const uid = await resolveEventUid(deps, event, charge);
  let pro: boolean | null = null;
  if (uid) {
    const r = await syncFromStripe(deps, uid);
    pro = r.pro;
    // A late event of a subscription that has ended since is no surprise; anything else is.
    const ended = r.subscriptions.length > 0 && !r.subscriptions.some(isLive);
    if (!pro && !r.userDeleted && !r.superseded && !ended && isPaidEvent(event, uid))
      logOf(deps).error("A payment for Pro arrived, but the account isn't Pro", {
        alert: ALERT.paidNotPro,
        uid,
        event: event.id,
        type: event.type,
        customerId: idOf(field(event.data.object, "customer")),
        subscriptions: r.subscriptions.map((s) => `${s.id} ${s.status}`),
      });
  }

  // Recorded only after a successful recompute: a failed attempt is retried by Stripe.
  await marker.set({
    type: event.type,
    processedAt: deps.serverTimestamp(),
    expireAt: new Date(deps.now() + STRIPE_EVENT_TTL_MS),
    matched: uid !== null,
  });
  return { status: 200, body: uid ? { received: true, pro } : { received: true, unmatched: true } };
}
