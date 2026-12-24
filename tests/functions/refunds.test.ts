// Which subscription a refunded / disputed charge paid for (pure; billing.test.ts covers the flow).
// @req PAY-003 @req SEC-002
import { describe, expect, it } from "vitest";
import { matchCharge } from "../../functions/src/logic/refunds";
import type { StripeCharge, StripeSubscription } from "../../functions/src/logic/stripe";

const DAY = 24 * 60 * 60 * 1000;
const MONTH = 30 * DAY;
const START = Date.UTC(2027, 0, 1);

/** Monthly, in its third period. */
const sub = (over: Partial<StripeSubscription> = {}): StripeSubscription => ({
  id: "sub_m",
  status: "active",
  customer: "cus_1",
  priceIds: ["price_m"],
  productIds: ["prod_tcgtempo"],
  metadata: {},
  startDate: START,
  currentPeriodStart: START + 2 * MONTH,
  currentPeriodEnd: START + 3 * MONTH,
  latestInvoice: "in_3",
  amount: 199,
  currency: "usd",
  ...over,
});
const charge = (over: Partial<StripeCharge> = {}): StripeCharge => ({
  id: "ch_1",
  customer: "cus_1",
  paymentIntent: "pi_1",
  amount: 199,
  currency: "usd",
  refunded: true,
  disputed: false,
  created: START + 2 * MONTH + 60 * 60 * 1000,
  description: "Subscription update",
  metadata: {},
  ...over,
});
const match = { kind: "subscription", id: "sub_m" };

describe("matchCharge without the invoice permission (customer, time, amount)", () => {
  it("a refund of the current period's payment, also when a retry paid days later", () => {
    expect(matchCharge(charge(), "refund", [sub()], [], null)).toEqual(match);
    const late = charge({ created: START + 2 * MONTH + 9 * DAY });
    expect(matchCharge(late, "refund", [sub()], [], null)).toEqual(match);
  });

  it("a first payment made seconds before the period's start still counts", () => {
    const s = sub({ currentPeriodStart: START, currentPeriodEnd: START + MONTH });
    expect(matchCharge(charge({ created: START - 5_000 }), "refund", [s], [], null)).toEqual(match);
  });

  it("a refund of an older period never matches; a dispute of one does", () => {
    const old = charge({ created: START + MONTH + 60_000 });
    expect(matchCharge(old, "refund", [sub()], [], null)).toEqual({ kind: "none" });
    expect(matchCharge(old, "dispute", [sub()], [], null)).toEqual(match);
    // Paid before this subscription existed (an earlier, ended one).
    const before = charge({ created: START - 10 * DAY });
    expect(matchCharge(before, "dispute", [sub()], [], null)).toEqual({ kind: "none" });
  });

  it("two of ours: the amount decides, then the closest start", () => {
    const yearly = sub({ id: "sub_y", amount: 1999 });
    const c = charge({ amount: 1999 });
    expect(matchCharge(c, "refund", [sub(), yearly], [], null)).toMatchObject({ id: "sub_y" });
    const twin = sub({ id: "sub_twin", currentPeriodStart: START + 2 * MONTH + 20 * DAY });
    const second = charge({ created: START + 2 * MONTH + 20 * DAY + 1000 });
    expect(matchCharge(second, "refund", [sub(), twin], [], null)).toMatchObject({
      id: "sub_twin",
    });
    expect(matchCharge(charge(), "refund", [sub(), twin], [], null)).toMatchObject(match);
  });

  it("another amount (tax, a coupon) counts only when nothing else could be meant", () => {
    const taxed = charge({ amount: 215 });
    expect(matchCharge(taxed, "refund", [sub()], [], null)).toEqual(match);
    const other = sub({ id: "sub_other", productIds: ["prod_other"], amount: 215 });
    expect(matchCharge(taxed, "refund", [sub()], [other], null)).toEqual({ kind: "unclear" });
    expect(matchCharge(taxed, "refund", [sub(), sub({ id: "sub_2" })], [], null)).toEqual({
      kind: "unclear",
    });
    const manual = charge({ amount: 215, description: "Tournament fee" });
    expect(matchCharge(manual, "refund", [sub()], [], null)).toEqual({ kind: "unclear" });
    expect(matchCharge(charge({ currency: "eur" }), "refund", [sub()], [other], null)).toEqual({
      kind: "unclear",
    });
  });

  it("another product with the same price on the same customer is never guessed", () => {
    const other = sub({ id: "sub_other", productIds: ["prod_other"] });
    expect(matchCharge(charge(), "dispute", [sub()], [other], null)).toEqual({ kind: "unclear" });
  });

  it("one-time purchases, no live subscription, unknown dates", () => {
    const oneTime = charge({ metadata: { priceId: "price_life" } });
    expect(matchCharge(oneTime, "refund", [sub()], [], null)).toEqual({ kind: "none" });
    expect(matchCharge(charge(), "refund", [], [sub()], null)).toEqual({ kind: "none" });
    const unknown = sub({ startDate: null, currentPeriodStart: null });
    expect(matchCharge(charge(), "refund", [unknown], [], null)).toEqual({ kind: "unclear" });
  });
});

describe("matchCharge with the invoice the charge paid", () => {
  const paid = { invoice: "in_3", subscription: "sub_m" };
  it("the latest invoice is the current period, whatever the amount says", () => {
    expect(matchCharge(charge({ amount: 5 }), "refund", [sub()], [], paid)).toEqual(match);
    expect(
      matchCharge(charge(), "refund", [sub()], [], { invoice: "in_3", subscription: null }),
    ).toEqual(match);
  });

  it("an older invoice: refund none, dispute yes; but a later small invoice hides nothing", () => {
    const old = charge({ created: START + 60_000 });
    const first = { invoice: "in_1", subscription: "sub_m" };
    expect(matchCharge(old, "refund", [sub()], [], first)).toEqual({ kind: "none" });
    expect(matchCharge(old, "dispute", [sub()], [], first)).toEqual(match);
    // The period's own payment, after a plan change made another (latest) invoice.
    expect(matchCharge(charge(), "refund", [sub()], [], first)).toEqual(match);
  });

  it("an invoice of something else never matches", () => {
    const foreign = { invoice: "in_x", subscription: "sub_other" };
    expect(matchCharge(charge(), "dispute", [sub()], [], foreign)).toEqual({ kind: "none" });
    expect(
      matchCharge(charge(), "refund", [sub()], [], { invoice: "in_x", subscription: null }),
    ).toEqual({ kind: "none" });
  });
});
