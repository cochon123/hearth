import { addToGroup } from "@/systems/groups";
import { mm2ToM2, mmToM } from "@/core/geometry/units";
import { polygonArea } from "@/core/geometry/polygons";
import type { DoorElement, WallElement, WindowElement } from "@/core/model/elements";
import { isDoor, isRoof, isRoom, isWall, isWindow } from "@/core/model/guards";
import { roomAreaMm2, wallLengthOf } from "@/core/model/queries";
import { sortedLevels, type HouseModel } from "@/core/model/types";
import type { QuantityLine } from "@/core/quantities";

import { ARCH_RATES_USD, windowUnitCostUsd } from "@/systems/architecture/rates";

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

type DoorClass = keyof typeof ARCH_RATES_USD.door;

const DOOR_CLASS_LABEL: Record<DoorClass, string> = {
  exterior: "Exterior door, hung",
  single: "Interior door, hung",
  double: "Double door, hung",
  sliding: "Sliding door",
  opening: "Cased opening (framing and trim)",
};

function doorClass(door: DoorElement, wall: WallElement | undefined): DoorClass {
  if (door.doorType === "opening") return "opening";
  if (wall?.wallRole === "external") return "exterior";
  if (door.doorType === "double") return "double";
  if (door.doorType === "sliding") return "sliding";
  return "single";
}


/** Sloped area of a roof from its footprint and pitch. */
function roofSurfaceM2(footprintM2: number, pitchDeg: number, roofType: string): number {
  if (roofType === "flat" || pitchDeg <= 0) return footprintM2;
  const pitch = (Math.min(Math.max(pitchDeg, 0), 75) * Math.PI) / 180;
  return footprintM2 / Math.cos(pitch);
}

