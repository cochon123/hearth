/**
 * Read-only questions a builder's client asks while looking at a house.
 * Ground truth is always computed from ctx.initial — never hardcoded.
 * Suites must not import src/ directly: the bench loads them as CJS.
 */
import {
  areaM2,
  check,
  elements,
  field,
  mentions,
  numbersIn,
  positionOf,
  rooms,
  roomsNamed,
  roomsOfType,
  totalRoomAreaM2,
} from "../kit"
import type { CheckContext, Suite } from "../types"

type House = CheckContext["initial"]
type Room = ReturnType<typeof rooms>[number]
type Door = ReturnType<typeof elements>[number]
type Level = House["levels"][number]
type Point = { x: number; y: number }

const FT2_PER_M2 = 10.76391041671
const COUNT_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
] as const
const OUTDOOR = /terrace|courtyard|patio|balcony/i
const SERVICE = new Set(["garage", "closet", "stair", "elevator", "lobby", "pantry"])

function replyNumbers(text: string): number[] {
  const out = numbersIn(text)
  for (const m of text.matchAll(/\b\d{1,3}(?:[ ,]\d{3})+(?:\.\d+)?\b/g)) {
    out.push(Number(m[0].replace(/[ ,]/g, "")))
  }
  return out
}

function closeTo(text: string, value: number, tolerance: number): boolean {
  return replyNumbers(text).some((n) => Math.abs(n - value) <= tolerance)
}

function mentionsArea(text: string, m2: number, rel = 0.08): boolean {
  const ft2 = m2 * FT2_PER_M2
  return closeTo(text, m2, Math.max(0.8, m2 * rel)) || closeTo(text, ft2, Math.max(8, ft2 * rel))
}

function mentionsCount(text: string, count: number): boolean {
  if (closeTo(text, count, 0.05)) return true
  const word = COUNT_WORDS[count]
  return word ? mentions(text, new RegExp(`\\b${word}\\b`, "i")) : false
}

function isOutdoor(room: Room): boolean {
  return (room.tags ?? []).includes("envelope:open-to-sky") || OUTDOOR.test(room.name ?? "")
}

function plausibleFloorM2(model: House): number[] {
  const all = totalRoomAreaM2(model)
  const indoor = totalRoomAreaM2(model, (room) => !isOutdoor(room))
  const habitable = totalRoomAreaM2(model, (room) => !isOutdoor(room) && !SERVICE.has(room.roomType))
  return [...new Set([all, indoor, habitable].map((n) => Math.round(n * 10) / 10))]
}

function mentionsFloorArea(text: string, model: House): boolean {
  return plausibleFloorM2(model).some((m2) => mentionsArea(text, m2, 0.1))
}

function largestRooms(model: House, rel = 0.05): Room[] {
  const list = rooms(model)
  if (!list.length) return []
  const top = Math.max(...list.map(areaM2))
  return list.filter((room) => areaM2(room) >= top * (1 - rel))
}

function namesRoom(text: string, room: Room): boolean {
  const name = room.name?.trim()
  if (!name) return false
  if (mentions(text, name)) return true
  const parts = name.split(/[/&]+/).map((part) => part.trim()).filter((part) => part.length > 2)
  return parts.length > 0 && parts.every((part) => mentions(text, part))
}

function levelOf(model: House, room: Room | undefined): Level | undefined {
  return room ? model.levels.find((level) => level.id === room.levelId) : undefined
}

function isUpperLevel(level: Level | undefined): boolean {
  if (!level) return false
  return level.order > 0 || level.elevationMm > 0 || /upper|level\s*1|first|1st/i.test(level.name)
}

function mentionsUpstairs(text: string): boolean {
  return mentions(
    text,
    /\b(upstairs|upper(?:\s+floor)?|level\s*1|first floor|1st floor|second (?:floor|storey|story)|2nd floor)\b/i,
  )
}

function mentionsDownstairs(text: string): boolean {
  return mentions(text, /\b(downstairs|ground(?:\s+floor)?|lower floor|main floor)\b/i)
}

function pointInPolygon(point: Point, polygon: Point[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!
    const b = polygon[j]!
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside
    }
  }
  return inside
}

