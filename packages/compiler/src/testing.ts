/**
 * What the readers of the building (the scene, later the quantities and the exports) test themselves against: the three slice houses, the imported real houses, and random edits of a
 * house. A test helper, kept apart from the compiler's index so that nothing that builds a house depends on it (`@hearth/compiler/testing`).
 */
export { loadHouse, loadDoc, SLICE_HOUSES, type SliceHouse } from "./houses";
export { realHouses, oldHouses, type RealHouse } from "../scripts/real-houses";
export { walk, randomTransaction, rng, type Step } from "../scripts/edits-random";
export { grid } from "../scripts/grid";

import { commit, type History } from "@hearth/model";
import { loadHouse as load } from "./houses";

/** The slice house with a beam across its living room, resting on two walls and a post, and a second beam across the first: the structure the model's own proofs start from. */
export function structureHouse(): History {
  const mm = (n: number) => Math.round(n * 10);
  const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
  const r = commit(load("slice"), {
    id: "frame",
    at: "2026-11-12T09:00:00.000Z",
    author: { person: "t" },
    ops: [
      { op: "post.add", id: "p_living", storey: "s_ground", at: P(3000, 3500), size: mm(140), material: "timber" },
      { op: "beam.add", id: "b_living", storey: "s_ground", a: P(0, 3500), b: P(6000, 3500), width: mm(89), depth: mm(300), material: "lvl", supports: [{ wall: "g_ext_3" }, { wall: "g_mid" }, { post: "p_living" }] },
      { op: "beam.add", id: "b_cross", storey: "s_ground", a: P(3000, 3500), b: P(3000, 0), width: mm(89), depth: mm(300), material: "lvl", supports: [{ beam: "b_living" }, { wall: "g_ext_0" }] },
    ],
  } as never);
  if (!r.ok) throw new Error(JSON.stringify(r.reasons));
  return r.history;
}

/**
 * The slice house furnished: a sofa, a dining table with its chairs, a range, a rug and a wall cabinet in the living room (the cabinet hangs over the cut), a bed in the bedroom; with the basin,
 * toilet and tub the slice already has. What the plan's symbols and the random walks over furniture start from.
 */
export function furnishedHouse(): History {
  const mm = (n: number) => Math.round(n * 10);
  const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
  const r = commit(load("slice"), {
    id: "furnish",
    at: "2026-11-13T09:00:00.000Z",
    author: { person: "t" },
    ops: [
      { op: "furnishing.add", id: "f_sofa", storey: "s_ground", kind: "sofa-3", at: P(1500, 5900), width: mm(2100), depth: mm(950), height: mm(850), elevation: 0 },
      { op: "furnishing.add", id: "f_table", storey: "s_ground", kind: "dining-table-4", at: P(3800, 5400), width: mm(1600), depth: mm(900), height: mm(750), elevation: 0 },
      { op: "furnishing.add", id: "f_rug", storey: "s_ground", kind: "rug", at: P(1500, 4800), width: mm(2400), depth: mm(1600), height: mm(10), elevation: 0 },
      { op: "furnishing.add", id: "f_range", storey: "s_ground", kind: "range", at: P(5400, 600), width: mm(760), depth: mm(650), height: mm(900), elevation: 0 },
      { op: "furnishing.add", id: "f_cabinet", storey: "s_ground", kind: "wall-cabinet", at: P(4300, 300), width: mm(1800), depth: mm(350), height: mm(700), elevation: mm(1500) },
      { op: "furnishing.add", id: "f_bed", storey: "s_upper", kind: "bed-queen", at: P(2200, 2000), width: mm(1600), depth: mm(2000), height: mm(500), elevation: 0 },
    ],
  } as never);
  if (!r.ok) throw new Error(JSON.stringify(r.reasons));
  return r.history;
}
