/**
 * The slice house, as the transactions that build it. Two storeys, 9.0 m by 7.0 m on the centrelines: living room and entry
 * and a stair on the ground floor, a bedroom, a bathroom and the stair above, a gable roof, and one drain from the upstairs toilet
 * to a stack. Every coordinate is an integer count of tenths of a millimetre.
 *
 * Ids are supplied here, not drawn from a clock or a counter, so building the house twice gives the same document.
 */
import { createHistory, commit, type History } from "../history";
import { emptyDoc } from "../document";
import { facesOf, inFace } from "../faces";
import type { Operation, TransactionInput } from "../schema/operations";
import type { Len, Permille, Point } from "../schema/shapes";

export const AT = "2026-11-12T09:00:00.000Z";
/** Millimetres to the stored grid. The brand is added here, in the one place a number becomes a length. */
export const mm = (n: number): Len => Math.round(n * 10) as Len;
export const P = (x: number, y: number): Point => ({ x: mm(x), y: mm(y) });

export const W = 9000;
export const D = 7000;
export const SPLIT_X = 6000;
export const SPLIT_Y = 4200;


export function tx(id: string, ops: TransactionInput["ops"], note?: string, who = "owner"): TransactionInput {
  return { id, at: AT, author: who.startsWith("ai") ? { ai: who } : { person: who }, ops, ...(note ? { note } : {}) };
}

const ring = (storey: string, prefix: string): Operation[] => {
  const c = [P(0, 0), P(W, 0), P(W, D), P(0, D)];
  const names = ["nw", "ne", "se", "sw"];
  return c.map((at, i) => ({
    op: "wall.add" as const,
    id: `${prefix}_ext_${i}` as never,
    storey: storey as never,
    a: i === 0 ? { at, as: `${prefix}_${names[0]}` as never } : { node: `${prefix}_${names[i]}` as never },
    b: i === 3 ? { node: `${prefix}_${names[0]}` as never } : { at: c[(i + 1) % 4]!, as: `${prefix}_${names[(i + 1) % 4]}` as never },
    type: "wt_ext" as never,
  }));
};

export function sliceTransactions(): TransactionInput[] {
  const t: TransactionInput[] = [];
  t.push(
    tx("t01", [
      { op: "datum.add", id: "d_slab" as never, name: "Slab", elevation: mm(-1800) },
      { op: "datum.add", id: "d_ground" as never, name: "Ground floor", elevation: mm(0) },
      { op: "datum.add", id: "d_upper" as never, name: "Upper floor", elevation: mm(2700) },
      { op: "datum.add", id: "d_plate" as never, name: "Top plate", elevation: mm(5400) },
      { op: "datum.add", id: "d_vent" as never, name: "Above the roof", elevation: mm(8200) },
      { op: "storey.add", id: "s_ground" as never, name: "Ground", floor: "d_ground" as never, top: "d_upper" as never },
      { op: "storey.add", id: "s_upper" as never, name: "Upper", floor: "d_upper" as never, top: "d_plate" as never },
      { op: "wallType.add", id: "wt_ext" as never, name: "Exterior 2x6", thickness: mm(200) },
      { op: "wallType.add", id: "wt_int" as never, name: "Interior 2x4", thickness: mm(100) },
    ], "Datums, storeys and wall types"),
  );
  for (const [s, prefix, k] of [["s_ground", "g", "t02"], ["s_upper", "u", "t03"]] as const) {
    t.push(
      tx(k, [
        ...ring(s, prefix),
        // The dividing wall is drawn whole; the stair-hall wall that ends on it splits it.
        { op: "wall.add", id: `${prefix}_mid` as never, storey: s as never, a: { at: P(SPLIT_X, 0), as: `${prefix}_mid0` as never }, b: { at: P(SPLIT_X, D), as: `${prefix}_mid1` as never }, type: "wt_int" as never },
        { op: "wall.add", id: `${prefix}_hall` as never, storey: s as never, a: { at: P(SPLIT_X, SPLIT_Y), as: `${prefix}_hall0` as never }, b: { at: P(W, SPLIT_Y), as: `${prefix}_hall1` as never }, type: "wt_int" as never },
      ], `${s}: outer walls, the stairwell wall and the hall wall`),
    );
  }
  return t;
}

