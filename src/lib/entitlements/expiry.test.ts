// When a stored entitlement stops counting (same rule as firestore.rules and the functions).
// @req PAY-003
import { describe, expect, it } from "vitest";
import {
  RENEWAL_GRACE_MS as SERVER_GRACE_MS,
  entitledNow as serverEntitledNow,
} from "../../../functions/src/logic/entitlements";
import {
  RENEWAL_CHECK_DELAY_MS,
  RENEWAL_GRACE_MS,
  entitledNow,
  isPaymentFailed,
  renewalCheckAt,
} from "./expiry";

const END = Date.UTC(2027, 0, 15);
const doc = { pro: true, source: "subscription", status: "active", currentPeriodEnd: END };

describe("entitledNow", () => {
  it("a subscription lasts 3 days past its paid period", () => {
    expect(RENEWAL_GRACE_MS).toBe(3 * 24 * 60 * 60 * 1000);
    expect(entitledNow(doc, END + RENEWAL_GRACE_MS - 1)).toBe(true);
    expect(entitledNow(doc, END + RENEWAL_GRACE_MS)).toBe(false);
  });

  it("agrees with the server's rule on every kind of doc", () => {
    expect(SERVER_GRACE_MS).toBe(RENEWAL_GRACE_MS);
    const docs = [
      null,
      {},
      doc,
      { ...doc, pro: false },
      { ...doc, pro: "true" },
      { ...doc, status: "past_due" },
      { ...doc, currentPeriodEnd: undefined },
      { ...doc, currentPeriodEnd: "soon" },
      { ...doc, source: "manual" },
      { ...doc, source: "lifetime" },
      { pro: true },
    ];
    for (const d of docs)
      for (const now of [END - 1, END + 1, END + RENEWAL_GRACE_MS, END * 2])
        expect(entitledNow(d, now), JSON.stringify([d, now])).toBe(serverEntitledNow(d, now));
    expect(entitledNow({ ...doc, source: "manual" }, END * 2)).toBe(true);
    expect(entitledNow({ pro: true, source: "subscription" }, END * 2)).toBe(true); // older doc
  });
});

describe("renewalCheckAt / isPaymentFailed", () => {
  it("asks soon after the renewal date; a failed payment only when its grace is over", () => {
    expect(renewalCheckAt(doc)).toBe(END + RENEWAL_CHECK_DELAY_MS);
    expect(renewalCheckAt({ ...doc, status: "past_due" })).toBe(END + RENEWAL_GRACE_MS);
    for (const d of [null, { ...doc, pro: false }, { ...doc, source: "manual" }, { pro: true }])
      expect(renewalCheckAt(d)).toBeNull();
  });
  it("past_due and unpaid are failed payments", () => {
    expect(["past_due", "unpaid"].every((status) => isPaymentFailed({ status }))).toBe(true);
    for (const d of [null, undefined, {}, { status: "active" }, { status: "canceled" }])
      expect(isPaymentFailed(d)).toBe(false);
  });
});
