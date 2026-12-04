/**
 * The proof that an incremental compile is the compile: random edits (and undo and redo) of the slice houses and of the imported bench houses, and after every step the
 * building made incrementally from the one before is compared, byte for byte, with the building made whole from the document.
 */
import { describe, expect, it } from "vitest";
import type { History } from "@hearth/model";
import { canonicalText, changedKeys, productsOf, compileFull, compileIncremental, type Compiled } from "./index";
import { loadHouse, SLICE_HOUSES } from "./houses";
import { realHouses } from "../scripts/real-houses";
import { walk } from "../scripts/edits-random";

function checkWalk(label: string, start: History, seeds: readonly number[], steps: number): { steps: number; rebuilt: number; total: number } {
  let n = 0;
  let rebuilt = 0;
  let total = 0;
  for (const seed of seeds) {
    let prev: Compiled = compileFull(start.head);
    let before = start.head;
    for (const step of walk(start, seed, steps)) {
      const next = compileIncremental(prev, step.history.head, step.patch);
      const whole = compileFull(step.history.head);
      const a = canonicalText(next.building);
      const b = canonicalText(whole.building);
      if (a !== b) {
        // say where: the first product that differs
        const pa = new Map([...productsOf(next.building).values()].map((p) => [p.id, canonicalText(p)]));
        const full = new Map([...productsOf(whole.building).values()].map((p) => [p.id, canonicalText(p)]));
        const bad = [...full].filter(([key, value]) => pa.get(key) !== value).map(([key]) => key);
        const extra = [...pa.keys()].filter((key) => !full.has(key));
        throw new Error(`${label} seed ${seed} step ${n} (${step.how}): the incremental compile differs from the whole in ${bad.slice(0, 6).join(", ")}${extra.length ? ` and has extra ${extra.slice(0, 4).join(", ")}` : ""}; patch ${step.patch.map((c) => `${c.c}/${c.id}`).slice(0, 8).join(", ")}`);
      }
      expect(a).toBe(b);
      // the keys said to have changed are exactly the keys whose products differ between the two buildings
      expect([...next.changed].sort()).toEqual([...changedKeys(prev.building, next.building)].sort());
      rebuilt += next.rebuilt.length;
      total += whole.rebuilt.length;
      prev = next;
      before = step.history.head;
      n++;
    }
    void before;
  }
  return { steps: n, rebuilt, total };
}

describe("an incremental compile is the compile", () => {
  for (const name of SLICE_HOUSES) {
    it(`${name}: after every step of random edits, undos and redos`, () => {
      const r = checkWalk(name, loadHouse(name), [1, 2, 3, 4, 5, 6], 160);
      expect(r.steps).toBeGreaterThan(150);
      // and it did less work than the whole compile
      expect(r.rebuilt).toBeLessThan(r.total);
    }, 900_000);
  }

  const bench = realHouses().filter((h) => h.label.startsWith("bench:") || h.label === "sample:default" || h.label === "sample:not-a-square");
  for (const h of bench) {
    it(`${h.label}: after every step of random edits, undos and redos`, () => {
      const r = checkWalk(h.label, h.history, [11, 12, 13], 110);
      expect(r.steps).toBeGreaterThan(40);
      expect(r.rebuilt).toBeLessThan(r.total);
    }, 900_000);
  }
});