/** The space whose face holds a point (given in millimetres). */
export function spaceAt(h: History, storey: string, x: number, y: number): string {
  const p = P(x, y);
  const face = facesOf(h.head, storey as never).faces.find((f) => inFace(f, p));
  const space = face && Object.values(h.head.spaces).find((s) => s.storey === storey && inFace(face, s.anchor));
  if (!space) throw new Error(`no space at ${x},${y} on ${storey}`);
  return space.id;
}

/** Name the spaces the walls made, by where they are. */
export function nameSpaces(h: History): TransactionInput {
  const ops: Operation[] = [];
  const set = (storey: string, x: number, y: number, name: string, use: string) => {
    ops.push({ op: "space.set", id: spaceAt(h, storey, x, y) as never, name, use: use as never, intent: "covered" });
  };
  set("s_ground", 3000, 3500, "Living room", "living");
  set("s_ground", 7500, 2100, "Stair", "stair");
  set("s_ground", 7500, 5600, "Entry", "hall");
  set("s_upper", 3000, 3500, "Bedroom", "bedroom");
  set("s_upper", 7500, 2100, "Stair", "stair");
  set("s_upper", 7500, 5600, "Bathroom", "bathroom");
  return tx("t04", ops, "Give the rooms their names");
}

export function openingsAndFittings(): TransactionInput {
  return tx("t05", [
    // Ground floor: front door on the entry's south wall, doors from the entry to the stair hall and to the living room, windows.
    { op: "opening.add", id: "o_front" as never, wall: "g_ext_2" as never, kind: "door", style: "single", from: mm(1000), to: mm(1900), sill: mm(0), head: mm(2100), swing: "right" },
    { op: "opening.add", id: "o_g_living_win1" as never, wall: "g_ext_0" as never, kind: "window", style: "casement", from: mm(1200), to: mm(2600), sill: mm(900), head: mm(2100) },
    { op: "opening.add", id: "o_g_living_win2" as never, wall: "g_ext_3" as never, kind: "window", style: "casement", from: mm(2000), to: mm(3400), sill: mm(900), head: mm(2100) },
    { op: "opening.add", id: "o_g_stair_win" as never, wall: "g_ext_1" as never, kind: "window", style: "casement", from: mm(1200), to: mm(2200), sill: mm(900), head: mm(2100) },
    // Upper floor
    { op: "opening.add", id: "o_u_bed_win1" as never, wall: "u_ext_0" as never, kind: "window", style: "casement", from: mm(1200), to: mm(2600), sill: mm(900), head: mm(2100) },
    { op: "opening.add", id: "o_u_bed_win2" as never, wall: "u_ext_3" as never, kind: "window", style: "casement", from: mm(2000), to: mm(3400), sill: mm(900), head: mm(2100) },
    { op: "opening.add", id: "o_u_bath_win" as never, wall: "u_ext_2" as never, kind: "window", style: "casement", from: mm(1000), to: mm(1700), sill: mm(1500), head: mm(2100) },
    { op: "opening.add", id: "o_u_stair_win" as never, wall: "u_ext_1" as never, kind: "window", style: "casement", from: mm(1200), to: mm(2200), sill: mm(900), head: mm(2100) },
  ], "Windows and the front door");
}

