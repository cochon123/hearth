import type { PropFurniture as FurnishingElement, PropRoom as RoomElement } from "../contracts";
import * as THREE from "three";
import type { Point2 } from "../contracts";
import { pointInPolygon, signedPolygonArea } from "../geometry";
import { pointAlongSegment } from "../geometry";
import { specFor, type FurnishingType } from "../catalog";
import { specFor as fixtureSpec } from "../fixture-spec";
import type { FinishResolver } from "../contracts";
import type { ExploreBuildContext, ExploreLight, ExplorePiece } from "../contracts";
import { compose, fitFurnishingMatrix, furnishingMatrix, placedMatrix, unitHash, type LocalLight, type Solid } from "../place";
import { lampSolids } from "../lights";
import { part } from "../place";
import { LOOK } from "../roles";
import { cylinder, leafBlade, planterPot } from "../shapes";
import { bookStack, counterThings, cushion, fruitBowl, mat, throwBlanket, wallLantern } from "./items";
import { DRESSED, RUG_COLOURS, floorPlants, rugSize } from "../../dressing/rules";
import { footprintOf, planPoint, RoomSpace, type Footprint } from "../../dressing/layout";
import { dressingVisitor, type DressingVisitor } from "./visit";
import { dressingSpot } from "../dressing-selection";

/**
 * Life in the house: what a room that is lived in has on its floor, its
 * tables and its sills. It is worked out from each room's type and size and
 * from where the walls, doors, windows and furniture are, so the same house is
 * dressed the same way every visit. Personal choices about what to leave out
 * live in the house, and nothing here stands where someone would walk: doorways, the way between doors and
 * existing furniture keep clear. Rooms with no furniture are dressed lightly —
 * a rug, a plant, a lamp — and never given a sofa or a bed they do not have.
 */

type FurnishingSolids = (el: FurnishingElement, ctx: ExploreBuildContext) => Solid[];
interface Out { pieces: ExplorePiece[]; lights: ExploreLight[] }
type DressingType = Parameters<DressingVisitor>[1];

const SOFAS: ReadonlySet<FurnishingType> = new Set(["sofa-2", "sofa-3", "sofa-sectional"]);
const BEDS: ReadonlySet<FurnishingType> = new Set(["bed-twin", "bed-queen", "bed-king"]);
const LAMP_TABLES: ReadonlySet<FurnishingType> = new Set(["nightstand", "side-table", "console-table", "entry-console", "sideboard", "dresser"]);
/** A resolver for made-up hosts: no chosen finishes, except the colours the dressing itself picked. */
function dressFinishes(colours: ReadonlyMap<string, readonly [string, string]>): FinishResolver {
  return {
    surface: (hostId, surface) => {
      const pair = colours.get(hostId);
      if (!pair || (surface !== "body" && surface !== "accent")) return [];
      return [{ materialId: "carpet", color: surface === "body" ? pair[0] : pair[1], source: "chosen" }];
    },
  };
}
const MM = 0.001;

/** A furnishing that is not in the house: the same kits, a made-up host. */
function virtualObject(type: FurnishingType, id: string, levelId: string, at: Point2, rotation: number, elevationMm = 0, size?: { w: number; d: number; h: number }): FurnishingElement {
  const spec = specFor(type);
  return {
    id, levelId, objectType: type, position: at, rotation,
    widthMm: size?.w ?? spec.widthMm, depthMm: size?.d ?? spec.depthMm, heightMm: size?.h ?? spec.heightMm, elevationMm,
  };
}

/** Plan point for a spot on a furnishing's own axes (across its width, along its depth, front positive). */
const onTop = (el: FurnishingElement, across: number, depth: number): Point2 => planPoint(el.position, el.rotation, across * 1000, depth * 1000);

