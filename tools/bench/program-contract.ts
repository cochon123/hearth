import type { HouseModel } from "@/core/model/types"
import { pointInPolygon } from "@/core/geometry/polygons"
import type { DoorElement } from "@/core/model/elements"

export type ProgramRequirement =
  | { kind: "level-count"; min: number; label: string }
  | { kind: "room-count"; roomType: string; min: number; label: string }
  | { kind: "room-name"; anyOf: string[]; min: number; label: string }
  | { kind: "fixture-count"; fixtureType: string; min: number; label: string }
  | { kind: "fixture-per-level"; fixtureType: string; label: string }
  | { kind: "fixture-on-level-order"; fixtureType: string; levelOrder: number; min: number; label: string }
  | { kind: "furnishing-count"; objectType: string; min: number; label: string }
  | { kind: "furnishing-name"; anyOf: string[]; min: number; label: string }
  | { kind: "door-count"; doorType: "single" | "double" | "sliding" | "opening"; min: number; label: string }
  | { kind: "door-width-min"; minWidthMm: number; min: number; label: string }
  | { kind: "room-on-level-order"; roomType?: string; anyOf?: string[]; levelOrder: number; min: number; label: string }
  | { kind: "room-type-per-level"; roomType: string; label: string }
  | { kind: "roof-type"; roofType: string; min: number; label: string }
  | { kind: "roof-pitch-min"; pitchDeg: number; min: number; label: string }
  | { kind: "door-between-room-names"; roomAAnyOf: string[]; roomBAnyOf: string[]; min: number; label: string }

function nameMatches(name: string | undefined, terms: string[]): boolean {
  return Boolean(name && terms.some((term) => name.toLowerCase().includes(term.toLowerCase())))
}

function doorConnectsRooms(
  model: HouseModel,
  door: DoorElement,
  roomAAnyOf: string[],
  roomBAnyOf: string[],
): boolean {
  const wall = model.elements[door.wallId]
  if (!wall || wall.kind !== "wall") return false
  const dx = wall.b.x - wall.a.x
  const dy = wall.b.y - wall.a.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return false
  const along = Math.max(0, Math.min(length, door.offsetMm + door.widthMm / 2)) / length
  const center = { x: wall.a.x + dx * along, y: wall.a.y + dy * along }
  const normal = { x: -dy / length * (wall.thicknessMm / 2 + 150), y: dx / length * (wall.thicknessMm / 2 + 150) }
  const sideA = { x: center.x + normal.x, y: center.y + normal.y }
  const sideB = { x: center.x - normal.x, y: center.y - normal.y }
  const aRooms = Object.values(model.elements).filter((element) =>
    element.kind === "room" && element.levelId === door.levelId && nameMatches(element.name, roomAAnyOf) && pointInPolygon(sideA, element.polygon),
  )
  const bRooms = Object.values(model.elements).filter((element) =>
    element.kind === "room" && element.levelId === door.levelId && nameMatches(element.name, roomBAnyOf) && pointInPolygon(sideB, element.polygon),
  )
  if (aRooms.length > 0 && bRooms.length > 0) return true
  return Object.values(model.elements).some((element) =>
    element.kind === "room" && element.levelId === door.levelId && nameMatches(element.name, roomAAnyOf) && pointInPolygon(sideB, element.polygon),
  ) && Object.values(model.elements).some((element) =>
    element.kind === "room" && element.levelId === door.levelId && nameMatches(element.name, roomBAnyOf) && pointInPolygon(sideA, element.polygon),
  )
}

export function checkProgramContract(model: HouseModel, requirements: ProgramRequirement[] = []): string[] {
  const elements = Object.values(model.elements)
  return requirements.flatMap((requirement) => {
    if (requirement.kind === "level-count") {
      return model.levels.length < requirement.min ? [`${requirement.label} (found ${model.levels.length}, need ${requirement.min})`] : []
    }
    if (requirement.kind === "room-count") {
      const count = elements.filter((element) => element.kind === "room" && element.roomType === requirement.roomType).length
      return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
    }
    if (requirement.kind === "room-name") {
      const count = elements.filter((element) => element.kind === "room" && requirement.anyOf.some((term) => element.name?.toLowerCase().includes(term.toLowerCase()))).length
      return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
    }
    if (requirement.kind === "fixture-count") {
      const count = elements.filter((element) => element.kind === "plumbing.fixture" && element.fixtureType === requirement.fixtureType).length
      return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
    }
    if (requirement.kind === "fixture-per-level") {
      const missing = model.levels.filter((level) => !elements.some((element) => element.kind === "plumbing.fixture" && element.levelId === level.id && element.fixtureType === requirement.fixtureType))
      return missing.length ? [`${requirement.label} (missing on ${missing.map((level) => level.name).join(", ")})`] : []
    }
    if (requirement.kind === "fixture-on-level-order") {
      const levelIds = new Set(model.levels.filter((level) => level.order === requirement.levelOrder).map((level) => level.id))
      const count = elements.filter((element) =>
        element.kind === "plumbing.fixture" && element.fixtureType === requirement.fixtureType && levelIds.has(element.levelId),
      ).length
      return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
    }
    if (requirement.kind === "furnishing-count") {
      const count = elements.filter((element) => element.kind === "furnishings.object" && element.objectType === requirement.objectType).length
      return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
    }
    if (requirement.kind === "furnishing-name") {
      const count = elements.filter((element) => element.kind === "furnishings.object" && nameMatches(element.name, requirement.anyOf)).length
      return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
    }
    if (requirement.kind === "door-count") {
      const count = elements.filter((element) => element.kind === "door" && element.doorType === requirement.doorType).length
      return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
    }
    if (requirement.kind === "door-width-min") {
      const count = elements.filter((element) => element.kind === "door" && element.widthMm >= requirement.minWidthMm).length
      return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
    }
    if (requirement.kind === "room-on-level-order") {
      const levelIds = new Set(model.levels.filter((level) => level.order === requirement.levelOrder).map((level) => level.id))
      const count = elements.filter((element) =>
        element.kind === "room" && levelIds.has(element.levelId) &&
        (!requirement.roomType || element.roomType === requirement.roomType) &&
        (!requirement.anyOf || nameMatches(element.name, requirement.anyOf)),
      ).length
      return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
    }
    if (requirement.kind === "room-type-per-level") {
      const missing = model.levels.filter((level) => !elements.some(
        (element) => element.kind === "room" && element.levelId === level.id && element.roomType === requirement.roomType,
      ))
      return missing.length ? [`${requirement.label} (missing on ${missing.map((level) => level.name).join(", ")})`] : []
    }
    if (requirement.kind === "roof-type") {
      const count = elements.filter((element) => element.kind === "roof" && element.roofType === requirement.roofType).length
      return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
    }
    if (requirement.kind === "roof-pitch-min") {
      const count = elements.filter((element) => element.kind === "roof" && element.pitchDeg >= requirement.pitchDeg).length
      return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
    }
    const count = elements.filter((element) =>
      element.kind === "door" && doorConnectsRooms(model, element, requirement.roomAAnyOf, requirement.roomBAnyOf),
    ).length
    return count < requirement.min ? [`${requirement.label} (found ${count}, need ${requirement.min})`] : []
  })
}