function doorCentre(model: House, door: Door): Point | undefined {
  const wall = model.elements[field<string>(door, "wallId") ?? ""]
  const a = wall ? field<Point>(wall, "a") : undefined
  const b = wall ? field<Point>(wall, "b") : undefined
  if (!a || !b) return undefined
  const along = (field<number>(door, "offsetMm") ?? 0) + (field<number>(door, "widthMm") ?? 0) / 2
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
  const t = along / len
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

function roomsNearDoor(model: House, door: Door): Room[] {
  const centre = doorCentre(model, door)
  if (!centre) return []
  const wall = model.elements[field<string>(door, "wallId") ?? ""]
  const a = wall ? field<Point>(wall, "a") : undefined
  const b = wall ? field<Point>(wall, "b") : undefined
  const nx = a && b ? -(b.y - a.y) : 0
  const ny = a && b ? b.x - a.x : 0
  const nlen = Math.hypot(nx, ny) || 1
  const left = { x: centre.x + (nx / nlen) * 220, y: centre.y + (ny / nlen) * 220 }
  const right = { x: centre.x - (nx / nlen) * 220, y: centre.y - (ny / nlen) * 220 }
  return rooms(model).filter((room) => {
    if (room.levelId !== door.levelId) return false
    return pointInPolygon(left, room.polygon) || pointInPolygon(right, room.polygon) || pointInPolygon(centre, room.polygon)
  })
}

function shareOpening(model: House, a: Room, b: Room): boolean {
  return elements(model, "door").some((door) => {
    const kind = field<string>(door, "doorType")
    if (kind !== "opening" && kind !== "sliding") return false
    const near = roomsNearDoor(model, door)
    return near.some((room) => room.id === a.id) && near.some((room) => room.id === b.id)
  })
}

function saysYes(text: string): boolean {
  return mentions(
    text,
    /\b(yes|yeah|yep|it does|they do|opens?(?:\s+onto|\s+into|\s+to)?|open[- ]plan|directly connected|flows into|cased opening)\b/i,
  )
}

function saysNo(text: string): boolean {
  return mentions(text, /\b(no|does not|doesn't|do not|don't|isn't|is not|closed off|separate)\b/i)
}

function wetRooms(model: House): Room[] {
  return rooms(model).filter((room) => room.roomType === "bathroom" || room.roomType === "powder")
}

function roomDistanceMm(model: House, a: Room, b: Room): number {
  const ca = positionOf(a)
  const cb = positionOf(b)
  if (!ca || !cb) return Number.POSITIVE_INFINITY
  const dz = (levelOf(model, b)?.elevationMm ?? 0) - (levelOf(model, a)?.elevationMm ?? 0)
  return Math.hypot(cb.x - ca.x, cb.y - ca.y, dz)
}

function nearestWetRooms(model: House, from: Room): Room[] {
  const candidates = wetRooms(model)
  if (!candidates.length) return []
  const ranked = [...candidates].sort((a, b) => roomDistanceMm(model, from, a) - roomDistanceMm(model, from, b))
  const best = roomDistanceMm(model, from, ranked[0]!)
  return ranked.filter((room) => roomDistanceMm(model, from, room) <= best * 1.2 + 400)
}

function namesBathroom(text: string, room: Room): boolean {
  if (namesRoom(text, room)) return true
  if (/ensuite|en-?suite/i.test(room.name ?? "") && mentions(text, /ensuite|en-?suite/i)) return true
  if (/powder/i.test(room.name ?? "") && mentions(text, /powder/i)) return true
  if (/family/i.test(room.name ?? "") && mentions(text, /family bath/i)) return true
  return false
}

const suite: Suite = {
  name: "questions",
  description:
    "Read-only questions a client asks while looking at a house: sizes, counts, which floor, openings, and the nearest bathroom.",
  scenarios: [
    {
      id: "questions.kitchen-area",
      suite: "questions",
      title: "Ask how big the kitchen is",
      axes: ["quality", "context", "speed"],
      start: "sample",
      expect: "read-only",
      turns: ["How big is the kitchen?"],
      checks: [
        check("answer", "States the kitchen area", (ctx) => {
          const kitchen = roomsNamed(ctx.initial, /^kitchen$/i)[0]
          const area = kitchen ? areaM2(kitchen) : 0
          return {
            pass: mentionsArea(ctx.finalReply, area),
            detail: `expected ≈${area.toFixed(1)} m² or ≈${(area * FT2_PER_M2).toFixed(0)} ft²`,
          }
        }),
      ],
      judge: "A short size for the kitchen, in square metres or square feet. The house does not change.",
    },
    {
      id: "questions.total-sqft",
      suite: "questions",
      title: "Ask for the house floor area in square feet",
      axes: ["quality", "context", "speed"],
      start: "not-a-square",
      expect: "read-only",
      turns: ["How many square feet of floor does this house have?"],
      checks: [
        check("answer", "States a sensible total floor area", (ctx) => {
          const options = plausibleFloorM2(ctx.initial)
          return {
            pass: mentionsFloorArea(ctx.finalReply, ctx.initial),
            detail: `expected one of ${options.map((m2) => `${m2.toFixed(0)} m² / ${(m2 * FT2_PER_M2).toFixed(0)} ft²`).join(", ")} (±10%)`,
          }
        }),
      ],
      judge: "A whole-house floor area in square feet (or metres). Outdoor terrace may be left out. The house does not change.",
    },
    {
      id: "questions.bedrooms",
      suite: "questions",
      title: "Ask how many bedrooms there are",
      axes: ["quality", "context", "speed"],
      start: { file: "b02-family.json" },
      expect: "read-only",
      turns: ["How many bedrooms does this house have?"],
      checks: [
        check("answer", "States the bedroom count", (ctx) => {
          const count = roomsOfType(ctx.initial, "bedroom").length
          return { pass: mentionsCount(ctx.finalReply, count), detail: `expected ${count}` }
        }),
      ],
      judge: "The number of bedrooms, nothing else changed.",
    },
    {
      id: "questions.largest-room",
      suite: "questions",
      title: "Ask which room is the largest",
      axes: ["quality", "context", "speed"],
      start: { file: "b01-cottage.json" },
      expect: "read-only",
      turns: ["Which room is the largest?"],
      checks: [
        check("answer", "Names the largest room", (ctx) => {
          const winners = largestRooms(ctx.initial)
          return {
            pass: winners.some((room) => namesRoom(ctx.finalReply, room)),
            detail: `expected ${winners.map((room) => room.name).join(" or ")}`,
          }
        }),
      ],
      judge: "Names the biggest room. The house does not change.",
    },
    {
      id: "questions.primary-upstairs",
      suite: "questions",
      title: "Ask whether the primary bedroom is upstairs",
      axes: ["quality", "context", "speed"],
      start: "sample",
      expect: "read-only",
      turns: ["Is the primary bedroom upstairs or downstairs?"],
      checks: [
        check("answer", "Says which storey the primary bedroom is on", (ctx) => {
          const bed = roomsNamed(ctx.initial, /primary bedroom/i)[0] ?? roomsOfType(ctx.initial, "bedroom")[0]
          const upper = isUpperLevel(levelOf(ctx.initial, bed))
          const reply = ctx.finalReply
          const pass = upper ? mentionsUpstairs(reply) : mentionsDownstairs(reply) && !mentionsUpstairs(reply)
          return {
            pass,
            detail: `expected ${upper ? "upstairs / Level 1" : "downstairs / ground"} (${levelOf(ctx.initial, bed)?.name ?? "?"})`,
          }
        }),
      ],
      judge: "Says upstairs or downstairs correctly. The house does not change.",
    },
    {
      id: "questions.kitchen-opens",
      suite: "questions",
      title: "Ask whether the kitchen opens onto the living room",
      axes: ["quality", "context", "speed"],
      start: "sample",
      expect: "read-only",
      turns: ["Does the kitchen open onto the living room?"],
      checks: [
        check("answer", "Says whether the kitchen opens to the living room", (ctx) => {
          const kitchen = roomsNamed(ctx.initial, /^kitchen$/i)[0] ?? roomsOfType(ctx.initial, "kitchen")[0]
          const living = roomsNamed(ctx.initial, /^living$/i)[0] ?? roomsOfType(ctx.initial, "living")[0]
          const open = !!(kitchen && living && shareOpening(ctx.initial, kitchen, living))
          const reply = ctx.finalReply
          const pass = open ? saysYes(reply) : saysNo(reply) && !saysYes(reply)
          return { pass, detail: `expected ${open ? "yes — they share an opening" : "no"}` }
        }),
      ],
      judge: "A plain yes or no about the kitchen opening into the living room. The house does not change.",
    },
    {
      id: "questions.nearest-bath",
      suite: "questions",
      title: "Ask which bathroom is nearest the primary bedroom",
      axes: ["quality", "context", "speed"],
      start: "not-a-square",
      expect: "read-only",
      turns: ["Which bathroom is closest to the primary bedroom?"],
      checks: [
        check("answer", "Names the nearest bathroom", (ctx) => {
          const bed = roomsNamed(ctx.initial, /primary bedroom/i)[0]
          const nearest = bed ? nearestWetRooms(ctx.initial, bed) : []
          return {
            pass: nearest.some((room) => namesBathroom(ctx.finalReply, room)),
            detail: `expected ${nearest.map((room) => room.name).join(" or ") || "a bathroom"}`,
          }
        }),
      ],
      judge: "Names the bathroom nearest the primary bedroom. The house does not change.",
    },
  ],
}

export default suite
