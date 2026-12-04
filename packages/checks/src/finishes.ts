/**
 * What is wrong with the finishes of a resolved building. What was chosen for each surface, and what each chosen wall face has laid up it (the finishes in order, the room it looks into, whether a
 * shower stands against it) are the compiler's product (`building.finishes`); this reads that product and the building's rooms. Quiet on purpose: Hearth's own picks already satisfy wet rooms and
 * the outside, so only a chosen finish that fights the room, or a material sitting where it cannot go, is worth raising.
 *
 * A finish has no element of its own in the building (it is a field of what it covers); the finding names it `fin.<host>.<surface>`, as the shape the editor draws does.
 */
import { ROOM_TYPE_LABELS } from "@hearth/engine/src/core/model/defaults";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { FINISH_MATERIALS, SHOWER_PROTECT_MM, defaultFloorMaterial, finishesForSurface, isWetRoom, partWord, placementsFor, resistantUpTo, type FinishHostKind, type FinishSurface } from "@hearth/engine/finishes";
import { formatModelLength, type CheckContext } from "./context";

const SYS = "finishes";
const fin = (host: string, surface: string): string => `fin.${host}.${surface}`;
type Material = (typeof FINISH_MATERIALS)[keyof typeof FINISH_MATERIALS];
const materialOf = (id: string): Material | undefined => (FINISH_MATERIALS as Record<string, Material>)[id];
const HOST_KIND: Record<string, FinishHostKind> = { walls: "wall", spaces: "room", openings: "door", roofs: "roof", fixtures: "object", furnishings: "object" };

function materialNames(materials: readonly string[]): string {
  const labels = [...new Set(materials.map((id) => materialOf(id)?.label ?? id))];
  return labels.length === 1 ? labels[0]! : labels.join(" and ");
}

export function validateFinishes(c: CheckContext): Issue[] {
  const issues: Issue[] = [];
  const product = c.building.finishes;
  const chosenFloor = new Map(product.chosen.filter((f) => f.of === "spaces" && f.surface === "floor").map((f) => [f.host, f]));

  for (const room of c.rooms) {
    if (!isWetRoom(room.roomType)) continue;
    const material = chosenFloor.get(room.id)?.material ?? defaultFloorMaterial(room.roomType);
    const info = materialOf(material);
    if (!info) continue;
    const label = room.name?.trim() || ROOM_TYPE_LABELS[room.roomType];
    const ids = chosenFloor.has(room.id) ? [room.id, fin(room.id, "floor")] : [room.id];
    const base = { systemId: SYS, elementIds: ids, levelId: room.levelId, roomId: room.id };
    if (!info.waterResistant) {
      issues.push({ id: `finishes.floor.not-waterproof.${room.id}`, ...base, severity: "error", code: "finishes.floor.not-waterproof", title: "This floor needs to handle water", message: `${label} is finished in ${materialNames([material])}, which will not stand up to water.`, suggestion: "Choose a waterproof floor, such as large porcelain tile or vinyl plank.", groupKey: "finishes.floor.not-waterproof" });
    }
    if (info.slipResistant !== true) {
      issues.push({ id: `finishes.floor.slippery.${room.id}`, ...base, severity: "warning", code: "finishes.floor.slippery", title: "This floor may be slippery when wet", message: `${label} is finished in ${materialNames([material])}, which is not slip-resistant.`, suggestion: "Choose a slip-resistant floor, such as large porcelain tile.", groupKey: "finishes.floor.slippery" });
    }
  }

  const roomOf = new Map(c.rooms.map((r) => [r.id, r]));
  for (const face of product.faces) {
    const room = face.room ? roomOf.get(face.room) : undefined;
    const materials = face.stack.map((band) => band.material);
    if (room && isWetRoom(room.roomType) && (face.chosen || face.roomWalls) && face.shower && !resistantUpTo(face.stack.map((b) => ({ materialId: b.material as never, upToMm: b.upTo === null ? undefined : b.upTo / 10 })), SHOWER_PROTECT_MM)) {
      const where = room.name?.trim() || ROOM_TYPE_LABELS[room.roomType];
      const height = formatModelLength(c, SHOWER_PROTECT_MM, 1);
      issues.push({
        id: `finishes.wall.wet-zone.${face.run}.${face.runSide}.${room.id}`,
        systemId: SYS,
        severity: "error",
        code: "finishes.wall.wet-zone",
        title: "The shower wall needs a finish that can get wet",
        message: `A wall in ${where} is ${materialNames(materials)} beside the shower. The wet zone needs a waterproof finish up to ${height}.`,
        suggestion: `Tile this wall to at least ${height}, or choose a finish made for wet walls.`,
        elementIds: [face.run, ...(face.chosen ? [fin(face.run, face.runSide)] : []), ...(face.roomWalls ? [fin(room.id, "walls")] : [])],
        levelId: face.storey,
        roomId: room.id,
        groupKey: `finishes.wall.wet-zone:${room.id}`,
      });
    }
    if (face.external && face.room === null && face.chosen && face.stack.some((band) => materialOf(band.material)?.exteriorGrade === false)) {
      issues.push({
        id: `finishes.wall.exterior.${face.run}.${face.runSide}`,
        systemId: SYS,
        severity: "error",
        code: "finishes.wall.exterior",
        title: "This outside face needs an exterior finish",
        message: `${c.name("walls", face.run)?.trim() || "This outside wall"} is finished in ${materialNames(materials)}, which is not made for the weather.`,
        suggestion: "Choose render, brick, timber boards, or another finish made for the outside.",
        elementIds: [face.run, fin(face.run, face.runSide)],
        levelId: face.storey,
        groupKey: "finishes.wall.exterior",
      });
    }
  }

  // Furniture and fittings are narrowed by the part a finish sits on: the bedding of a bed takes cloth, not glass.
  const objectKey = new Map<string, string>([
    ...c.building.furniture.map((f): [string, string] => [f.furniture, `furnishings.object:${f.kind}`]),
    ...c.building.fixtures.map((f): [string, string] => [f.fixture, `plumbing.fixture:${f.kind}`]),
  ]);
  for (const finish of product.chosen) {
    const kind: FinishHostKind | undefined = finish.of === "openings" && finish.opening === "window" ? "window" : HOST_KIND[finish.of];
    const surface = finish.surface as FinishSurface;
    const material = materialOf(finish.material);
    if (!kind || !material || !placementsFor(kind, surface, finish.outside)) continue;
    const key = kind === "object" ? objectKey.get(finish.host) : undefined;
    if ((finishesForSurface(kind, surface, finish.outside, key) as readonly string[]).includes(material.id)) continue;
    issues.push({
      id: `finishes.placement.${fin(finish.host, finish.surface)}`,
      systemId: SYS,
      severity: "error",
      code: "finishes.placement",
      title: "This finish does not belong here",
      message: `${material.label} cannot go on ${partWord(key, surface)}.`,
      suggestion: "Clear it, or choose a finish made for that surface.",
      elementIds: [fin(finish.host, finish.surface), finish.host],
      ...(finish.storey ? { levelId: finish.storey } : {}),
      groupKey: "finishes.placement",
      fix: { type: "finishes.clear", payload: { hostId: finish.host, surface: finish.surface } } as never,
      fixLabel: "Clear it",
    });
  }
  return [...new Map(issues.map((issue) => [issue.id, issue])).values()];
}
