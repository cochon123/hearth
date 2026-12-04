/** Regression cases formerly tested through the drawing set's independent structural marks. */
import { describe, expect, it } from "vitest";
import { beamSupportGaps } from "./beam-support";

const beam = { a: { x: 0, y: 0 }, b: { x: 6000, y: 0 } };
describe("measured structural beam gaps", () => {
  it("includes intermediate bearing walls", () => {
    const middle = { a: { x: 3000, y: -1000 }, b: { x: 3000, y: 1000 }, thicknessMm: 200 };
    expect(beamSupportGaps(beam, [middle], []).longest).toBe(3000);
  });
  it("does not treat a post outside the support tolerance as holding up the beam", () => {
    const post = { position: { x: 3000, y: 260 }, sizeMm: 140 };
    expect(beamSupportGaps(beam, [], [post]).longest).toBe(6000);
  });
});
