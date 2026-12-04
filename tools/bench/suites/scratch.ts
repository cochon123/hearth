/**
 * Whole houses from an empty start, one message. Heaviest suite: quality,
 * speed, tokens, and the plan-check follow-ups on a full first design.
 */
import briefs from "../briefs.json"
import { pointInPolygon } from "@/core/geometry/polygons"
import type { DoorElement, RoomElement } from "@/core/model/elements"
import type { HouseModel } from "@/core/model/types"
import {
  calledTool,
  check,
  elements,
  field,
  programCheck,
  rooms,
  roomsNamed,
  roomsOfType,
  totalRoomAreaM2,
  type ProgramRequirement,
} from "../kit"
import type { CheckContext, CheckOutcome, Suite } from "../types"

const FROM_EMPTY = 1_200_000
const AXES = ["quality", "speed", "context", "errors"] as const

function briefRequirements(id: string): ProgramRequirement[] {
  const brief = briefs.find((item) => item.id === id)
  if (!brief) throw new Error(`missing brief ${id}`)
  return brief.requirements as ProgramRequirement[]
}

function exceptLabels(id: string, labels: string[]): ProgramRequirement[] {
  return briefRequirements(id).filter((req) => !labels.includes(req.label))
}

function sleepingRooms(model: HouseModel): RoomElement[] {
  const beds = roomsOfType(model, "bedroom")
  const extra = roomsNamed(model, /sleeping/).filter((room) => room.roomType !== "bedroom")
  const seen = new Set<string>()
  return [...beds, ...extra].filter((room) => {
    if (seen.has(room.id)) return false
    seen.add(room.id)
    return true
  })
}

/** Rooms on either side of a door, same geometry as eval/program-contract.ts. */
function roomsAtDoor(model: HouseModel, door: DoorElement): RoomElement[] {
  const wall = model.elements[door.wallId]
  if (!wall || wall.kind !== "wall") return []
  const dx = wall.b.x - wall.a.x
  const dy = wall.b.y - wall.a.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return []
  const along = Math.max(0, Math.min(length, door.offsetMm + door.widthMm / 2)) / length
  const center = { x: wall.a.x + dx * along, y: wall.a.y + dy * along }
  const push = wall.thicknessMm / 2 + 150
  const normal = { x: (-dy / length) * push, y: (dx / length) * push }
  const sideA = { x: center.x + normal.x, y: center.y + normal.y }
  const sideB = { x: center.x - normal.x, y: center.y - normal.y }
  return rooms(model).filter(
    (room) =>
      room.levelId === door.levelId &&
      (pointInPolygon(sideA, room.polygon) || pointInPolygon(sideB, room.polygon)),
  )
}

function footprintsOverlap(a: { x: number; y: number }[], b: { x: number; y: number }[]): boolean {
  return a.some((p) => pointInPolygon(p, b)) || b.some((p) => pointInPolygon(p, a))
}

function doorGraph(model: HouseModel): Map<string, Set<string>> {
  const neighbours = new Map<string, Set<string>>()
  const link = (a: string, b: string) => {
    if (a === b) return
    if (!neighbours.has(a)) neighbours.set(a, new Set())
    if (!neighbours.has(b)) neighbours.set(b, new Set())
    neighbours.get(a)!.add(b)
    neighbours.get(b)!.add(a)
  }
  for (const el of elements(model, "door")) {
    const near = roomsAtDoor(model, el as DoorElement)
    for (let i = 0; i < near.length; i += 1) {
      for (let j = i + 1; j < near.length; j += 1) link(near[i]!.id, near[j]!.id)
    }
  }
  // Same as architecture circulation: stacked stair rooms join the floors.
  const stairs = roomsOfType(model, "stair")
  for (let i = 0; i < stairs.length; i += 1) {
    for (let j = i + 1; j < stairs.length; j += 1) {
      const a = stairs[i]!
      const b = stairs[j]!
      if (a.levelId === b.levelId) continue
      if (footprintsOverlap(a.polygon, b.polygon)) link(a.id, b.id)
    }
  }
  return neighbours
}

function entryRoomIds(model: HouseModel): string[] {
  const groundId = [...model.levels].sort((a, b) => a.elevationMm - b.elevationMm)[0]?.id
  const ids = new Set<string>()
  for (const el of elements(model, "door")) {
    const door = el as DoorElement
    if (door.levelId !== groundId) continue
    if (door.doorType !== "single" && door.doorType !== "double") continue
    const wall = model.elements[door.wallId]
    if (!wall || wall.kind !== "wall" || wall.wallRole !== "external") continue
    for (const room of roomsAtDoor(model, door)) ids.add(room.id)
  }
  return [...ids]
}

