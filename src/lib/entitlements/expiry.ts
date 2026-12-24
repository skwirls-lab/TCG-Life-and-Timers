/**
 * When a stored entitlement stops counting (PAY-003). Pure. A subscription's Pro lasts until
 * RENEWAL_GRACE_MS after its paid period (`currentPeriodEnd`), unless a renewal moved that date
 * on: a cancellation message from Stripe that never arrived can't give Pro for ever. The same rule
 * is in firestore.rules (isPro) and functions/src/logic/entitlements.ts: change all three.
 */

export const RENEWAL_GRACE_MS = 3 * 24 * 60 * 60 * 1000;
/** After the renewal date, give Stripe's own message this long before asking the server. */
export const RENEWAL_CHECK_DELAY_MS = 10 * 60 * 1000;

type Doc = Record<string, unknown> | null | undefined;

/** epoch ms the paid time ends, for a subscription doc that says when; else null (no expiry). */
function subscriptionEnd(doc: Doc): number | null {
  if (doc?.source !== "subscription") return null;
  return typeof doc.currentPeriodEnd === "number" ? doc.currentPeriodEnd : null;
}

/** Does this (server) entitlement doc grant Pro now? Unknown shapes don't. */
export function entitledNow(doc: Doc, now: number): boolean {
  if (doc?.pro !== true) return false;
  const end = subscriptionEnd(doc);
  return end === null || now < end + RENEWAL_GRACE_MS;
}

/** The subscription is waiting for a payment that failed; a new card would fix it. */
export function isPaymentFailed(doc: { status?: unknown } | null | undefined): boolean {
  return doc?.status === "past_due" || doc?.status === "unpaid";
}

/**
 * epoch ms from which the doc looks out of date and the server should be asked to re-read Stripe;
 * null when it can't get out of date. A past_due doc is current until its grace runs out.
 */
export function renewalCheckAt(doc: Doc): number | null {
  if (doc?.pro !== true) return null;
  const end = subscriptionEnd(doc);
  if (end === null) return null;
  return end + (isPaymentFailed(doc) ? RENEWAL_GRACE_MS : RENEWAL_CHECK_DELAY_MS);
}
