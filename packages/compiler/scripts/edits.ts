/** Real edits on the slice houses, as transactions: what the incremental test and the gap report both run. */
import type { History, TransactionInput } from "@hearth/model";
import type { SliceHouse } from "../src/houses";

const AT = "2026-11-12T10:00:00.000Z";
const mm = (n: number) => Math.round(n * 10) as never;
const at = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const t = (id: string, ...ops: unknown[]): TransactionInput => ({ id, at: AT, author: { person: "test" }, ops: ops as TransactionInput["ops"] });

export interface Edit {
  name: string;
  house: SliceHouse;
  tx: (h: History) => TransactionInput;
  /** Keys this edit is known to change (so the measurement shows the rule that announces them firing, not just assumed). */
  mustChange?: string[];
}

/** The wall of a storey that runs along y = 0 and ends at x = 9 000 mm: the north wall of the stair's room. */
const northWall = (h: History, storey: string): string => Object.values(h.head.walls).find((w) => w.storey === storey && h.head.nodes[w.a]!.at.y === 0 && h.head.nodes[w.b]!.at.y === 0 && Math.max(h.head.nodes[w.a]!.at.x, h.head.nodes[w.b]!.at.x) === 90000)!.id;

const spaceNamed = (h: History, name: string): string => Object.values(h.head.spaces).find((s) => s.name === name)!.id;

export const EDITS: Edit[] = [
  { name: "a corner is moved a hand's breadth", house: "slice", tx: () => t("e1", { op: "node.move", id: "g_se", to: at(9300, 7200) }) },
  { name: "a wall is given another type", house: "slice", tx: () => t("e2", { op: "wall.setType", id: "g_hall", type: "wt_ext" }) },
  { name: "a wall type is made thicker", house: "slice", tx: () => t("e3", { op: "wallType.set", id: "wt_int", thickness: mm(150) }) },
  { name: "a window is added", house: "slice", tx: () => t("e4", { op: "opening.add", id: "o_new", wall: "g_ext_3", kind: "window", style: "casement", from: mm(4000), to: mm(5000), sill: mm(900), head: mm(2100) }) },
  { name: "a door is moved along its wall", house: "slice", tx: () => t("e5", { op: "opening.move", id: "o_front", from: mm(1500), to: mm(2400) }) },
  {
    // The stair turns its feet to the doors round it. With the doors of both storeys moved from its south end to its north end, the flights start from the north.
    name: "the doors round the stair are moved to its far end",
    house: "slice",
    mustChange: ["stairwell/stair_main"],
    tx: (h) =>
      t(
        "e13",
        { op: "opening.remove", id: "o_g_entry_stair" },
        { op: "opening.remove", id: "o_u_bath_door" },
        { op: "opening.add", id: "o_north_g", wall: northWall(h, "s_ground"), kind: "door", style: "single", from: mm(500), to: mm(1400), sill: mm(0), head: mm(2100), swing: "left" },
        { op: "opening.add", id: "o_north_u", wall: northWall(h, "s_upper"), kind: "door", style: "single", from: mm(500), to: mm(1400), sill: mm(0), head: mm(2100), swing: "left" },
      ),
  },
  { name: "a door beside the stair is taken out", house: "slice", tx: () => t("e6", { op: "opening.remove", id: "o_g_entry_stair" }) },
  { name: "a wall is given its own height", house: "slice", tx: () => t("e7", { op: "wall.setHeight", id: "g_ext_3", height: mm(2400) }) },
  { name: "a floor is raised 100 mm", house: "slice", tx: () => t("e8", { op: "datum.set", id: "d_upper", elevation: mm(2800) }) },
  { name: "the roof is made steeper", house: "slice", tx: () => t("e9", { op: "roof.set", id: "roof_main", storey: "s_upper", form: "gable", pitch: 700, overhang: mm(450) }) },
  { name: "a room is renamed", house: "slice", tx: (h) => t("e10", { op: "space.set", id: spaceNamed(h, "Living room"), name: "Lounge" }) },
  { name: "the courtyard is covered", house: "courtyard", tx: (h) => t("e11", { op: "space.set", id: spaceNamed(h, "Courtyard"), intent: "covered" }) },
  { name: "a wall of the double-height house is lowered to a half wall", house: "void", tx: () => t("e12", { op: "wall.setRole", id: "vg_0", role: { kind: "guard", height: mm(1100) } }) },
];

