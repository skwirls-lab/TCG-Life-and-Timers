// Per-user limits of the payment callables: the pure window check (billing.test.ts covers the doc).
// @req SEC-002
import { describe, expect, it } from "vitest";
import { RATE_LIMITS, takeSlot } from "../../functions/src/logic/rateLimit";

const T = 1_800_000_000_000;

describe("takeSlot", () => {
  it("allows up to the maximum within the window, then again as calls age out", () => {
    const windows = [{ ms: 1000, max: 2 }];
    const one = takeSlot(undefined, T, windows);
    const two = takeSlot(one, T + 100, windows);
    expect(two).toEqual([T, T + 100]);
    expect(takeSlot(two, T + 200, windows)).toBeNull();
    expect(takeSlot(two, T + 1000, windows)).toEqual([T + 100, T + 1000]);
  });

  it("applies every window and keeps the list short", () => {
    let calls: number[] | null = [];
    let now = T;
    for (let i = 0; i < 20; i++, now += 60_000) {
      calls = takeSlot(calls, now, RATE_LIMITS.refresh);
      expect(calls).not.toBeNull();
      expect(takeSlot(calls, now + 29_999, RATE_LIMITS.refresh)).toBeNull(); // once per 30 s
    }
    expect(calls).toHaveLength(20);
    expect(takeSlot(calls, now, RATE_LIMITS.refresh)).toBeNull(); // 20 per hour
    expect(takeSlot(calls, T + 60 * 60_000, RATE_LIMITS.refresh)).toHaveLength(20);
  });

  it("ignores junk and times in the future (a clock that went back)", () => {
    expect(takeSlot("x", T, RATE_LIMITS.portal)).toEqual([T]);
    expect(takeSlot([T + 5, "y", NaN], T, RATE_LIMITS.refresh)).toEqual([T]);
  });
});