export function buildDressing(ctx: ExploreBuildContext, furnishingSolids: FurnishingSolids, visit = dressingVisitor(ctx.facts)): Out {
  const out: Out = { pieces: [], lights: [] };
  const { facts, level } = ctx;
  const colours = new Map<string, readonly [string, string]>();
  const dress: ExploreBuildContext = { ...ctx, finishes: dressFinishes(colours) };
  // The lightest quality keeps the big things (rugs, plants, lamps, cushions) and drops the small ones.
  const rich = ctx.quality !== "smooth";
  const floorMm = level.elevationMm + 20;
  const rooms = facts.rooms.filter(r => r.levelId === level.id);
  const walls = facts.walls.filter(w => w.levelId === level.id);
  const doors = facts.openings.filter(o => o.levelId === level.id && o.kind === "door");
  const windows = facts.openings.filter(o => o.levelId === level.id && o.kind === "window");
  const furniture = facts.furniture.filter(f => f.levelId === level.id);
  const fixtures = facts.fixtures.filter(f => f.levelId === level.id);

  const emit = (solids: readonly Solid[], lights: readonly LocalLight[], matrix: THREE.Matrix4, pickId: string, roomId: string | undefined) => {
    const made = compose(solids, lights, matrix, pickId, level.id, "furniture", roomId);
    out.pieces.push(...made.pieces);
    out.lights.push(...made.lights);
  };

  for (const room of rooms) {
    if (!DRESSED.has(room.roomType)) continue;
    const size = (r: RoomElement) => Math.abs(signedPolygonArea(r.polygon));
    const nested = rooms.filter((other) => other !== room && size(other) < size(room) && other.polygon.some((p) => pointInPolygon(p, room.polygon)));
    const mine = furniture.filter((el) => pointInPolygon(el.position, room.polygon) && !nested.some((inner) => pointInPolygon(el.position, inner.polygon)));
    const blockers: Footprint[] = [
      ...mine.map((el) => footprintOf(el.position, el.rotation, el.widthMm, el.depthMm)),
      ...fixtures.filter((f) => pointInPolygon(f.position, room.polygon)).map((f) => footprintOf(f.position, 0, 700, 700)),
    ];
    const roomDoors = doors.flatMap((door) => {
      const wall = walls.find((w) => w.id === door.wallId);
      if (!wall) return [];
      const at = pointAlongSegment(wall.a, wall.b, door.offsetMm + door.widthMm / 2);
      // The door belongs to this room when it opens within a wall's thickness of its outline.
      const near = room.polygon.some((p, i) => {
        const q = room.polygon[(i + 1) % room.polygon.length]!;
        const abx = q.x - p.x, aby = q.y - p.y, len2 = abx * abx + aby * aby || 1;
        const t = Math.max(0, Math.min(1, ((at.x - p.x) * abx + (at.y - p.y) * aby) / len2));
        return Math.hypot(at.x - (p.x + abx * t), at.y - (p.y + aby * t)) < wall.thicknessMm + 250;
      });
      return near ? [{ door, wall, at }] : [];
    });
    const space = new RoomSpace(room, blockers, roomDoors.map(({ door, at }) => ({ widthMm: door.widthMm, at })), [...room.holes, ...nested.map((inner) => inner.polygon)]);
    const dressObject = (type: DressingType, slot: (string | number)[], el: FurnishingElement) => {
      visit(room, type, slot, (pickId) => {
        const lamp = el.objectType.endsWith("-lamp") ? lampSolids(el, dress) : undefined;
        const solids = lamp?.solids ?? furnishingSolids(el, dress);
        const matrix = fitFurnishingMatrix(solids, furnishingMatrix(el.position, el.rotation, floorMm + el.elevationMm), el.widthMm / 1000, el.depthMm / 1000, el.heightMm / 1000);
        emit(solids, lamp?.lights ?? [], matrix, pickId, room.id);
      });
    };
    const put = (type: DressingType, slot: (string | number)[], solids: () => Solid[], at: Point2, heightMm: number, yawRad: number) => {
      visit(room, type, slot, (pickId) => {
        emit(solids(), [], placedMatrix([at.x * MM, (floorMm + heightMm) * MM, at.y * MM], yawRad), pickId, room.id);
      });
    };
    const id = room.id;
    const roll = (salt: number) => unitHash(id, salt);
    const type = room.roomType;
    const lived = type === "living" || type === "bedroom" || type === "study" || type === "office" || type === "dining";

    // --- Rug: under the seating, the table, the foot of the bed; otherwise in the middle of the room.
    if (lived && space.areaM2 >= 8 && (type !== "dining" || mine.some((el) => el.objectType.startsWith("dining-table")))) {
      const seating = mine.filter((el) => SOFAS.has(el.objectType) || el.objectType === "armchair" || el.objectType === "coffee-table");
      const table = mine.find((el) => el.objectType.startsWith("dining-table"));
      const bed = mine.find((el) => BEDS.has(el.objectType));
      const rug = rugSize(space.areaM2);
      let at = space.centre, rotation = 0, w = rug.w, d = rug.d;
      const first = seating.find((el) => SOFAS.has(el.objectType));
      const coffee = mine.find((el) => el.objectType === "coffee-table");
      if (table) { at = table.position; rotation = table.rotation; w = table.widthMm + 900; d = table.depthMm + 900; }
      else if (bed) { at = onTop(bed, 0, 0.5); rotation = bed.rotation; w = bed.widthMm + 900; d = bed.depthMm * 0.7 + 600; }
      else if (coffee) { at = coffee.position; rotation = coffee.rotation; w = Math.max(1800, coffee.widthMm + 1000); d = Math.max(1300, coffee.depthMm + 900); }
      else if (first) { at = onTop(first, 0, first.depthMm / 1000 + 0.9); rotation = first.rotation; w = Math.max(1800, first.widthMm); d = 1400; }
      // Every corner stays inside the room; shrink until it does, or leave the floor bare.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => planPoint(at, rotation, sx! * w / 2, sy! * d / 2));
        if (corners.every((p) => (space.clear(p, 0) || pointInPolygon(p, room.polygon)) && !room.holes.some(h => pointInPolygon(p, h)))) {
          colours.set(`${id}:rug`, RUG_COLOURS[Math.floor(roll(15) * RUG_COLOURS.length)]!);
          dressObject(["rug", "rug"], [], virtualObject("rug", `${id}:rug`, level.id, at, rotation, 0, { w, d, h: 20 }));
          break;
        }
        w *= 0.85; d *= 0.85;
      }
    }

    // --- Plants: a tall one in a corner, small ones on sills, one hanging from the ceiling.
    const plants = floorPlants(type, space.areaM2);
    for (let i = 0; i < plants; i += 1) {
      const spot = space.placeAtWall(280, 10 + i);
      // Named by the corner it stands in, not by its number: a plant that has been taken away stays away when a resize or a new piece of furniture changes which one is first.
      if (spot) dressObject(["plant", "floor-plant"], dressingSpot(spot.at), virtualObject("floor-plant", `${id}:plant:${i}`, level.id, spot.at, spot.facing - 90, 0, { w: 520, d: 520, h: 1100 + Math.floor(roll(20 + i) * 500) }));
    }
    let sills = 0;
    for (const win of windows) {
      if (sills >= 2 || win.sillHeightMm < 500 || win.sillHeightMm > 1200 || win.widthMm < 600 || roll(30 + sills + win.widthMm) < 0.35) continue;
      const wall = walls.find((w) => w.id === win.wallId);
      if (!wall) continue;
      const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1;
      const centre = pointAlongSegment(wall.a, wall.b, win.offsetMm + win.widthMm / 2);
      for (const sign of [1, -1]) {
        const n = { x: (wall.b.y - wall.a.y) / length * sign, y: -(wall.b.x - wall.a.x) / length * sign };
        const probe = { x: centre.x + n.x * (wall.thicknessMm / 2 + 120), y: centre.y + n.y * (wall.thicknessMm / 2 + 120) };
        if (!pointInPolygon(probe, room.polygon)) continue;
        const at = { x: centre.x + n.x * (wall.thicknessMm / 2 + 90), y: centre.y + n.y * (wall.thicknessMm / 2 + 90) };
        dressObject(["plant", "sill-plant"], [win.dressingAnchor ?? win.id], virtualObject("potted-plant", `${id}:sill:${win.id}`, level.id, at, 0, win.sillHeightMm + 25, { w: 230, d: 230, h: 380 }));
        sills += 1;
        break;
      }
    }
    if (rich && (type === "living" || type === "study" || type === "dining") && roll(40) > 0.45) {
      const spot = space.placeAtWall(200, 50);
      if (spot) put(["plant", "hanging-plant"], [], () => hangingPlant(`${id}:hang`), spot.at, level.heightMm - 750, 0);
    }

    // --- Lamps: on a table that is there, else a floor lamp by the sofa or in a corner.
    const hasLamp = mine.some((el) => el.objectType.endsWith("-lamp"));
    let lamps = hasLamp ? 2 : 0;
    for (const table of mine.filter((el) => LAMP_TABLES.has(el.objectType))) {
      if (lamps >= 2) break;
      const top = table.elevationMm + table.heightMm;
      const at = onTop(table, table.widthMm / 2000 - 0.14, -(table.depthMm / 2000 - 0.12));
      dressObject(["lamp", "table-lamp"], [table.dressingAnchor ?? table.id], virtualObject("table-lamp", `${id}:lamp:${table.id}`, level.id, at, table.rotation, top, { w: 240, d: 240, h: 440 }));
      if (rich) put(["books", "books"], [table.dressingAnchor ?? table.id], () => bookStack(`${id}:books:${table.id}`, 2), onTop(table, -(table.widthMm / 2000 - 0.22), -(table.depthMm / 2000 - 0.14)), top, -(table.rotation * Math.PI) / 180);
      lamps += 1;
    }
    if (lamps === 0 && (type === "living" || type === "bedroom" || type === "study" || type === "office")) {
      const sofa = mine.find((el) => SOFAS.has(el.objectType));
      const beside = sofa ? planPoint(sofa.position, sofa.rotation, (sofa.widthMm / 2 + 330) * (roll(60) > 0.5 ? 1 : -1), -(sofa.depthMm / 2 - 250)) : null;
      if (beside && space.clear(beside, 200)) {
        space.take(beside, 200);
        dressObject(["lamp", "floor-lamp"], [], virtualObject("floor-lamp", `${id}:lamp`, level.id, beside, sofa!.rotation));
      } else {
        const spot = space.placeAtWall(200, 70);
        if (spot) dressObject(["lamp", "floor-lamp"], [], virtualObject("floor-lamp", `${id}:lamp`, level.id, spot.at, spot.facing - 90));
      }
    }

    // --- Soft things and small things on the furniture that is there.
    for (const el of mine) {
      const rotationRad = -(el.rotation * Math.PI) / 180;
      if (SOFAS.has(el.objectType) || el.objectType === "armchair") {
        const seats = el.objectType === "sofa-3" ? 3 : el.objectType === "sofa-2" ? 2 : el.objectType === "sofa-sectional" ? 3 : 1;
        const spread = Math.min(el.widthMm / 1000 - 0.35, 1.1);
        // The three-seat sofa already has sized and posed scatter cushions.
        for (let i = 0; el.objectType !== "sofa-3" && i < Math.min(seats, 3); i += 1) {
          if (roll(80 + i) < 0.2 && seats > 1) continue;
          const across = seats === 1 ? (roll(90) - 0.5) * 0.1 : -spread / 2 + (spread * i) / Math.max(1, seats - 1);
          put(["cushion", "cushion"], [el.dressingAnchor ?? el.id, i], () => cushion(`${el.id}:c${i}`, 0.4 + roll(100 + i) * 0.06, -0.3), onTop(el, across, -el.depthMm / 2000 + 0.3), 430, rotationRad + (roll(110 + i) - 0.5) * 0.35);
        }
        if (el.objectType.startsWith("sofa") && roll(120) > 0.4) {
          // Slung over the seat at an angle, not laid square like a tray.
          put(["blanket", "blanket"], [el.dressingAnchor ?? el.id], () => throwBlanket(`${el.id}:throw`, 0.42, 0.85), onTop(el, el.widthMm / 2000 - 0.3, 0.12), 430, rotationRad + 0.5);
        }
      } else if (BEDS.has(el.objectType)) {
        // A throw across the foot of the bed.
        put(["blanket", "blanket"], [el.dressingAnchor ?? el.id], () => throwBlanket(`${el.id}:throw`, 0.55, el.widthMm / 1000 * 0.82), onTop(el, 0, el.depthMm / 2000 - 0.4), 440, rotationRad + Math.PI / 2);
      } else if (!rich) {
        continue;
      } else if (el.objectType === "coffee-table") {
        put(["books", "books"], [el.dressingAnchor ?? el.id], () => bookStack(`${el.id}:books`, 3), onTop(el, -0.28, 0.02), el.heightMm, rotationRad);
        put(["fruit", "fruit-bowl"], [el.dressingAnchor ?? el.id], () => fruitBowl(`${el.id}:bowl`, 0.12), onTop(el, 0.22, 0), el.heightMm, 0);
      } else if (el.objectType.startsWith("dining-table")) {
        put(["fruit", "fruit-bowl"], [el.dressingAnchor ?? el.id], () => fruitBowl(`${el.id}:bowl`, 0.15), el.position, el.heightMm, 0);
      } else if (el.objectType === "kitchen-island") {
        put(["fruit", "fruit-bowl"], [el.dressingAnchor ?? el.id], () => fruitBowl(`${el.id}:bowl`, 0.16), onTop(el, -0.3, 0), el.heightMm, 0);
      } else if (el.objectType === "base-cabinet" && type === "kitchen" && unitHash(el.id, 5) > 0.55) {
        put(["dishes", "counter-things"], [el.dressingAnchor ?? el.id], () => counterThings(`${el.id}:things`), el.position, el.heightMm, rotationRad);
      }
    }

    // --- A bath mat where the person steps out.
    if (type === "bathroom" || type === "powder") {
      const fixture = fixtures.find((f) => pointInPolygon(f.position, room.polygon) && (f.fixtureType === "bathtub" || f.fixtureType === "shower")) ?? fixtures.find((f) => pointInPolygon(f.position, room.polygon) && f.fixtureType === "lavatory");
      if (fixture) {
        const heading = ((fixture.rotation ?? 0) * Math.PI) / 180;
        const reach = Math.max(500, fixtureSpec(fixture.fixtureType as never).depthMm / 2 + 330);
        const at = { x: fixture.position.x + Math.cos(heading) * reach, y: fixture.position.y + Math.sin(heading) * reach };
        if (space.clear(at, 280)) put(["rug", "bath-mat"], [], () => mat(`${id}:mat`, 0.7, 0.45, "bath"), at, 0, -heading + Math.PI / 2);
      }
    }
  }

  // --- The way in, from outside.
  dressEntry(ctx, dress, furnishingSolids, out, visit);
  return out;
}

