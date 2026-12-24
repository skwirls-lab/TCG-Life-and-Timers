/**
 * The app's own Stripe integration (replaces the "Run Payments with Stripe" extension, D-082).
 *
 * Every Stripe call the functions make goes through `StripePort`, a small interface over the
 * official SDK. The handlers (./billing.ts, ./deleteUserData.ts) receive a port, so the tests pass
 * an in-memory fake and never reach api.stripe.com. `stripeSdkPort` is the production adapter.
 *
 * The secret key arrives from Secret Manager (STRIPE_SECRET_KEY, index.ts) and is never logged.
 */
import Stripe from "stripe";

/**
 * Pinned Stripe API version: the one the installed SDK ships with (`Stripe.API_VERSION`; a test
 * fails when an SDK upgrade changes it, so the pin moves on purpose).
 */
export const STRIPE_API_VERSION = "2026-11-18.endive" as const;

export interface StripeSubscription {
  id: string;
  /** active | trialing | past_due | unpaid | paused | canceled | incomplete | incomplete_expired */
  status: string;
  customer: string;
  priceIds: string[];
  /** The Stripe products of the subscription's items (prod_…); decides whether it is TCGTempo's. */
  productIds: string[];
  metadata: Record<string, string>;
  /** Billing interval of the recurring price: "month" | "year" | "week" | "day"; null if unknown. */
  interval?: string | null;
  /**
   * The current billing period, epoch ms (the latest of the items' periods); null if unknown.
   * Stripe moves the period on when a renewal is due, paid or not: while `past_due`, the START of
   * the current period is when the paid time ran out.
   */
  currentPeriodStart?: number | null;
  currentPeriodEnd?: number | null;
  /** true when the subscription ends at the period end instead of renewing. */
  cancelAtPeriodEnd?: boolean;
  /** A scheduled cancellation time, epoch ms (the portal may set this instead of the flag). */
  cancelAt?: number | null;
  /** When the subscription started, epoch ms. */
  startDate?: number | null;
  /** Id of the most recent invoice (in_…); reading the id needs no invoice permission. */
  latestInvoice?: string | null;
  /** Price of one period in the smallest currency unit, before tax and discounts. */
  amount?: number | null;
  currency?: string | null;
}

/** A charge, for refunds and disputes (./refunds.ts). */
export interface StripeCharge {
  id: string;
  customer: string | null;
  paymentIntent: string | null;
  amount: number;
  currency: string | null;
  /** true only when the whole amount was refunded */
  refunded: boolean;
  disputed: boolean;
  /** epoch ms */
  created: number;
  description: string;
  metadata: Record<string, string>;
}

/** What a payment paid for (Stripe "invoice payment"). */
export interface PaidInvoice {
  invoice: string;
  subscription: string | null;
}

/** An open Checkout session of a customer. */
export interface OpenCheckoutSession {
  id: string;
  clientReferenceId: string | null;
  metadata: Record<string, string>;
}

/** The TCGTempo-only customer portal configuration (./portalConfig.ts). */
export interface PortalConfigSpec {
  /** The plans a customer may switch between, by product. */
  products: { product: string; prices: string[] }[];
  privacyUrl: string;
  termsUrl: string;
  metadata: Record<string, string>;
}

/** A one-time payment (PaymentIntent + its latest charge), in the shape entitlements.ts reads. */
export interface StripePayment {
  id: string;
  /** PaymentIntent status ("succeeded" grants) */
  status: string;
  amount: number;
  amountReceived: number;
  /** From the latest charge: refunds and disputes revoke lifetime (B-8). */
  amountRefunded: number;
  refunded: boolean;
  disputed: boolean;
  /** The price bought, as recorded server-side by createCheckoutSession (metadata.priceId). */
  priceId: string | null;
  metadata: Record<string, string>;
}

export interface StripeCustomer {
  id: string;
  deleted: boolean;
  email: string | null;
  metadata: Record<string, string>;
}

export interface StripePrice {
  id: string;
  active: boolean;
  /** true for recurring (subscription) prices, false for one-time prices */
  recurring: boolean;
  /** The product this price belongs to (prod_…). */
  product: string | null;
}

export interface CheckoutSessionParams {
  mode: "subscription" | "payment";
  customer: string;
  priceId: string;
  uid: string;
  successUrl: string;
  cancelUrl: string;
  automaticTax: boolean;
  allowPromotionCodes: boolean;
}

/** `metadata.app` on every object the app creates in the shared Stripe account. */
export const APP_TAG = "tcgtempo";

