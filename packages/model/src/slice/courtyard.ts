/**
 * The courtyard house: a single storey, 12 m by 10 m, with a walled courtyard in the middle that the house encloses. The courtyard's walls are not joined to
 * the outer walls, so the rooms round it are one face with a hole in it, and the courtyard is a space of its own, open to the sky.
 */
import { commit, createHistory, type History } from "../history";
import { emptyDoc } from "../document";
import type { Operation, TransactionInput } from "../schema/operations";
import { mm, P, spaceAt, tx } from "./house";

export const CW = 12000;
export const CD = 10000;
export const COURT = { x0: 4000, y0: 3000, x1: 8000, y1: 7000 };

const ring = (storey: string, prefix: string, type: string, c: ReturnType<typeof P>[]): Operation[] =>
  c.map((at, i) => ({
    op: "wall.add" as const,
    id: `${prefix}_${i}` as never,
    storey: storey as never,
    a: i === 0 ? { at, as: `${prefix}n0` as never } : { node: `${prefix}n${i}` as never },
    b: i === c.length - 1 ? { node: `${prefix}n0` as never } : { at: c[i + 1]!, as: `${prefix}n${i + 1}` as never },
    type: type as never,
  }));

export function courtyardTransactions(): TransactionInput[] {
  return [
    tx("c01", [
      { op: "datum.add", id: "d_g" as never, name: "Floor", elevation: mm(0) },
      { op: "datum.add", id: "d_top" as never, name: "Top plate", elevation: mm(2700) },
      { op: "storey.add", id: "s_ground" as never, name: "Ground", floor: "d_g" as never, top: "d_top" as never },
      { op: "wallType.add", id: "wt_ext" as never, name: "Exterior", thickness: mm(200) },
      { op: "wallType.add", id: "wt_int" as never, name: "Interior", thickness: mm(100) },
    ], "Datums and wall types"),
    // The house first, then the courtyard's walls standing free inside it.
    tx("c02", ring("s_ground", "ho", "wt_ext", [P(0, 0), P(CW, 0), P(CW, CD), P(0, CD)]), "The house"),
    tx("c03", ring("s_ground", "cy", "wt_int", [P(COURT.x0, COURT.y0), P(COURT.x1, COURT.y0), P(COURT.x1, COURT.y1), P(COURT.x0, COURT.y1)]), "The courtyard's walls"),
  ];
}

export function courtyardOpenings(): TransactionInput {
  const win = (id: string, wall: string, from: number, to: number, sill = 900): Operation => ({ op: "opening.add", id: id as never, wall: wall as never, kind: "window", style: "casement", from: mm(from), to: mm(to), sill: mm(sill), head: mm(2100) });
  const door = (id: string, wall: string, from: number, to: number, style: "single" | "double" = "single"): Operation => ({ op: "opening.add", id: id as never, wall: wall as never, kind: "door", style, from: mm(from), to: mm(to), sill: mm(0), head: mm(2100), swing: "left" });
  return tx("c05", [
    door("o_front", "ho_2", 4800, 5800),
    win("o_n1", "ho_0", 1500, 3300), win("o_n2", "ho_0", 7500, 9300), win("o_w", "ho_3", 3500, 5500), win("o_e", "ho_1", 3500, 5500), win("o_s", "ho_2", 8800, 10600),
    // The courtyard: a double door and windows onto it.
    door("o_court_door", "cy_2", 1200, 2800, "double"),
    win("o_cn", "cy_0", 700, 3300, 100), win("o_cw", "cy_3", 800, 3200, 100), win("o_ce", "cy_1", 800, 3200, 100),
  ], "Doors and windows");
}

export function courtyardHouse(): { history: History; ring: string; courtyard: string } {
  let h = createHistory(emptyDoc("Courtyard house"));
  const run = (input: TransactionInput) => {
    const r = commit(h, input);
    if (!r.ok) throw new Error(`courtyard ${input.id} rejected: ${JSON.stringify(r.reasons)}`);
    h = r.history;
  };
  for (const t of courtyardTransactions()) run(t);
  const ringSpace = spaceAt(h, "s_ground", 1500, 1500);
  const courtyard = spaceAt(h, "s_ground", 6000, 5000);
  run(tx("c04", [
    { op: "space.set", id: ringSpace as never, name: "Living and kitchen", use: "living", intent: "covered" },
    { op: "space.set", id: courtyard as never, name: "Courtyard", use: "other", intent: "open-to-sky" },
  ], "Name the rooms; the courtyard is open to the sky"));
  run(courtyardOpenings());
  run(tx("c06", [{ op: "roof.set", id: "roof_main" as never, storey: "s_ground" as never, form: "flat", pitch: 0 as never, overhang: mm(450) }], "A flat roof that leaves the courtyard open"));
  return { history: h, ring: ringSpace, courtyard };
}