/** A pot hung from the ceiling on three cords, its leaves trailing. */
function hangingPlant(id: string): Solid[] {
  const solids: Solid[] = [part(planterPot(0.1, 0.1, 12), [0, 0, 0], { look: "ceramic-sanitary", color: "#d9cfc0" })];
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * Math.PI * 2;
    solids.push(part(cylinder(0.002, 0.002, 0.7, 4), [Math.cos(a) * 0.05, 0.43, Math.sin(a) * 0.05], LOOK.black, undefined, { cast: false, rotZ: Math.cos(a) * 0.07, rotX: -Math.sin(a) * 0.07 }));
  }
  solids.push(part(cylinder(0.09, 0.09, 0.015, 10), [0, 0.095, 0], LOOK.soil, undefined, { cast: false }));
  for (let i = 0; i < 9; i += 1) {
    const a = (i / 9) * Math.PI * 2 + unitHash(id, 1) * 3, length = 0.28 + unitHash(id, 2 + i) * 0.22;
    solids.push(part(leafBlade(length, length * 0.5), [Math.cos(a) * 0.08, 0.09, Math.sin(a) * 0.08], { look: "leaf-blade", color: i % 2 ? "#4b753d" : "#6a8651" }, undefined, { rotX: Math.PI / 2 + 0.25, rotY: a, cast: false }));
  }
  return solids;
}

