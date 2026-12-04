import type { Point2 } from "@/core/geometry/points";
import type { HouseElement, PostElement, RoomElement, WallElement } from "@/core/model/elements";
import type { ClimatePreset } from "@/core/model/settings";
import type { HouseModel } from "@/core/model/types";

/** Test house for service routing: no other code imports this. */
export const STAIR: Point2[] = [
  { x: 4050, y: 100 },
  { x: 5500, y: 100 },
  { x: 5500, y: 3000 },
  { x: 4050, y: 3000 },
];

function wall(id: string, levelId: string, a: Point2, b: Point2, role: WallElement["wallRole"] = "external"): WallElement {
  return {
    id: `${id}_${levelId}`,
    kind: "wall",
    systemId: "architecture",
    levelId,
    a,
    b,
    thicknessMm: role === "external" ? 200 : 100,
    heightMm: 2700,
    isLoadBearing: role === "external",
    wallRole: role,
  };
}

function room(id: string, levelId: string, roomType: RoomElement["roomType"], polygon: Point2[]): RoomElement {
  return { id: `${id}_${levelId}`, kind: "room", systemId: "architecture", levelId, name: id, roomType, polygon };
}

function rect(x0: number, y0: number, x1: number, y1: number): Point2[] {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

/** Two storeys, 8 × 6 m: living to the west, stair and hall to the east, a kitchen below them. */
export function twoStorey(opts: { climate?: ClimatePreset; post?: boolean } = {}): HouseModel {
  const elements: HouseElement[] = [];
  for (const levelId of ["g", "u"]) {
    elements.push(
      wall("n", levelId, { x: 0, y: 0 }, { x: 8000, y: 0 }),
      wall("e", levelId, { x: 8000, y: 0 }, { x: 8000, y: 6000 }),
      wall("s", levelId, { x: 8000, y: 6000 }, { x: 0, y: 6000 }),
      wall("w", levelId, { x: 0, y: 6000 }, { x: 0, y: 0 }),
      wall("mid", levelId, { x: 4000, y: 0 }, { x: 4000, y: 6000 }, "internal"),
      room("Living", levelId, "living", rect(100, 100, 3950, 5900)),
      room("Stair", levelId, "stair", STAIR),
      room("Hall", levelId, "hall", rect(5500, 100, 7900, 3000)),
      room("Kitchen", levelId, "kitchen", rect(4050, 3000, 7900, 5900)),
    );
  }
  if (opts.post) {
    const post: PostElement = {
      id: "post_1",
      kind: "post",
      systemId: "structure",
      levelId: "g",
      name: "Living post",
      position: { x: 2000, y: 3000 },
      sizeMm: 90,
      heightMm: 2700,
      material: "timber",
    };
    elements.push(post);
  }
  return {
    schemaVersion: 1,
    id: "house",
    name: "Test",
    levels: [
      { id: "g", name: "Ground", elevationMm: 0, heightMm: 2700, order: 0 },
      { id: "u", name: "Upper", elevationMm: 2700, heightMm: 2700, order: 1 },
    ],
    elements: Object.fromEntries(elements.map((el) => [el.id, el])),
    settings: { climate: opts.climate ?? "mixed" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}