export function architectureQuantities(model: HouseModel): QuantityLine[] {
  const lines: QuantityLine[] = [];
  const all = Object.values(model.elements);
  const walls = all.filter(isWall);
  const doors = all.filter(isDoor);
  const windows = all.filter(isWindow);
  const levels = sortedLevels(model);
  const openingAreaOn = new Map<string, number>();
  for (const o of [...doors, ...windows]) {
    openingAreaOn.set(o.wallId, (openingAreaOn.get(o.wallId) ?? 0) + o.widthMm * o.heightMm);
  }

  const pushWalls = (id: string, label: string, set: WallElement[], rate: number) => {
    if (set.length === 0) return;
    const mm2 = set.reduce(
      (s, w) => s + Math.max(0, wallLengthOf(w) * w.heightMm - (openingAreaOn.get(w.id) ?? 0)),
      0,
    );
    lines.push({
      id,
      systemId: "architecture",
      kind: "wall",
      label,
      quantity: round1(mm2ToM2(mm2)),
      unit: "m²",
      unitCostUsd: rate,
      elementIds: set.map((w) => w.id),
    });
  };
  pushWalls(
    "arch.qty.walls.ext.area",
    "Exterior walls, net of openings",
    walls.filter((w) => w.wallRole === "external"),
    ARCH_RATES_USD.externalWallM2,
  );
  pushWalls(
    "arch.qty.walls.int.area",
    "Interior walls, net of openings",
    walls.filter((w) => w.wallRole !== "external"),
    ARCH_RATES_USD.internalWallM2,
  );

  const lowest = levels[0];
  if (lowest) {
    const footing = walls.filter((w) => w.levelId === lowest.id && w.wallRole === "external");
    if (footing.length) {
      lines.push({
        id: "arch.qty.foundation",
        systemId: "architecture",
        kind: "foundation",
        label: "Foundation under exterior walls",
        quantity: round2(footing.reduce((s, w) => s + mmToM(wallLengthOf(w)), 0)),
        unit: "m",
        unitCostUsd: ARCH_RATES_USD.foundationM,
        elementIds: footing.map((w) => w.id),
      });
    }
  }

  levels.forEach((level, index) => {
    const rooms = all.filter(isRoom).filter((r) => r.levelId === level.id && r.roomType !== "stair");
    if (!rooms.length) return;
    const ground = index === 0;
    lines.push({
      id: `arch.qty.floor.${level.id}`,
      systemId: "architecture",
      kind: "floor",
      label: `${level.name}: ${ground ? "slab on grade" : "floor structure"} and finish`,
      quantity: round1(rooms.reduce((s, r) => s + mm2ToM2(roomAreaMm2(r)), 0)),
      unit: "m²",
      unitCostUsd: ground ? ARCH_RATES_USD.groundFloorM2 : ARCH_RATES_USD.upperFloorM2,
      elementIds: rooms.map((r) => r.id),
    });
  });

  const flights = all
    .filter(isRoom)
    .filter((r) => r.roomType === "stair")
    .filter((r) => {
      const i = levels.findIndex((l) => l.id === r.levelId);
      return i >= 0 && i < levels.length - 1;
    });
  if (flights.length) {
    lines.push({
      id: "arch.qty.stairs",
      systemId: "architecture",
      kind: "stair",
      label: "Stair flight with guard and handrail",
      quantity: flights.length,
      unit: "ea",
      unitCostUsd: ARCH_RATES_USD.stairFlight,
      elementIds: flights.map((r) => r.id),
    });
  }

  const doorGroups = new Map<DoorClass, DoorElement[]>();
  for (const door of doors) {
    const host = model.elements[door.wallId];
    const cls = doorClass(door, host && isWall(host) ? host : undefined);
    addToGroup(doorGroups, cls, door);
  }
  for (const cls of Object.keys(DOOR_CLASS_LABEL) as DoorClass[]) {
    const list = doorGroups.get(cls);
    if (!list?.length) continue;
    lines.push({
      id: `arch.qty.doors.${cls}`,
      systemId: "architecture",
      kind: "door",
      label: DOOR_CLASS_LABEL[cls],
      quantity: list.length,
      unit: "ea",
      unitCostUsd: ARCH_RATES_USD.door[cls],
      elementIds: list.map((d) => d.id),
    });
  }

  const windowGroups = new Map<string, WindowElement[]>();
  for (const win of windows) {
    const key = `${Math.round(win.widthMm)}x${Math.round(win.heightMm)}`;
    addToGroup(windowGroups, key, win);
  }
  const windowKeys = [...windowGroups.keys()].sort((a, b) => {
    const [aw, ah] = a.split("x").map(Number);
    const [bw, bh] = b.split("x").map(Number);
    return bw! * bh! - aw! * ah!;
  });
  for (const key of windowKeys) {
    const list = windowGroups.get(key)!;
    const sample = list[0]!;
    lines.push({
      id: `arch.qty.windows.${key}`,
      systemId: "architecture",
      kind: "window",
      label: `Window ${Math.round(sample.widthMm)} × ${Math.round(sample.heightMm)} mm`,
      quantity: list.length,
      unit: "ea",
      unitCostUsd: windowUnitCostUsd(sample),
      elementIds: list.map((w) => w.id),
    });
  }

  for (const roof of all.filter(isRoof)) {
    const flat = roof.roofType === "flat" || roof.pitchDeg <= 0;
    const footprint = mm2ToM2(polygonArea(roof.polygon));
    lines.push({
      id: `arch.qty.roof.${roof.id}`,
      systemId: "architecture",
      kind: "roof",
      label: `${roof.name ?? "Roof"}: ${flat ? "flat roof membrane" : `${roof.roofType} roof, ${roof.pitchDeg}°`}`,
      quantity: round1(roofSurfaceM2(footprint, roof.pitchDeg, roof.roofType)),
      unit: "m²",
      unitCostUsd: flat ? ARCH_RATES_USD.flatRoofM2 : ARCH_RATES_USD.pitchedRoofM2,
      elementIds: [roof.id],
    });
  }
  return lines;
}
