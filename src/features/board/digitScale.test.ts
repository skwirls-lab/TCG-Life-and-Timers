// @req LAY-007 @req TMR-042
import { describe, expect, it } from "vitest";
import { digitScale, REFERENCE_EM, scaleForWidth } from "./digitScale";

describe("digit scale", () => {
  it("leaves phone fonts alone and shrinks wide ones just enough", () => {
    expect(scaleForWidth(2.56)).toBe(1); // Arial-like
    expect(scaleForWidth(2.913)).toBe(1); // Inter
    expect(3.183 * scaleForWidth(3.183)).toBeCloseTo(REFERENCE_EM, 5); // DejaVu Sans
    expect(scaleForWidth(9)).toBe(0.75);
  });
  it("is 1 where nothing can be measured", () => {
    expect(digitScale()).toBe(1);
  });
});