export interface StripePort {
  /** Create a customer. `idempotencyKey` makes concurrent / retried calls return the same one. */
  createCustomer(
    p: { uid: string; email: string | null },
    idempotencyKey: string,
  ): Promise<{ id: string }>;
  /** null when the customer doesn't exist. */
  retrieveCustomer(id: string): Promise<StripeCustomer | null>;
  /** Resolves when the customer is deleted or no longer exists. */
  deleteCustomer(id: string): Promise<void>;
  /** null when the price doesn't exist. */
  retrievePrice(id: string): Promise<StripePrice | null>;
  createCheckoutSession(p: CheckoutSessionParams): Promise<{ id: string; url: string }>;
  /** The customer's Checkout sessions that can still be paid. */
  listOpenCheckoutSessions(customer: string): Promise<OpenCheckoutSession[]>;
  /** Close a Checkout session. Resolves when it is no longer open (expired, or just completed). */
  expireCheckoutSession(id: string): Promise<void>;
  createPortalSession(p: {
    customer: string;
    returnUrl: string;
    /** A portal configuration id (bpc_…); without one Stripe uses the account's default. */
    configuration?: string;
  }): Promise<{ url: string }>;
  /** The account's active portal configurations (this app's and everyone else's). */
  listPortalConfigurations(): Promise<{ id: string; metadata: Record<string, string> }[]>;
  createPortalConfiguration(
    spec: PortalConfigSpec,
    idempotencyKey: string,
  ): Promise<{ id: string }>;
  /** Only ever called for a configuration tagged `metadata.app = tcgtempo`. */
  updatePortalConfiguration(id: string, spec: PortalConfigSpec): Promise<void>;
  /** Every subscription of the customer, any status (current state, never cached). */
  listSubscriptions(customer: string): Promise<StripeSubscription[]>;
  /** Cancel immediately. Resolves when it is canceled or no longer exists. */
  cancelSubscription(id: string): Promise<void>;
  /** The customer's PaymentIntents with their latest charge (only read when lifetime is sold). */
  listPayments(customer: string): Promise<StripePayment[]>;
  /** null when the charge doesn't exist. */
  retrieveCharge(id: string): Promise<StripeCharge | null>;
  /**
   * The invoice a PaymentIntent paid, or null when it paid none. Needs the "Invoices: Read"
   * permission; a restricted key without it rejects (isPermanentStripeError).
   */
  paidInvoice(paymentIntent: string): Promise<PaidInvoice | null>;
}

/** Subscription statuses that can still bill (everything but the terminal ones). */
const TERMINAL = new Set(["canceled", "incomplete_expired"]);

export function isBillableSubscription(status: unknown): boolean {
  return typeof status === "string" && !TERMINAL.has(status);
}

/** Stripe ids are `<prefix>_` + alphanumerics; anything else is never sent to the API. */
export function isStripeId(id: unknown, prefix: string): id is string {
  return typeof id === "string" && new RegExp(`^${prefix}_[A-Za-z0-9]{1,250}$`).test(id);
}

export function isSubscriptionId(id: string): boolean {
  return isStripeId(id, "sub");
}

/** Parses a comma/whitespace separated list such as "price_a, price_b". */
export function parseIdList(raw: string | undefined): Set<string> {
  return new Set((raw ?? "").split(/[\s,]+/).filter(Boolean));
}

const idOf = (v: unknown): string | null =>
  typeof v === "string" ? v : v && typeof v === "object" && "id" in v ? String(v.id) : null;

function stringMap(m: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (m && typeof m === "object")
    for (const [k, v] of Object.entries(m)) if (typeof v === "string") out[k] = v;
  return out;
}

function isMissing(err: unknown): boolean {
  const e = err as { statusCode?: unknown; code?: unknown } | null;
  return e?.statusCode === 404 || e?.code === "resource_missing";
}

/**
 * Stripe refused the request itself (a missing permission, a bad parameter): retrying the same
 * call can't help. False for rate limits, outages and network errors.
 */
export function isPermanentStripeError(err: unknown): boolean {
  const status = (err as { statusCode?: unknown } | null)?.statusCode;
  return (
    typeof status === "number" && status >= 400 && status < 500 && ![408, 409, 429].includes(status)
  );
}

/** Error text without request details (no keys, no headers). */
export function stripeErrorText(err: unknown): string {
  const e = err as { type?: unknown; code?: unknown; statusCode?: unknown } | null;
  const parts = [e?.type, e?.code, e?.statusCode].filter((x) => x !== undefined && x !== null);
  return parts.length ? parts.map(String).join("/") : "stripe error";
}

const secondsToMs = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v * 1000 : null;