/** Doors on the interior walls: found by their ids after the split, so this reads the document. */
export function interiorDoors(h: History): TransactionInput {
  const wallAt = (storey: string, pred: (ax: number, ay: number, bx: number, by: number) => boolean): string => {
    const w = Object.values(h.head.walls).find((x) => {
      if (x.storey !== storey) return false;
      const a = h.head.nodes[x.a]!.at;
      const b = h.head.nodes[x.b]!.at;
      return pred(a.x, a.y, b.x, b.y);
    });
    if (!w) throw new Error(`wall not found on ${storey}`);
    return w.id;
  };
  // The part of the stairwell wall that borders the living room and the entry; the hall wall between the entry and the stair.
  const midLower = wallAt("s_ground", (ax, ay, bx, by) => ax === mm(SPLIT_X) && bx === mm(SPLIT_X) && Math.min(ay, by) === mm(SPLIT_Y));
  const hallG = wallAt("s_ground", (ax, ay, bx, by) => ay === mm(SPLIT_Y) && by === mm(SPLIT_Y) && Math.max(ax, bx) === mm(W));
  const hallU = wallAt("s_upper", (ax, ay, bx, by) => ay === mm(SPLIT_Y) && by === mm(SPLIT_Y) && Math.max(ax, bx) === mm(W));
  const midUpperBottom = wallAt("s_upper", (ax, ay, bx, by) => ax === mm(SPLIT_X) && bx === mm(SPLIT_X) && Math.min(ay, by) === mm(SPLIT_Y));
  return tx("t06", [
    { op: "opening.add", id: "o_g_entry_living" as never, wall: midLower as never, kind: "door", style: "single", from: mm(700), to: mm(1610), sill: mm(0), head: mm(2100) },
    { op: "opening.add", id: "o_g_entry_stair" as never, wall: hallG as never, kind: "door", style: "single", from: mm(1000), to: mm(1910), sill: mm(0), head: mm(2100) },
    { op: "opening.add", id: "o_u_bath_door" as never, wall: hallU as never, kind: "door", style: "single", from: mm(1000), to: mm(1820), sill: mm(0), head: mm(2100) },
    { op: "opening.add", id: "o_u_bed_bath" as never, wall: midUpperBottom as never, kind: "door", style: "single", from: mm(700), to: mm(1520), sill: mm(0), head: mm(2100) },
  ], "Interior doors");
}

export interface SliceSpaces {
  groundStair: string;
  upperStair: string;
  bathroom: string;
  bedroom: string;
  living: string;
}

/** Build the slice house on a fresh history. */
export function buildSlice(): { history: History; spaces: SliceSpaces } {
  let h = createHistory(emptyDoc("Slice house"));
  const run = (input: TransactionInput): void => {
    const r = commit(h, input);
    if (!r.ok) throw new Error(`slice transaction ${input.id} rejected: ${JSON.stringify(r.reasons)}`);
    h = r.history;
  };
  for (const input of sliceTransactions()) run(input);
  run(nameSpaces(h));
  run(openingsAndFittings());
  run(interiorDoors(h));
  const byName = (storey: string, name: string): string => {
    const s = Object.values(h.head.spaces).find((x) => x.storey === storey && x.name === name);
    if (!s) throw new Error(`no space ${name} on ${storey}`);
    return s.id;
  };
  const spaces: SliceSpaces = {
    groundStair: byName("s_ground", "Stair"),
    upperStair: byName("s_upper", "Stair"),
    bathroom: byName("s_upper", "Bathroom"),
    bedroom: byName("s_upper", "Bedroom"),
    living: byName("s_ground", "Living room"),
  };
  run(
    tx("t07", [
      { op: "stair.add", id: "stair_main" as never, lower: "d_ground" as never, upper: "d_upper" as never, lowerSpace: spaces.groundStair as never, upperSpace: spaces.upperStair as never },
      { op: "roof.set", id: "roof_main" as never, storey: "s_upper" as never, form: "gable", pitch: 500 as Permille, overhang: mm(450) },
      { op: "stack.add", id: "stack_main" as never, at: P(8700, 6700), from: "d_slab" as never, to: "d_vent" as never, diameter: mm(100) },
      { op: "fixture.add", id: "fx_toilet" as never, storey: "s_upper" as never, kind: "toilet", at: P(8300, 6100), rotation: 0 },
      { op: "fixture.add", id: "fx_basin" as never, storey: "s_upper" as never, kind: "lavatory", at: P(7000, 6500), rotation: 0 },
      { op: "fixture.add", id: "fx_tub" as never, storey: "s_upper" as never, kind: "bathtub", at: P(6600, 5100), rotation: 0 },
    ], "Stair, roof, stack and bathroom fixtures"),
  );
  return { history: h, spaces };
}

/** The drain from the toilet to the stack, falling `drop` tenths of a millimetre along its length. */
export function drainTx(id: string, drop: number, who = "owner"): TransactionInput {
  return tx(id, [
    { op: "run.add", id: "run_toilet" as never, from: { fixture: "fx_toilet" as never, port: "drain" }, to: { stack: "stack_main" as never, storey: "s_upper" as never }, path: [], drop: drop as Len, diameter: mm(75) },
  ], "Drain from the toilet to the stack", who);
}
