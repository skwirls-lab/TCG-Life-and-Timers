// @req SEAT-002
import { describe, expect, it } from "vitest";
import { damageColumns } from "./CommanderTab";

describe("damageColumns", () => {
  it("4 players see everybody in one row on a panel turned to the side", () => {
    expect(damageColumns(4, 628)).toBe(4); // iPhone in Safari
    expect(damageColumns(4, 517)).toBe(4); // iPhone SE
  });
  it("fills the rows evenly on upright and crowded panels", () => {
    expect(damageColumns(2, 354)).toBe(2);
    expect(damageColumns(3, 354)).toBe(3);
    expect(damageColumns(4, 354)).toBe(2);
    expect(damageColumns(5, 354)).toBe(3);
    expect(damageColumns(8, 628)).toBe(4);
  });
});