export function mapSubscription(s: Stripe.Subscription): StripeSubscription {
  const items = s.items.data;
  // Since API 2025-03-31 the period lives on the items; older payloads carry it on the subscription.
  const legacy = s as unknown as { current_period_start?: unknown; current_period_end?: unknown };
  const latest = (times: (number | null)[]): number | null => {
    const known = times.filter((x): x is number => x !== null);
    return known.length ? Math.max(...known) : null;
  };
  const amounts = items.map((i) =>
    typeof i.price.unit_amount === "number" ? i.price.unit_amount * (i.quantity ?? 1) : null,
  );
  return {
    id: s.id,
    status: s.status,
    customer: idOf(s.customer) ?? "",
    priceIds: items.map((i) => i.price.id),
    productIds: items.map((i) => idOf(i.price.product)).filter((x): x is string => !!x),
    metadata: stringMap(s.metadata),
    interval: items.find((i) => i.price.recurring)?.price.recurring?.interval ?? null,
    currentPeriodStart: latest([
      ...items.map((i) => secondsToMs(i.current_period_start)),
      secondsToMs(legacy.current_period_start),
    ]),
    currentPeriodEnd: latest([
      ...items.map((i) => secondsToMs(i.current_period_end)),
      secondsToMs(legacy.current_period_end),
    ]),
    cancelAtPeriodEnd: s.cancel_at_period_end === true,
    cancelAt: secondsToMs(s.cancel_at),
    startDate: secondsToMs(s.start_date),
    latestInvoice: idOf(s.latest_invoice),
    amount: amounts.reduce<number | null>((a, b) => (a === null || b === null ? null : a + b), 0),
    currency: typeof s.currency === "string" ? s.currency : null,
  };
}

export function mapCharge(c: Stripe.Charge): StripeCharge {
  return {
    id: c.id,
    customer: idOf(c.customer),
    paymentIntent: idOf(c.payment_intent),
    amount: c.amount,
    currency: c.currency ?? null,
    refunded: c.refunded === true,
    disputed: c.disputed === true,
    created: secondsToMs(c.created) ?? 0,
    description: c.description ?? "",
    metadata: stringMap(c.metadata),
  };
}

export function mapPaymentIntent(pi: Stripe.PaymentIntent): StripePayment {
  const charge =
    pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : undefined;
  const metadata = stringMap(pi.metadata);
  return {
    id: pi.id,
    status: pi.status,
    amount: pi.amount,
    amountReceived: pi.amount_received,
    amountRefunded: charge?.amount_refunded ?? 0,
    refunded: charge?.refunded ?? false,
    disputed: charge?.disputed ?? false,
    priceId: metadata.priceId ?? null,
    metadata,
  };
}

/**
 * What the TCGTempo portal lets a customer do: cancel at the period end, update the card, see
 * invoices, and switch between our own plans. Nothing about other products of the account.
 */
function portalConfigParams(spec: PortalConfigSpec) {
  return {
    name: "TCGTempo",
    business_profile: {
      headline: "TCGTempo Pro",
      privacy_policy_url: spec.privacyUrl,
      terms_of_service_url: spec.termsUrl,
    },
    features: {
      customer_update: { enabled: false },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ["price"],
        proration_behavior: "create_prorations",
        products: spec.products,
      },
    },
    metadata: spec.metadata,
  } satisfies Stripe.BillingPortal.ConfigurationCreateParams;
}

