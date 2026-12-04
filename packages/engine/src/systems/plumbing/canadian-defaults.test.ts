import { describe, expect, it } from "vitest";
import { minDrainSlopePercent, trapArmLimitMm } from "./catalog";

/** National Plumbing Code of Canada 2020, Division B: 2.4.8.1.(1) (page 2-30) and Table 2.5.6.3. (page 2-41). */
describe("plumbing defaults follow the National Plumbing Code of Canada 2020", () => {
  it("falls at least 1 in 50 (2 %) up to and including NPS 3 (75 mm)", () => {
    expect(minDrainSlopePercent(38)).toBe(2);
    expect(minDrainSlopePercent(50)).toBe(2);
    expect(minDrainSlopePercent(75)).toBe(2);
    expect(minDrainSlopePercent(100)).toBe(1);
  });
  it("allows trap arms of 1.5, 1.8, 2.4, 3.6 and 9.8 m for NPS 1¼, 1½, 2, 3 and 4", () => {
    expect([32, 38, 50, 75, 100].map(trapArmLimitMm)).toEqual([1500, 1800, 2400, 3600, 9800]);
  });
});
