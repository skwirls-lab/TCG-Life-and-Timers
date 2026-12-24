/**
 * Which subscription did a refunded or disputed charge pay for? Pure; ./billing.ts does the Stripe
 * calls and the cancellation.
 *
 * Since Stripe API 2025-03-31 a charge no longer names its invoice. The exact link is the invoice
 * payment (`paid`), but reading it needs the "Invoices: Read" permission, which the restricted key
 * may not have. Without it the charge is matched by customer, time and amount: Stripe charges a
 * renewal just after the period starts, so a charge made since the current period began paid for
 * that period, and an earlier charge paid for an older one.
 */
import type { PaidInvoice, StripeCharge, StripeSubscription } from "./stripe";

/** Charge and subscription timestamps of one purchase can be a little apart, in either order. */
export const CHARGE_TIME_SLACK_MS = 60 * 60 * 1000;

export type ChargeReason =
  /** Fully refunded: only the current period counts. */
  | "refund"
  /** Disputed: any payment of the subscription counts (the card must not be charged again). */
  | "dispute";

export type ChargeMatch =
  | { kind: "subscription"; id: string }
  /** It paid for something else (another product, an older period, a one-time purchase). */
  | { kind: "none" }
  /** It may be one of ours, but the evidence isn't good enough to cancel on. */
  | { kind: "unclear" };

const NONE: ChargeMatch = { kind: "none" };
const UNCLEAR: ChargeMatch = { kind: "unclear" };

const since = (s: StripeSubscription, reason: ChargeReason): number | null =>
  (reason === "refund" ? (s.currentPeriodStart ?? s.startDate) : s.startDate) ?? null;

const madeSince = (charge: StripeCharge, start: number) =>
  charge.created >= start - CHARGE_TIME_SLACK_MS;

const sameAmount = (charge: StripeCharge, s: StripeSubscription) =>
  typeof s.amount === "number" &&
  s.amount === charge.amount &&
  (!s.currency || !charge.currency || s.currency === charge.currency);

/**
 * `ours` / `others`: the customer's LIVE subscriptions, to the TCGTempo product and to anything
 * else sold on the shared Stripe account.
 */
export function matchCharge(
  charge: StripeCharge,
  reason: ChargeReason,
  ours: readonly StripeSubscription[],
  others: readonly StripeSubscription[],
  paid: PaidInvoice | null,
): ChargeMatch {
  // One-time purchases carry the price createCheckoutSession recorded (entitlements.ts handles
  // refunds of those); subscription charges never do.
  if (ours.length === 0 || charge.metadata.priceId) return NONE;

  if (paid) {
    const s = ours.find(
      (x) => x.id === paid.subscription || (!!x.latestInvoice && x.latestInvoice === paid.invoice),
    );
    if (!s) return NONE;
    if (reason === "refund" && s.latestInvoice !== paid.invoice) {
      const start = since(s, reason);
      if (start === null) return UNCLEAR;
      if (!madeSince(charge, start)) return NONE; // an older period
    }
    return { kind: "subscription", id: s.id };
  }

  const inTime = (s: StripeSubscription) => {
    const start = since(s, reason);
    return start !== null && madeSince(charge, start);
  };
  const candidates = ours.filter(inTime);
  if (candidates.length === 0) return ours.some((s) => since(s, reason) === null) ? UNCLEAR : NONE;

  const exact = candidates.filter((s) => sameAmount(charge, s));
  if (exact.length > 0) {
    if (others.some((s) => inTime(s) && sameAmount(charge, s))) return UNCLEAR;
    // Two of ours with the same price (a double purchase): the one whose start is closest.
    const distance = (s: StripeSubscription) => Math.abs(charge.created - (since(s, reason) ?? 0));
    const best = exact.reduce((a, b) => (distance(b) < distance(a) ? b : a));
    return { kind: "subscription", id: best.id };
  }
  // The amount differs from the price (tax, a discount, a plan switch): sure only when there is
  // nothing else on this customer it could be, and Stripe describes it as a subscription payment.
  if (ours.length === 1 && others.length === 0 && /subscription|invoice/i.test(charge.description))
    return { kind: "subscription", id: candidates[0]!.id };
  return UNCLEAR;
}
