import { describe, expect, it } from "vitest";
import { canonicalText, productsOf, sameCanonical } from "./canonical";
import { compile } from "./compile";
import { loadHouse, SLICE_HOUSES, walk } from "./testing";

describe("sameCanonical says what comparing the canonical text says", () => {
  it("on the awkward values", () => {
    const cases: [unknown, unknown][] = [
      [{ a: 1, b: 2 }, { b: 2, a: 1 }],
      [{ a: 1, b: undefined }, { a: 1 }],
      [{ a: 1, f: () => 1 }, { a: 1 }],
      [[1, undefined], [1, null]],
      [[1, NaN], [1, null]],
      [{ a: Infinity }, { a: null }],
      [{ a: null }, {}],
      [{ a: [1, 2] }, { a: [2, 1] }],
      [{ a: "1" }, { a: 1 }],
      [{ a: {} }, { a: [] }],
      [0, -0],
      [null, undefined],
      [{ a: { b: { c: 1 } } }, { a: { b: { c: 1 } } }],
      [{ a: { b: { c: 1 } } }, { a: { b: { c: 2 } } }],
    ];
    for (const [a, b] of cases) expect(sameCanonical(a, b), JSON.stringify([a, b])).toBe(canonicalText(a) === canonicalText(b));
  });

  it("on every product of the buildings of random edits, against the one before it", () => {
    let compared = 0;
    for (const [n, name] of SLICE_HOUSES.entries()) {
      let before = productsOf(compile(loadHouse(name).head));
      for (const step of walk(loadHouse(name), 70 + n, 40, true)) {
        const now = productsOf(compile(step.history.head));
        for (const [id, p] of now) {
          const was = before.get(id);
          if (!was) continue;
          expect(sameCanonical(was, p), `${name} ${id}`).toBe(canonicalText(was) === canonicalText(p));
          compared++;
        }
        before = now;
      }
    }
    expect(compared).toBeGreaterThan(1000);
  });
});
