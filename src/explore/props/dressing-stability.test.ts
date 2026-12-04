import { describe, expect, it } from "vitest";
import { listDressing, type PropFacts, type PropWall, type PropOpening, type PropFurniture } from "@hearth/look/props";
import { isSameDressingPiece, SAME_SPOT_MM } from "@hearth/look/props/dressing-selection";
import { changeDressingExclusions, sameDressingPiece, SAME_SPOT_MM as ENGINE_SPOT_MM } from "@/core/model/dressing";

/**
 * What the person (or the AI) took out of a room's dressing stays out when the house changes around it, and nothing else goes with it. A picture is named by the room and the
 * place it hangs, and a plant by the corner it stands in, so a cabinet, a door, a new partition, a wall cut in two or a bigger room does not renumber anything.
 */
const level = { id: "g", elevationMm: 0, heightMm: 2750, ceilingMm: 2650 };
const LONG = 9000, DEEP = 5200;

interface Plan { length: number; deep: number; reverse: boolean; extra: PropWall[]; openings: PropOpening[]; furniture: PropFurniture[]; split: number | null; dressing?: { pieces: string[] } }

function wall(id: string, a: { x: number; y: number }, b: { x: number; y: number }, openings: PropOpening[] = [], thicknessMm = 200): PropWall {
  return { id, segmentId: `seg_${id}`, levelId: level.id, a, b, thicknessMm, heightMm: 2700, wallRole: "internal", openings };
}
const opening = (id: string, wallId: string, kind: "door" | "window", offsetMm: number, widthMm: number): PropOpening => ({
  id, levelId: level.id, kind, wallId, offsetMm, widthMm, heightMm: kind === "door" ? 2040 : 1200, sillHeightMm: kind === "door" ? 0 : 900, doorType: "single",
});

/** One living room, long on the north wall, with a window on the south wall and a door on the east. */
function facts(plan: Partial<Plan> = {}): PropFacts {
  const p: Plan = { length: LONG, deep: DEEP, reverse: false, extra: [], openings: [], furniture: [], split: null, ...plan };
  const L = p.length, D = p.deep;
  const win = opening("win_south", "south", "window", 3000, 1400), door = opening("door_east", "east", "door", 1800, 900);
  const on = (id: string) => p.openings.filter((o) => o.wallId === id);
  const flip = (a: { x: number; y: number }, b: { x: number; y: number }) => (p.reverse ? [b, a] as const : [a, b] as const);
  const north: PropWall[] = [];
  const [na, nb] = flip({ x: 0, y: 0 }, { x: L, y: 0 });
  if (p.split === null) north.push(wall("north", na, nb, on("north")));
  else {
    // The wall cut in two where a partition now meets it: the second piece is a new record with a new id, and its openings are measured from its own start.
    const cut = p.split;
    const first = [{ x: 0, y: 0 }, { x: cut, y: 0 }] as const, second = [{ x: cut, y: 0 }, { x: L, y: 0 }] as const;
    const mine = (o: PropOpening, from: number, to: number) => o.offsetMm >= from && o.offsetMm + o.widthMm <= to;
    const a1 = p.openings.filter((o) => o.wallId === "north" && mine(o, 0, cut));
    const a2 = p.openings.filter((o) => o.wallId === "north" && mine(o, cut, L)).map((o) => ({ ...o, wallId: "north_2", offsetMm: o.offsetMm - cut }));
    north.push(wall("north", ...(p.reverse ? [second[1], second[0]] as const : first), a1), wall("north_2", ...(p.reverse ? [first[1], first[0]] as const : second), a2));
  }
  const walls: PropWall[] = [
    ...north,
    wall("east", { x: L, y: 0 }, { x: L, y: D }, [door, ...on("east")]),
    wall("south", { x: L, y: D }, { x: 0, y: D }, [win, ...on("south")]),
    wall("west", { x: 0, y: D }, { x: 0, y: 0 }, on("west")),
    ...p.extra,
  ];
  const openings = walls.flatMap((w) => w.openings);
  return {
    rooms: [{ id: "living", levelId: level.id, roomType: "living", polygon: [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: D }, { x: 0, y: D }], holes: [], ...(p.dressing ? { dressing: p.dressing } : {}) }],
    walls, openings, furniture: p.furniture, fixtures: [], devices: [], hvac: [],
  };
}

