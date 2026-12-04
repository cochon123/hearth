/**
 * The checks make each building from the last one and what changed since (`buildingOfDoc`). That building must be the one a whole compile gives, to the byte, whatever came before it: a step
 * of the same house, an undo, or another house altogether.
 */
import { describe, expect, it } from "vitest";
import { canonicalText, compile } from "@hearth/compiler";
import { loadHouse, SLICE_HOUSES, walk } from "@hearth/compiler/testing";
import { buildingOfDoc } from "./analysis";

describe("the checks' building, made from the one before", () => {
  it("is the whole compile at every step of random edits, undos and redos, across houses", () => {
    let steps = 0;
    for (const [n, name] of SLICE_HOUSES.entries()) {
      for (const step of walk(loadHouse(name), 40 + n, 60, true)) {
        expect(canonicalText(buildingOfDoc(step.history.head)), `${name}, step ${steps} (${step.how})`).toBe(canonicalText(compile(step.history.head)));
        steps += 1;
      }
    }
    // going back to the first house after the others
    const first = loadHouse(SLICE_HOUSES[0]).head;
    expect(canonicalText(buildingOfDoc(first))).toBe(canonicalText(compile(first)));
    expect(steps).toBeGreaterThan(60);
  });
});