/** Planters either side of the front door, a mat in front of it and a lantern beside it. */
function dressEntry(ctx: ExploreBuildContext, dress: ExploreBuildContext, furnishingSolids: FurnishingSolids, out: Out, visit: DressingVisitor): void {
  const { facts, level } = ctx;
  const entrance = facts.entrance;
  if (!entrance) return;
  const door = facts.openings.find(o => o.id === entrance.id);
  if (!door || door.levelId !== level.id) return;
  const wall = facts.walls.find(w => w.openings.some(o => o.id === door.id));
  if (!wall) return;
  const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1;
  const along = { x: (wall.b.x - wall.a.x) / length, y: (wall.b.y - wall.a.y) / length };
  // Outward is the side that is not a room.
  const { outward } = entrance;
  const mid = pointAlongSegment(wall.a, wall.b, door.offsetMm + door.widthMm / 2);
  const face = { x: mid.x + outward.x * wall.thicknessMm / 2, y: mid.y + outward.y * wall.thicknessMm / 2 };
  const footing = (at: Point2) => ctx.groundAtMm
    ? ctx.groundAtMm(at) ?? level.elevationMm + 20
    : level.elevationMm - 4;
  const yaw = Math.atan2(outward.x, outward.y);
  const emitAt = (id: string, solids: readonly Solid[], at: Point2, heightMm: number, turn: number) => {
    const made = compose(solids, [], placedMatrix([at.x * MM, heightMm * MM, at.y * MM], turn), id, level.id, "furniture");
    out.pieces.push(...made.pieces);
  };
  const matAt = { x: face.x + outward.x * 420, y: face.y + outward.y * 420 };
  visit(null, ["rug", "doormat"], [], (id) => emitAt(id, mat(`${door.id}:mat`, 0.9, 0.55, "door"), matAt, footing(matAt), yaw));
  for (const [i, sign] of [-1, 1].entries()) {
    visit(null, ["plant", "planter"], [i], (id) => {
      const at = { x: face.x + outward.x * 420 + along.x * sign * (door.widthMm / 2 + 480), y: face.y + outward.y * 420 + along.y * sign * (door.widthMm / 2 + 480) };
      const planter = virtualObject("planter", `${door.id}:planter:${i}`, level.id, at, -(yaw * 180) / Math.PI, 0, { w: 520, d: 520, h: 900 });
      const solids = furnishingSolids(planter, dress);
      const matrix = fitFurnishingMatrix(solids, furnishingMatrix(planter.position, planter.rotation, footing(at)), planter.widthMm / 1000, planter.depthMm / 1000, planter.heightMm / 1000);
      const made = compose(solids, [], matrix, id, level.id, "furniture");
      out.pieces.push(...made.pieces);
    });
  }
  const lantern = { x: face.x + along.x * (door.widthMm / 2 + 330), y: face.y + along.y * (door.widthMm / 2 + 330) };
  visit(null, ["lamp", "lantern"], [], (id) => emitAt(id, wallLantern(), lantern, level.elevationMm + 1996, yaw));
}
