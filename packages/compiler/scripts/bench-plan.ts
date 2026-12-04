/**
 * What drawing a plan costs, writing included (dimensions, tags, room names, symbols): each storey of the slice houses and of the imported houses, at 1:50, median of 9.
 *
 *   tsx packages/compiler/scripts/bench-plan.ts
 */
import { compile, planDrawing } from "../src/index";
import { loadDoc, SLICE_HOUSES } from "../src/houses";
import { furnishedHouse } from "../src/testing";
import { realHouses } from "./real-houses";

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const houses = [...SLICE_HOUSES.map((n) => ({ label: n as string, doc: loadDoc(n) })), { label: "furnished", doc: furnishedHouse().head }, ...realHouses().map((h) => ({ label: h.label, doc: h.doc }))];
console.log("house                                     storey              prims  placed  unplaced  with writing  without");
for (const { label, doc } of houses) {
  const b = compile(doc);
  for (const s of b.storeys) {
    const full: number[] = [], bare: number[] = [];
    let d = planDrawing(b, s.id);
    for (let i = 0; i < 9; i++) {
      let t = performance.now();
      d = planDrawing(b, s.id);
      full.push(performance.now() - t);
      t = performance.now();
      planDrawing(b, s.id, { annotations: false, symbols: false });
      bare.push(performance.now() - t);
    }
    console.log(`${label.padEnd(41)} ${s.id.slice(0, 18).padEnd(18)} ${String(d.prims.length).padStart(6)} ${String(d.placed).padStart(7)} ${String(d.unplaced.length).padStart(9)} ${median(full).toFixed(1).padStart(10)} ms ${median(bare).toFixed(1).padStart(7)} ms`);
  }
}