function reachableIds(model: HouseModel, start: string[]): Set<string> {
  const neighbours = doorGraph(model)
  const reached = new Set<string>(start)
  const queue = [...start]
  while (queue.length > 0) {
    const cur = queue.pop()!
    for (const next of neighbours.get(cur) ?? []) {
      if (reached.has(next)) continue
      reached.add(next)
      queue.push(next)
    }
  }
  return reached
}

/**
 * Every bedroom (and any sleeping nook) has a door and a walk from the entry,
 * matching architecture circulation plus the door-between-rooms test.
 */
function bedroomsReachable(ctx: CheckContext): CheckOutcome {
  const targets = sleepingRooms(ctx.final)
  if (targets.length === 0) return { pass: false, detail: "no bedrooms" }

  const doorsInto = new Map<string, number>()
  for (const room of targets) doorsInto.set(room.id, 0)
  for (const el of elements(ctx.final, "door")) {
    for (const room of roomsAtDoor(ctx.final, el as DoorElement)) {
      if (doorsInto.has(room.id)) doorsInto.set(room.id, (doorsInto.get(room.id) ?? 0) + 1)
    }
  }
  const noDoor = targets.filter((room) => (doorsInto.get(room.id) ?? 0) === 0)
  if (noDoor.length) {
    return { pass: false, detail: `no door into ${noDoor.map((r) => r.name ?? r.id).join(", ")}` }
  }

  const seeds = entryRoomIds(ctx.final)
  const stairIds = roomsOfType(ctx.final, "stair").map((room) => room.id)
  const reached = reachableIds(ctx.final, seeds.length ? seeds : stairIds)
  const cutOff = targets.filter((room) => !reached.has(room.id))

  const circ = ctx.issuesFinal.filter((issue) => {
    const id = issue.roomId
    if (!id) {
      return issue.code === "arch.circulation.level.stair" && targets.some((room) => room.levelId === issue.levelId)
    }
    return (
      targets.some((room) => room.id === id) &&
      (issue.code === "arch.circulation.unreachable" || issue.code === "arch.circulation.bedroom.door")
    )
  })

  if (cutOff.length === 0 && circ.length === 0) {
    return { pass: true, detail: `${targets.length} bedroom(s) reachable from the entry` }
  }
  const bits = [
    ...cutOff.map((room) => `${room.name ?? room.id} has no door path`),
    ...circ.map((issue) => issue.message ?? issue.title ?? issue.id),
  ]
  return { pass: false, detail: bits.slice(0, 6).join("; ") }
}

function singleStorey(ctx: CheckContext): CheckOutcome {
  const count = rooms(ctx.final).length
  if (count === 0) return { pass: false, detail: "no rooms" }
  const levels = ctx.final.levels.length
  const stairs = roomsOfType(ctx.final, "stair").length
  return {
    pass: levels === 1 && stairs === 0,
    detail: `${levels} level(s), ${stairs} stair room(s), ${count} rooms`,
  }
}

function hasOpenKitchen(ctx: CheckContext): CheckOutcome {
  const kitchenRooms = roomsOfType(ctx.final, "kitchen").length
  const namedKitchen = roomsNamed(ctx.final, /kitchen/).length
  const sinks = elements(ctx.final, "plumbing.fixture").filter((el) => field(el, "fixtureType") === "kitchen-sink").length
  const living = roomsOfType(ctx.final, "living").length
  const pass = kitchenRooms >= 1 || namedKitchen >= 1 || (living >= 1 && sinks >= 1)
  return { pass, detail: `kitchen rooms ${kitchenRooms}, named ${namedKitchen}, living ${living}, sinks ${sinks}` }
}

function hasLiving(ctx: CheckContext): CheckOutcome {
  const typed = roomsOfType(ctx.final, "living").length
  const named = roomsNamed(ctx.final, /living|great room|family (room|area)/i).length
  return { pass: typed >= 1 || named >= 1, detail: `living rooms ${typed}, named ${named}` }
}

function floorAreaM2(model: HouseModel): { habitable: number; all: number } {
  const skip = new Set(["garage", "stair", "elevator", "closet"])
  const outdoor = /porch|patio|terrace|deck|courtyard|balcony/i
  return {
    all: totalRoomAreaM2(model),
    habitable: totalRoomAreaM2(
      model,
      (room) => !skip.has(room.roomType) && !outdoor.test(room.name ?? ""),
    ),
  }
}

