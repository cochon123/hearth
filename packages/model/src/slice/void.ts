/**
 * The double-height house: the slice house with its living room made two storeys tall. The bedroom above it becomes a gallery
 * with a void in it: a ring of guards stands free in the middle of the gallery floor (a hole in that floor), and the living room, which
 * stands up through the hole, is one space on both storeys.
 */
import { commit, type History } from "../history";
import type { Operation, TransactionInput } from "../schema/operations";
import { buildSlice, mm, P, tx } from "./house";

export const VOID = { x0: 1500, y0: 1500, x1: 4500, y1: 4500 };

export function voidHouse(): { history: History; living: string; gallery: string; upperStair: string } {
  const { history: base, spaces } = buildSlice();
  const guards: Operation[] = [P(VOID.x0, VOID.y0), P(VOID.x1, VOID.y0), P(VOID.x1, VOID.y1), P(VOID.x0, VOID.y1)].map((at, i, c) => ({
    op: "wall.add" as const,
    id: `vg_${i}` as never,
    storey: "s_upper" as never,
    a: i === 0 ? { at, as: "vgn0" as never } : { node: `vgn${i}` as never },
    b: i === 3 ? { node: "vgn0" as never } : { at: c[i + 1]!, as: `vgn${i + 1}` as never },
    type: "wt_int" as never,
    role: { kind: "guard" as const, height: mm(1000) },
  }));
  let h = base;
  const run = (input: TransactionInput) => {
    const r = commit(h, input);
    if (!r.ok) throw new Error(`void ${input.id} rejected: ${JSON.stringify(r.reasons)}`);
    h = r.history;
  };
  // The guards and the void in one transaction: the face inside the guards is the void's, and no other space is made for it.
  run(tx("v01", [
    ...guards,
    { op: "space.set", id: spaces.bedroom as never, name: "Gallery", use: "hall", intent: "covered" },
    { op: "space.set", id: spaces.living as never, name: "Living room, two storeys", use: "living", intent: "void", span: "s_upper" as never, spanAt: P(3000, 3000) },
    // The roof over the gallery covers the void too: it is open up to it.
    { op: "roof.set", id: "roof_main" as never, storey: "s_upper" as never, form: "gable", pitch: 500 as never, overhang: mm(450), spaces: [...h.head.roofs["roof_main"]!.spaces, spaces.living] as never },
  ], "A ring of guards in the gallery floor, and the living room stands up through it"));
  return { history: h, living: spaces.living, gallery: spaces.bedroom, upperStair: spaces.upperStair };
}
