import { DEFAULT_SIZES, Geo, railPart, stairBoards, stairWellGuards } from "@hearth/scene";
import type { Point2 } from "@/core/geometry/points";
import { STAIR_RAIL_HEIGHT_MM } from "@/core/geometry/stairs";
import type { ExploreShellContext } from "../contracts";
import { objectMaterial } from "../contracts";
import { addBox, planAt, vadd, vnorm, vsub, type Pieces, type Surf, type V3 } from "./mesh";
import { mm, stairsOf, type BuildingStair } from "./building-stairs";

const BALUSTER_MM = 16;
/** Centre spacing. A 16 mm bar at this pitch leaves a gap under 100 mm. */
const BALUSTER_PITCH_MM = 90;

/** The stairs that climb from this storey, drawn from the compiler's building. */
export function buildLevelStairs(ctx: ExploreShellContext, pieces: Pieces): void {
  for (const stair of stairsOf(ctx.compiled)) if (stair.from.id === ctx.level.id) drawStair(ctx, pieces, stair);
}

function drawStair(ctx: ExploreShellContext, pieces: Pieces, stair: BuildingStair): void {
  const { product, from, to, roomId } = stair;
  // a stair without an old room has nothing to take its finish from or be picked as: it is not drawn
  if (!roomId) return;
  const stack = ctx.finishes.surface(roomId, "floor");
  const treadFinish = stack[stack.length - 1] ?? stack[0];
  const spec = { elementId: roomId, levelId: from.id, layer: "stair" as const, castShadow: true, receiveShadow: true };
  const treads = pieces.surf({ ...spec, surface: "floor", material: treadFinish ? objectMaterial({ look: treadFinish.materialId, color: treadFinish.color }) : { look: "timber-oak" as const, color: "#b98d5f" },
    rotationRad: treadFinish?.rotationDeg ? (treadFinish.rotationDeg * Math.PI) / 180 : undefined });
  const risers = pieces.surf({ ...spec, material: { look: "skirting", color: "#f4f1ea" } });
  const wood = pieces.surf({ ...spec, material: { look: "timber-oak", color: "#8d6844" } });
  const metal = pieces.surf({ ...spec, material: { look: "metal-black" } });

  const boards = [new Geo(), new Geo(), new Geo()] as const;
  stairBoards(product, DEFAULT_SIZES.landing, ...boards);
  addGeometry(treads, boards[0]);
  addGeometry(risers, boards[1]);
  addGeometry(wood, boards[2]);
  const rails = railPart(ctx.compiled.building, product);
  if (rails) addGeometry(wood, rails.geo);

  // Guards use the building's opening and walls, with the last flight's arrival left clear.
  for (const edge of stairWellGuards(ctx.compiled.building, product)) {
    addGuard(wood, metal, mm(edge.a), mm(edge.b), to.elevationMm * 0.001 + 0.02);
  }
}

function addGeometry(surf: Surf, geo: Geo): void {
  const p = geo.positions;
  for (let i = 0; i < p.length; i += 9) {
    surf.tri([p[i]!, p[i + 1]!, p[i + 2]!], [p[i + 3]!, p[i + 4]!, p[i + 5]!], [p[i + 6]!, p[i + 7]!, p[i + 8]!]);
  }
}

/** A guard along a plan segment standing on a floor: a handrail on posts at both ends, and balusters between. Millimetres in plan, metres in height. */
function addGuard(wood: Surf, metal: Surf, a: Point2, b: Point2, floorY: number): void {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const A = planAt(a, floorY), B = planAt(b, floorY);
  const along = vnorm(vsub(B, A));
  const side: V3 = [-along[2], 0, along[0]];
  const up: V3 = [0, 1, 0];
  const railY = STAIR_RAIL_HEIGHT_MM * 0.001;
  const at = (t: number, y: number): V3 => vadd(vadd(A, [(B[0] - A[0]) * t, 0, (B[2] - A[2]) * t]), [0, y, 0]);
  addBox(wood, at(0.5, railY), [length * 0.001, 0.048, 0.048], along, up, side);
  for (const t of [0, 1]) addBox(wood, at(t, 0.49), [0.072, 0.98, 0.072], along, up, side);
  const count = Math.max(2, Math.ceil(length / BALUSTER_PITCH_MM));
  for (let i = 1; i < count; i++) addBox(metal, at(i / count, 0.438 + 0.02), [BALUSTER_MM * 0.001, 0.878, BALUSTER_MM * 0.001], along, up, side);
}