const bookshelf = (id: string, x: number): PropFurniture => ({ id, levelId: level.id, objectType: "bookshelf", position: { x, y: 300 }, rotation: 0, widthMm: 900, depthMm: 350, heightMm: 1900, elevationMm: 0 });
const spotOf = (key: string): { x: number; y: number } => { const v = JSON.parse(key) as unknown[]; return { x: v[v.length - 2] as number, y: v[v.length - 1] as number }; };
const list = (f: PropFacts) => listDressing(f, level);
const pictures = (f: PropFacts) => list(f).filter((p) => p.kind === "picture");
const onNorth = (key: string) => Math.abs(spotOf(key).y) < 50;
const withOut = (plan: Partial<Plan>, pieces: string[]): PropFacts => facts({ ...plan, dressing: { pieces } });

/** The removed piece stays gone and nothing else goes with it: where a piece of the same kind still stands in the same place it is the one hidden, else none is. */
function expectOnlyThatPieceGone(plan: Partial<Plan>, key: string): void {
  const none = list(facts(plan));
  const out = list(withOut(plan, [key]));
  expect(out.map((p) => p.id)).toEqual(none.map((p) => p.id));
  const hidden = out.filter((p) => p.hidden);
  const twin = none.find((p) => isSameDressingPiece(key, p.key));
  expect(hidden.map((p) => p.id)).toEqual(twin ? [twin.id] : []);
}

/** What hangs where the change does not reach is still hanging, with the same name. */
function expectFarPicturesStay(base: PropFacts, plan: Partial<Plan>, affected: (spot: { x: number; y: number }) => boolean): void {
  const now = new Set(pictures(facts(plan)).map((p) => p.key));
  for (const p of pictures(base)) {
    if (affected(spotOf(p.key))) continue;
    expect(now.has(p.key), `${p.key} with ${JSON.stringify(Object.keys(plan))}`).toBe(true);
  }
}
/** Anything within `reach` of a place on the plan, on this wall or the next: a piece in a corner can stand in the way of both. */
const near = (x: number, reach = 1600, y = 0) => (spot: { x: number; y: number }) => Math.hypot(spot.x - x, spot.y - y) <= reach;

const base = facts();
const sweep = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

describe("the baseline has something to take away", () => {
  it("hangs several pictures along the long wall, and dresses the floor", () => {
    expect(pictures(base).filter((p) => onNorth(p.key)).length).toBeGreaterThanOrEqual(2);
    expect(list(base).filter((p) => p.label === "Floor plant").length).toBeGreaterThanOrEqual(2);
  });

  it("names a picture by the room and the place it hangs, whichever way the wall is drawn", () => {
    expect(pictures(facts({ reverse: true })).map((p) => p.key).sort()).toEqual(pictures(base).map((p) => p.key).sort());
    for (const p of pictures(base)) expect(JSON.parse(p.key)).toEqual(["picture", "picture", expect.any(Number), expect.any(Number)]);
  });
});

