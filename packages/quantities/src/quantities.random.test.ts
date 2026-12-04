import { describe, expect, it, vi } from "vitest";

// random edits, undos and redos, measured twice at every step, over eight houses: the full tier (docs/test-tiers.md). The cheap part of the incremental takeoff stays in quantities.test.ts.
vi.setConfig({ testTimeout: 300_000 });
import { compile, compileFull, compileIncremental } from "@hearth/compiler";
import { loadHouse, realHouses, SLICE_HOUSES, structureHouse, walk } from "@hearth/compiler/testing";
import { measure, takeoffText, updateTakeoff } from "./index";

describe("an incremental takeoff is the takeoff, over random edits", () => {
  const starts = [
    ...SLICE_HOUSES.map((n) => ({ label: n as string, history: loadHouse(n), seeds: [1, 2, 3], steps: 100 })),
    { label: "structure", history: structureHouse(), seeds: [21, 22, 23], steps: 100 },
    ...realHouses().filter((h) => ["bench:b01-cottage", "bench:b02-family", "bench:b11-farmhouse", "bench:b03-ranch"].includes(h.label)).map((h) => ({ label: h.label, history: h.history, seeds: [11, 12], steps: 70 })),
  ];
  for (const s of starts) {
    it(`${s.label}: after every step of random edits, undos and redos, the takeoff updated from the changed keys is the takeoff made from nothing, to the last digit, and what did not change is not measured again`, () => {
      let steps = 0, reused = 0, total = 0;
      for (const seed of s.seeds) {
        let prev = compileFull(s.history.head);
        let take = measure(prev.building);
        for (const step of walk(s.history, seed, s.steps)) {
          const next = compileIncremental(prev, step.history.head, step.patch);
          const updated = updateTakeoff(take, next.building, next.changed);
          const whole = measure(compile(step.history.head));
          if (takeoffText(updated) !== takeoffText(whole)) {
            const bad = whole.lines.filter((l) => JSON.stringify(l) !== JSON.stringify(updated.lines.find((u) => u.group === l.group))).map((l) => l.group);
            throw new Error(`${s.label} seed ${seed} step ${steps} (${step.how}): the incremental takeoff differs from the whole in ${bad.slice(0, 5).join(", ")}; changed ${[...next.changed].slice(0, 6).join(", ")}`);
          }
          expect(updated.lines.length).toBe(whole.lines.length);
          for (const [id, entry] of updated.measured) {
            total++;
            if (take.measured.get(id) === entry) reused++;
          }
          prev = next;
          take = updated;
          steps++;
        }
      }
      expect(steps).toBeGreaterThan(40);
      // an edit measures some of the products again, not all of them
      expect(reused).toBeGreaterThan(0);
      expect(reused).toBeLessThan(total);
    });
  }
});
