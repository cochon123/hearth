/** The cut stringers of a stair are sized by the compiler: enough sound wood under the notches, whatever the flight's pitch. */
import { describe, expect, it } from "vitest";
import { compile } from "./index";
import { stringerFor } from "./stairs";
import { loadHouse, realHouses } from "./testing";

describe("a stair's stringers", () => {
  it("leave at least 90 mm under the notches (Alberta 9.8.9.4) on every stair of every house, on a 2x12 or a deeper board", () => {
    let stairs = 0;
    for (const { building } of [{ building: compile(loadHouse("slice").head) }, ...realHouses().map((h) => ({ building: compile(h.history.head) }))]) {
      for (const s of building.stairs) {
        stairs++;
        const cut = (s.riser * s.going) / Math.hypot(s.riser, s.going);
        expect(s.stringer.thickness, s.id).toBe(380);
        expect(s.stringer.depth, s.id).toBeGreaterThanOrEqual(2860);
        expect(s.stringer.throat, s.id).toBeGreaterThanOrEqual(900);
        expect(s.stringer.throat, s.id).toBe(Math.round(s.stringer.depth - cut));
      }
    }
    expect(stairs).toBeGreaterThan(0);
  });

  it("is the smallest usual board that leaves the throat, and deeper than any for a stair no usual board suits", () => {
    // 180 mm risers, 255 mm goings: a 2x12 leaves 139 mm; a 2x10 would have left 88 mm, so it is never chosen
    expect(stringerFor(1800, 2550)).toEqual({ depth: 2860, thickness: 380, throat: 1389 });
    // a 200 mm riser on a very long going: the notch takes nearly all of a 2x12's 90 mm, so the 2x14 is needed
    const shallow = stringerFor(2000, 10000);
    expect(shallow.depth).toBe(3370);
    expect(shallow.throat).toBeGreaterThanOrEqual(900);
    // a riser no sawn board can take the notch of is given the board it needs
    const huge = stringerFor(4000, 40000);
    expect(huge.depth).toBeGreaterThan(3880);
    expect(huge.throat).toBeGreaterThanOrEqual(900);
  });
});