describe("a removed picture stays gone, and nothing else goes with it", () => {
  const targets = pictures(base).map((p) => p.key);

  it("when a tall cabinet is put against the wall, anywhere along it", () => {
    for (const key of targets) {
      for (const x of sweep(300, LONG - 300, 300)) {
        const plan = { furniture: [bookshelf("cabinet", x)] };
        expectOnlyThatPieceGone(plan, key);
        expectFarPicturesStay(base, plan, near(x, 1600, 300));
      }
    }
  });

  it("when a door or a window is cut into the wall, anywhere along it", () => {
    for (const key of targets) {
      for (const x of sweep(300, LONG - 1500, 300)) {
        for (const o of [opening("new_door", "north", "door", x, 900), opening("new_window", "north", "window", x, 1200)]) {
          const plan = { openings: [o] };
          expectOnlyThatPieceGone(plan, key);
          expectFarPicturesStay(base, plan, near(x + o.widthMm / 2));
        }
      }
    }
  });

  it("when a short wall meets it, anywhere along it, whether or not the model cuts the wall in two there", () => {
    for (const key of targets) {
      for (const x of sweep(600, LONG - 600, 300)) {
        const partition = wall("partition", { x, y: 0 }, { x, y: 1500 }, [], 100);
        for (const split of [null, x]) {
          const plan = { extra: [partition], split };
          expectOnlyThatPieceGone(plan, key);
          expectFarPicturesStay(base, plan, near(x));
        }
      }
    }
  });

  it("when the wall is cut in two where nothing else changes, every picture clear of the seam keeps its name", () => {
    for (const x of sweep(600, LONG - 600, 300)) expectFarPicturesStay(base, { split: x }, near(x, 1300));
  });

  it("when the room is made longer", () => {
    for (const key of targets) {
      for (const length of [LONG + 300, LONG + 1500, LONG + 3300, LONG + 6000]) {
        const plan = { length };
        expectOnlyThatPieceGone(plan, key);
        // Where the walls run on from the old corner, nothing within a bay of it has moved.
        expectFarPicturesStay(base, plan, (spot) => spot.x > LONG - 3500 && spot.x > 0);
      }
    }
  });
});

describe("a removed plant stays gone, and nothing else goes with it", () => {
  const plants = list(base).filter((p) => p.label === "Floor plant").map((p) => p.key);

  it("names a plant by where it stands", () => {
    for (const key of plants) expect(JSON.parse(key)).toEqual(["plant", "floor-plant", expect.any(Number), expect.any(Number)]);
  });

  it("when the room is resized so the plants are not first in the same order", () => {
    for (const key of plants) {
      for (const plan of [{ length: LONG + 1200 }, { length: LONG - 2500 }, { deep: DEEP + 1500 }, { length: LONG + 4000, deep: DEEP - 1200 }]) expectOnlyThatPieceGone(plan, key);
    }
  });

  it("when furniture takes the place of the plant that was first", () => {
    for (const key of plants) {
      for (const at of plants.map(spotOf)) {
        const plan = { furniture: [{ ...bookshelf("in_the_way", at.x), position: at, widthMm: 1200, depthMm: 1200 }] };
        expectOnlyThatPieceGone(plan, key);
      }
    }
  });

  it("when another plant is the one taken away, this one is still there", () => {
    const [first, second] = plants;
    const out = list(withOut({}, [first!]));
    expect(out.filter((p) => p.hidden).map((p) => p.key)).toEqual([first]);
    expect(out.find((p) => p.key === second)?.hidden).toBe(false);
  });
});

describe("the same piece, named in the house and by the rules", () => {
  it("is decided the same way by the house's copy of the rule and the rules' own", () => {
    expect(ENGINE_SPOT_MM).toBe(SAME_SPOT_MM);
    const key = JSON.stringify(["picture", "picture", 4000, 0]);
    const cases = [
      key, JSON.stringify(["picture", "picture", 4100, 0]), JSON.stringify(["picture", "picture", 4000 + SAME_SPOT_MM, 0]), JSON.stringify(["picture", "picture", 4000 + SAME_SPOT_MM + 10, 0]),
      JSON.stringify(["plant", "floor-plant", 4000, 0]), JSON.stringify(["picture", "picture", 4000, 100]), JSON.stringify(["plant", "planter", 0]), "not a key", JSON.stringify(["rug", "rug"]),
    ];
    for (const stored of cases) for (const other of cases) expect(sameDressingPiece(stored, other), `${stored} ~ ${other}`).toBe(isSameDressingPiece(stored, other));
    expect(sameDressingPiece(key, cases[1]!)).toBe(true);
    expect(sameDressingPiece(key, cases[3]!)).toBe(false);
  });

  it("puts a piece back whichever stored place it was left out from", () => {
    const left = changeDressingExclusions(undefined, { piece: JSON.stringify(["picture", "picture", 4000, 0]) }, true);
    expect(changeDressingExclusions(left, { piece: JSON.stringify(["picture", "picture", 4040, 10]) }, false)).toEqual({});
    expect(changeDressingExclusions(left, { piece: JSON.stringify(["picture", "picture", 6000, 0]) }, true).pieces).toHaveLength(2);
  });
});