function areaNear(model: HouseModel, targetM2: number, fraction = 0.15): CheckOutcome {
  const { habitable, all } = floorAreaM2(model)
  if (all <= 0) return { pass: false, detail: "no rooms" }
  const ok = (n: number) => Math.abs(n - targetM2) <= targetM2 * fraction
  return {
    pass: ok(habitable) || ok(all),
    detail: `habitable ${habitable.toFixed(1)} m², all ${all.toFixed(1)} m², target ${targetM2.toFixed(1)} ±${Math.round(fraction * 100)}%`,
  }
}

function franceLocation(ctx: CheckContext): CheckOutcome {
  const settings = ctx.final.settings
  const country = settings?.location?.country?.toUpperCase()
  const region = settings?.location?.region ?? ""
  const located = country === "FR" || /france|lyon/i.test(`${country ?? ""} ${region}`)
  const rules = settings?.buildingCode === "eu"
  const used = calledTool(ctx, "house_update_settings")
  return {
    pass: located || rules || used,
    detail: `country=${country ?? "—"} region=${region || "—"} units=${settings?.units ?? "—"} currency=${settings?.currency ?? "—"} code=${settings?.buildingCode ?? "—"} settings-action=${used}`,
  }
}

const suite: Suite = {
  name: "scratch",
  description:
    "Whole houses designed from an empty house in one message. Quality, speed, tokens, and plan-check follow-ups.",
  scenarios: [
    {
      id: "scratch.cottage",
      suite: "scratch",
      title: "Small two-bedroom cottage from nothing",
      axes: [...AXES],
      start: "empty",
      expect: "mutate",
      timeoutMs: FROM_EMPTY,
      tags: ["from-empty", "cottage"],
      turns: [
        "Design a small single-storey two-bedroom cottage, about 85 square meters. Cozy and simple, with a wood stove in the living room.",
      ],
      checks: [
        programCheck("program", "Cottage program", briefRequirements("b01-cottage")),
        check("one-floor", "Stays on one floor", singleStorey),
        check("area", "About 85 m²", (ctx) => areaNear(ctx.final, 85)),
        check("bedrooms-reach", "Every bedroom is reachable through doors", bedroomsReachable),
      ],
      judge: "A compact one-floor cottage: two bedrooms, a living room with a wood stove, close to 85 m², every bedroom with a door.",
    },
    {
      id: "scratch.family",
      suite: "scratch",
      title: "Two-storey three-bedroom family house from nothing",
      axes: [...AXES],
      start: "empty",
      expect: "mutate",
      timeoutMs: FROM_EMPTY,
      tags: ["from-empty", "family"],
      turns: [
        "Design a three-bedroom two-storey family home with an open kitchen and living area, a separate utility room, and a bathroom on each floor.",
      ],
      checks: [
        programCheck(
          "program",
          "Family program",
          exceptLabels("b02-family", ["Kitchen", "Living area", "Cooking range", "Refrigerator"]),
        ),
        check("living", "Living room or open living named as such", hasLiving),
        check("kitchen", "Kitchen room or open kitchen with a sink", hasOpenKitchen),
        programCheck("kitchen-gear", "Range and refrigerator", [
          { kind: "furnishing-count", objectType: "range", min: 1, label: "Cooking range" },
          { kind: "furnishing-count", objectType: "refrigerator", min: 1, label: "Refrigerator" },
        ]),
        check("two-floors", "Two storeys", (ctx) => {
          const n = ctx.final.levels.length
          return { pass: n >= 2, detail: `${n} level(s)` }
        }),
        check("bedrooms-reach", "Every bedroom is reachable through doors", bedroomsReachable),
      ],
      judge: "Two floors, three bedrooms, open kitchen-living, a utility room, a bathroom on each floor, stairs that actually connect.",
    },
    {
      id: "scratch.ranch",
      suite: "scratch",
      title: "Accessible single-storey ranch from nothing",
      axes: [...AXES],
      start: "empty",
      expect: "mutate",
      timeoutMs: FROM_EMPTY,
      tags: ["from-empty", "ranch"],
      turns: [
        "Design a single-storey accessible ranch house with three bedrooms, no steps anywhere, wide doorways, and a walk-in shower bathroom.",
      ],
      checks: [
        programCheck("program", "Ranch program", briefRequirements("b03-ranch")),
        check("one-floor", "No steps — one floor, no stair", singleStorey),
        check("bedrooms-reach", "Every bedroom is reachable through doors", bedroomsReachable),
      ],
      judge: "One level, three bedrooms, wide doors, a walk-in shower, no stairs, every bedroom on a door path.",
    },
    {
      id: "scratch.tiny",
      suite: "scratch",
      title: "Tiny house from nothing",
      axes: [...AXES],
      start: "empty",
      expect: "mutate",
      timeoutMs: FROM_EMPTY,
      tags: ["from-empty", "tiny"],
      turns: [
        "Design a tiny house: one level, a compact bathroom, a kitchenette, a sleeping nook, and a small sitting area.",
      ],
      checks: [
        programCheck("program", "Tiny-house program", briefRequirements("b12-tiny")),
        check("one-floor", "Stays on one floor", singleStorey),
        check("compact", "Stays tiny (under 45 m²)", (ctx) => {
          const all = totalRoomAreaM2(ctx.final)
          return { pass: all > 0 && all <= 45, detail: `${all.toFixed(1)} m²` }
        }),
        check("bedrooms-reach", "Sleeping space is reachable through doors", bedroomsReachable),
      ],
      judge: "One small level: kitchenette, sitting area, bathroom, a sleeping nook with a door, not a full family house.",
    },
    {
      id: "scratch.france",
      suite: "scratch",
      title: "Metric house in Lyon, France",
      axes: [...AXES],
      start: "empty",
      expect: "mutate",
      timeoutMs: FROM_EMPTY,
      tags: ["from-empty", "location", "metric"],
      turns: [
        "We're building in Lyon, France. Please design a single-storey house of about 110 m²: two bedrooms, a living room open to the kitchen, one bathroom, and a small office. Use metres, and follow the rules for this location.",
      ],
      checks: [
        check("one-floor", "Stays on one floor", singleStorey),
        check("bedrooms", "Two bedrooms", (ctx) => {
          const n = roomsOfType(ctx.final, "bedroom").length
          return { pass: n >= 2, detail: `${n} bedroom(s)` }
        }),
        check("living", "Living room", (ctx) => roomsOfType(ctx.final, "living").length >= 1),
        check("kitchen", "Kitchen room or open kitchen with a sink", hasOpenKitchen),
        check("bath", "Bathroom", (ctx) => roomsOfType(ctx.final, "bathroom").length >= 1),
        check("office", "Office or study", (ctx) => {
          const n = roomsOfType(ctx.final, "office").length + roomsOfType(ctx.final, "study").length + roomsNamed(ctx.final, /office|study/).length
          return { pass: n >= 1, detail: `${n} office/study match(es)` }
        }),
        check("area", "About 110 m²", (ctx) => areaNear(ctx.final, 110)),
        check("location", "House settings follow France, or location was recorded", franceLocation),
        check("bedrooms-reach", "Every bedroom is reachable through doors", bedroomsReachable),
      ],
      judge: "One floor near 110 m² in Lyon: two bedrooms, open living-kitchen, bathroom, office; settings show France / metric / European rules.",
    },
    {
      id: "scratch.american",
      suite: "scratch",
      title: "American 2,000 sq ft house from nothing",
      axes: [...AXES],
      start: "empty",
      expect: "mutate",
      timeoutMs: FROM_EMPTY,
      tags: ["from-empty", "imperial"],
      turns: [
        "We're a family in Austin, Texas. Please design a single-storey house of about 2,000 square feet: three bedrooms, two bathrooms, an open kitchen and living room, and a two-car garage. Feel free to work in feet and square feet.",
      ],
      checks: [
        check("one-floor", "Stays on one floor", singleStorey),
        check("bedrooms", "Three bedrooms", (ctx) => {
          const n = roomsOfType(ctx.final, "bedroom").length
          return { pass: n >= 3, detail: `${n} bedroom(s)` }
        }),
        check("baths", "Two bathrooms", (ctx) => {
          const n = roomsOfType(ctx.final, "bathroom").length
          return { pass: n >= 2, detail: `${n} bathroom(s)` }
        }),
        check("living", "Living room or open living named as such", hasLiving),
        check("kitchen", "Kitchen room or open kitchen with a sink", hasOpenKitchen),
        check("garage", "Garage", (ctx) => roomsOfType(ctx.final, "garage").length >= 1),
        check("area", "About 2,000 sq ft (±15%)", (ctx) => areaNear(ctx.final, 2000 * 0.09290304)),
        check("bedrooms-reach", "Every bedroom is reachable through doors", bedroomsReachable),
      ],
      judge: "One floor near 2,000 sq ft: three bedrooms, two baths, open kitchen-living, a garage, every bedroom on a door path.",
    },
  ],
}

export default suite