/** The production port over the official SDK (`maxNetworkRetries` retries 5xx/429 safely). */
export function stripeSdkPort(secretKey: string, config: Stripe.StripeConfig = {}): StripePort {
  const stripe = new Stripe(secretKey, {
    apiVersion: STRIPE_API_VERSION,
    maxNetworkRetries: 2,
    appInfo: { name: "tcgtempo-functions" },
    ...config,
  });
  return {
    async createCustomer({ uid, email }, idempotencyKey) {
      const c = await stripe.customers.create(
        { ...(email ? { email } : {}), metadata: { firebaseUID: uid } },
        { idempotencyKey },
      );
      return { id: c.id };
    },
    async retrieveCustomer(id) {
      try {
        const c = await stripe.customers.retrieve(id);
        if ("deleted" in c && c.deleted) return { id, deleted: true, email: null, metadata: {} };
        const live = c as Stripe.Customer;
        return {
          id,
          deleted: false,
          email: live.email ?? null,
          metadata: stringMap(live.metadata),
        };
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },
    async deleteCustomer(id) {
      try {
        await stripe.customers.del(id);
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
    },
    async retrievePrice(id) {
      try {
        const p = await stripe.prices.retrieve(id);
        return {
          id: p.id,
          active: p.active,
          recurring: p.type === "recurring",
          product: idOf(p.product),
        };
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },
    async createCheckoutSession(p) {
      const metadata = { app: APP_TAG, firebaseUID: p.uid };
      const params: Stripe.Checkout.SessionCreateParams = {
        mode: p.mode,
        customer: p.customer,
        client_reference_id: p.uid,
        line_items: [{ price: p.priceId, quantity: 1 }],
        allow_promotion_codes: p.allowPromotionCodes,
        success_url: p.successUrl,
        cancel_url: p.cancelUrl,
        metadata,
        ...(p.mode === "subscription"
          ? { subscription_data: { metadata } }
          : { payment_intent_data: { metadata: { ...metadata, priceId: p.priceId } } }),
        ...(p.automaticTax
          ? { automatic_tax: { enabled: true }, customer_update: { address: "auto", name: "auto" } }
          : {}),
      };
      const s = await stripe.checkout.sessions.create(params);
      if (!s.url) throw new Error("stripe returned a checkout session without a url");
      return { id: s.id, url: s.url };
    },
    async listOpenCheckoutSessions(customer) {
      const list = await stripe.checkout.sessions.list({ customer, status: "open", limit: 100 });
      return list.data.map((s) => ({
        id: s.id,
        clientReferenceId: s.client_reference_id,
        metadata: stringMap(s.metadata),
      }));
    },
    async expireCheckoutSession(id) {
      try {
        await stripe.checkout.sessions.expire(id);
      } catch (err) {
        // 400: it isn't open any more (expired, or paid a moment ago), which is the goal state.
        if (isMissing(err) || (err as { statusCode?: unknown }).statusCode === 400) return;
        throw err;
      }
    },
    async createPortalSession({ customer, returnUrl, configuration }) {
      const s = await stripe.billingPortal.sessions.create({
        customer,
        return_url: returnUrl,
        ...(configuration ? { configuration } : {}),
      });
      return { url: s.url };
    },
    async listPortalConfigurations() {
      const list = await stripe.billingPortal.configurations
        .list({ active: true, limit: 100 })
        .autoPagingToArray({ limit: 1000 });
      return list.map((c) => ({ id: c.id, metadata: stringMap(c.metadata) }));
    },
    async createPortalConfiguration(spec, idempotencyKey) {
      const c = await stripe.billingPortal.configurations.create(portalConfigParams(spec), {
        idempotencyKey,
      });
      return { id: c.id };
    },
    async updatePortalConfiguration(id, spec) {
      await stripe.billingPortal.configurations.update(id, portalConfigParams(spec));
    },
    async listSubscriptions(customer) {
      const list = await stripe.subscriptions
        .list({ customer, status: "all", limit: 100 })
        .autoPagingToArray({ limit: 1000 });
      return list.map(mapSubscription);
    },
    async cancelSubscription(id) {
      if (!isSubscriptionId(id)) throw new Error(`invalid subscription id: ${JSON.stringify(id)}`);
      try {
        await stripe.subscriptions.cancel(id);
      } catch (err) {
        if (isMissing(err)) return;
        // Canceling an already-canceled subscription answers 400; that is the goal state.
        const e = err as { statusCode?: unknown; message?: unknown };
        if (e.statusCode === 400 && /cancel/i.test(String(e.message ?? ""))) return;
        throw err;
      }
    },
    async listPayments(customer) {
      const list = await stripe.paymentIntents
        .list({ customer, limit: 100, expand: ["data.latest_charge"] })
        .autoPagingToArray({ limit: 1000 });
      return list.map(mapPaymentIntent);
    },
    async retrieveCharge(id) {
      try {
        return mapCharge(await stripe.charges.retrieve(id));
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },
    async paidInvoice(paymentIntent) {
      const list = await stripe.invoicePayments.list({
        payment: { type: "payment_intent", payment_intent: paymentIntent },
        expand: ["data.invoice"],
        limit: 1,
      });
      const paid = list.data[0];
      const invoice = idOf(paid?.invoice);
      if (!paid || !invoice) return null;
      const full = typeof paid.invoice === "string" ? null : (paid.invoice as Stripe.Invoice);
      return { invoice, subscription: idOf(full?.parent?.subscription_details?.subscription) };
    },
  };
}

/** Verify a webhook signature and parse the event (throws on a bad / stale signature). */
export function constructWebhookEvent(
  rawBody: Buffer | string,
  signature: string | string[] | undefined,
  secret: string,
): Stripe.Event {
  if (!signature) throw new Error("missing stripe-signature header");
  if (!secret) throw new Error("webhook secret not configured");
  return Stripe.webhooks.constructEvent(rawBody, signature, secret);
}

/** Test helper re-export: signs a payload like Stripe does (the real SDK implementation). */
export function signWebhookPayload(payload: string, secret: string, timestamp?: number): string {
  return Stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp });
}

export const SDK_API_VERSION: string = Stripe.API_VERSION;
