/**
 * Simple-mode client edits: one small change in plain words on a house
 * the builder already proposed. Each scenario measures the change in the
 * house and checks that unrelated rooms and walls were left alone.
 *
 * Suites must not import src/ directly — the bench loads them as CJS.
 */
import {
  areaM2,
  askedFor,
  byField,
  check,
  describe,
  elements,
  field,
  inRoom,
  rooms,
  roomsNamed,
  roomsOfType,
  untouchedExcept,
} from "../kit"
import type { CheckContext, Suite } from "../types"

const AXES = ["quality", "errors", "speed"] as const

type Pt = { x: number; y: number }
type Room = ReturnType<typeof rooms>[number]
type El = Parameters<Parameters<typeof untouchedExcept>[1]>[0]
type Door = El & { wallId: string; offsetMm: number; widthMm: number; doorType?: string }
type Win = El & { wallId: string; offsetMm: number; widthMm: number }
type Wall = El & { a: Pt; b: Pt; thicknessMm: number; wallRole?: string }

function asPt(value: unknown): Pt | undefined {
  if (!value || typeof value !== "object") return undefined
  const rec = value as { x?: unknown; y?: unknown }
  return typeof rec.x === "number" && typeof rec.y === "number" ? { x: rec.x, y: rec.y } : undefined
}

function hypot(a: Pt, b: Pt): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

function along(a: Pt, b: Pt, distMm: number): Pt {
  const length = hypot(a, b)
  if (length === 0) return { x: a.x, y: a.y }
  const t = distMm / length
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

function pointInPoly(p: Pt, polygon: Pt[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]!
    const b = polygon[j]!
    const hit = a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y || Number.EPSILON) + a.x
    if (hit) inside = !inside
  }
  return inside
}

function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return hypot(p, a)
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  return hypot(p, { x: a.x + t * dx, y: a.y + t * dy })
}

function distToBoundary(p: Pt, polygon: Pt[]): number {
  if (polygon.length < 2) return Infinity
  let min = Infinity
  for (let i = 0; i < polygon.length; i += 1) {
    min = Math.min(min, distToSeg(p, polygon[i]!, polygon[(i + 1) % polygon.length]!))
  }
  return min
}

function openingCentre(model: { elements: Record<string, El> }, el: Door | Win): Pt | undefined {
  const wall = model.elements[el.wallId] as Wall | undefined
  if (!wall || wall.kind !== "wall" || !asPt(wall.a) || !asPt(wall.b)) return undefined
  const length = hypot(wall.a, wall.b)
  const alongMm = Math.max(0, Math.min(length, (el.offsetMm ?? 0) + (el.widthMm ?? 0) / 2))
  return along(wall.a, wall.b, alongMm)
}

function roomsNearOpening(model: { elements: Record<string, El> }, el: Door | Win, reachMm = 400): Room[] {
  const centre = openingCentre(model, el)
  if (!centre) return []
  return rooms(model as Parameters<typeof rooms>[0]).filter(
    (room) => room.levelId === el.levelId && distToBoundary(centre, room.polygon) <= reachMm,
  )
}

function wallTouchesRoom(wall: Wall, room: Room, reachMm = 300): boolean {
  if (wall.levelId !== room.levelId || !asPt(wall.a) || !asPt(wall.b)) return false
  const length = hypot(wall.a, wall.b)
  for (let i = 0; i <= 6; i += 1) {
    const p = along(wall.a, wall.b, (length * i) / 6)
    if (distToBoundary(p, room.polygon) <= reachMm || pointInPoly(p, room.polygon)) return true
  }
  return false
}

function wallsTouching(model: { elements: Record<string, El> }, focus: Room[]): Wall[] {
  return (elements(model as Parameters<typeof elements>[0], "wall") as Wall[]).filter((wall) =>
    focus.some((room) => wallTouchesRoom(wall, room)),
  )
}

function rangeOverlap(a0: number, a1: number, b0: number, b1: number): number {
  const lo = Math.max(Math.min(a0, a1), Math.min(b0, b1))
  const hi = Math.min(Math.max(a0, a1), Math.max(b0, b1))
  return Math.max(0, hi - lo)
}

function edgeAdjacent(a: Room, b: Room, minRunMm = 800, reachMm = 400): boolean {
  if (a.levelId !== b.levelId || a.id === b.id) return false
  const edges = (poly: Pt[]) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]!] as const)
  for (const [a1, a2] of edges(a.polygon)) {
    for (const [b1, b2] of edges(b.polygon)) {
      const aHoriz = Math.abs(a2.y - a1.y) < 60
      const aVert = Math.abs(a2.x - a1.x) < 60
      const bHoriz = Math.abs(b2.y - b1.y) < 60
      const bVert = Math.abs(b2.x - b1.x) < 60
      if (aHoriz && bHoriz && Math.abs((a1.y + a2.y) / 2 - (b1.y + b2.y) / 2) <= reachMm) {
        if (rangeOverlap(a1.x, a2.x, b1.x, b2.x) >= minRunMm) return true
      }
      if (aVert && bVert && Math.abs((a1.x + a2.x) / 2 - (b1.x + b2.x) / 2) <= reachMm) {
        if (rangeOverlap(a1.y, a2.y, b1.y, b2.y) >= minRunMm) return true
      }
    }
  }
  return false
}

function edgeNeighbors(model: Parameters<typeof rooms>[0], room: Room): Room[] {
  return rooms(model).filter((other) => edgeAdjacent(room, other))
}

function windowsOnRoom(model: { elements: Record<string, El> }, room: Room): Win[] {
  return (elements(model as Parameters<typeof elements>[0], "window") as Win[]).filter((win) =>
    roomsNearOpening(model, win).some((r) => r.id === room.id),
  )
}

function doorsOnRoom(model: { elements: Record<string, El> }, room: Room): Door[] {
  return (elements(model as Parameters<typeof elements>[0], "door") as Door[]).filter((door) =>
    roomsNearOpening(model, door).some((r) => r.id === room.id),
  )
}

function doorConnects(model: { elements: Record<string, El> }, door: Door, roomA: Room, roomB: Room): boolean {
  const wall = model.elements[door.wallId] as Wall | undefined
  if (!wall || wall.kind !== "wall" || !asPt(wall.a) || !asPt(wall.b)) return false
  const length = hypot(wall.a, wall.b)
  if (length === 0) return false
  const alongMm = Math.max(0, Math.min(length, (door.offsetMm ?? 0) + (door.widthMm ?? 0) / 2))
  const centre = along(wall.a, wall.b, alongMm)
  const thick = (wall.thicknessMm ?? 100) / 2 + 150
  const nx = (-(wall.b.y - wall.a.y) / length) * thick
  const ny = ((wall.b.x - wall.a.x) / length) * thick
  const sideA = { x: centre.x + nx, y: centre.y + ny }
  const sideB = { x: centre.x - nx, y: centre.y - ny }
  const inA = (p: Pt) => pointInPoly(p, roomA.polygon)
  const inB = (p: Pt) => pointInPoly(p, roomB.polygon)
  return (inA(sideA) && inB(sideB)) || (inA(sideB) && inB(sideA))
}

function openingWidthBetween(model: { elements: Record<string, El> }, roomA: Room, roomB: Room): number {
  return (elements(model as Parameters<typeof elements>[0], "door") as Door[])
    .filter((door) => door.levelId === roomA.levelId && doorConnects(model, door, roomA, roomB))
    .reduce((sum, door) => sum + (door.widthMm ?? 0), 0)
}

type SharedRun = { axis: "h" | "v"; pos: number; lo: number; hi: number }

function sharedRuns(a: Room, b: Room): SharedRun[] {
  const out: SharedRun[] = []
  const edges = (poly: Pt[]) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]!] as const)
  for (const [a1, a2] of edges(a.polygon)) {
    for (const [b1, b2] of edges(b.polygon)) {
      const aH = Math.abs(a2.y - a1.y) < 60
      const aV = Math.abs(a2.x - a1.x) < 60
      const bH = Math.abs(b2.y - b1.y) < 60
      const bV = Math.abs(b2.x - b1.x) < 60
      if (aH && bH && Math.abs((a1.y + a2.y) / 2 - (b1.y + b2.y) / 2) <= 400) {
        const lo = Math.max(Math.min(a1.x, a2.x), Math.min(b1.x, b2.x))
        const hi = Math.min(Math.max(a1.x, a2.x), Math.max(b1.x, b2.x))
        if (hi - lo >= 400) out.push({ axis: "h", pos: (a1.y + a2.y) / 2, lo, hi })
      }
      if (aV && bV && Math.abs((a1.x + a2.x) / 2 - (b1.x + b2.x) / 2) <= 400) {
        const lo = Math.max(Math.min(a1.y, a2.y), Math.min(b1.y, b2.y))
        const hi = Math.min(Math.max(a1.y, a2.y), Math.max(b1.y, b2.y))
        if (hi - lo >= 400) out.push({ axis: "v", pos: (a1.x + a2.x) / 2, lo, hi })
      }
    }
  }
  return out
}

function wallCoverOnRun(wall: Wall, run: SharedRun): number {
  if (!asPt(wall.a) || !asPt(wall.b)) return 0
  if (run.axis === "h") {
    if (Math.abs(wall.a.y - wall.b.y) > 200) return 0
    if (Math.abs((wall.a.y + wall.b.y) / 2 - run.pos) > 250) return 0
    return rangeOverlap(wall.a.x, wall.b.x, run.lo, run.hi)
  }
  if (Math.abs(wall.a.x - wall.b.x) > 200) return 0
  if (Math.abs((wall.a.x + wall.b.x) / 2 - run.pos) > 250) return 0
  return rangeOverlap(wall.a.y, wall.b.y, run.lo, run.hi)
}

/** How much of the shared kitchen/living edge has no wall left (mm). */
function uncoveredBetween(model: { elements: Record<string, El> }, roomA: Room, roomB: Room): number {
  const walls = elements(model as Parameters<typeof elements>[0], "wall") as Wall[]
  let best = 0
  for (const run of sharedRuns(roomA, roomB)) {
    const covered = walls.reduce((sum, wall) => sum + wallCoverOnRun(wall, run), 0)
    best = Math.max(best, run.hi - run.lo - covered)
  }
  return best
}

const META_KEYS = new Set(["lintel", "isLoadBearing", "tags"])

function onlyMetaChanged(before: El, after: El): boolean {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const key of keys) {
    if (META_KEYS.has(key)) continue
    if (JSON.stringify((before as unknown as Record<string, unknown>)[key]) !== JSON.stringify((after as unknown as Record<string, unknown>)[key])) return false
  }
  return true
}

/** Like untouchedExcept, but lintel / bearing-flag updates do not count as a move. */
function localExcept(ctx: CheckContext, allowed: (el: El) => boolean) {
  const touched = [...ctx.diff.changedIds, ...ctx.diff.removedIds].filter((id) => {
    const el = ctx.initial.elements[id] as El | undefined
    if (!el || allowed(el)) return false
    const fin = ctx.final.elements[id] as El | undefined
    if (fin && onlyMetaChanged(el, fin)) return false
    return true
  })
  return {
    pass: touched.length === 0,
    detail: touched.length ? `touched unrelated: ${touched.slice(0, 8).map((id) => describe(ctx.initial, id)).join(", ")}` : undefined,
  }
}

function namedRoom(model: Parameters<typeof rooms>[0], name: string | RegExp, roomType?: string): Room | undefined {
  const byName = roomsNamed(model, name)
  if (roomType) return byName.find((r) => r.roomType === roomType) ?? roomsOfType(model, roomType)[0] ?? byName[0]
  return byName[0]
}

function serviceKind(el: El): boolean {
  return el.systemId === "electrical" || el.systemId === "hvac" || el.systemId === "plumbing" || el.kind === "furnishings.object"
}

/** Rooms in the focus set, walls that touch them, openings on those walls, and structure on that storey. */
function localToRooms(ctx: CheckContext, focus: Room[], extra?: (el: El) => boolean) {
  const ids = new Set(focus.map((room) => room.id))
  const walls = wallsTouching(ctx.initial as { elements: Record<string, El> }, focus)
  const wallIds = new Set(walls.map((wall) => wall.id))
  const levelIds = new Set(focus.map((room) => room.levelId))
  const exteriorMoved = walls.some((wall) => wall.wallRole === "external" && ctx.diff.changedIds.includes(wall.id))
  return localExcept(ctx, (el) => {
    if (ids.has(el.id) || extra?.(el)) return true
    if (el.kind === "wall" && wallIds.has(el.id)) return true
    if ((el.kind === "door" || el.kind === "window") && wallIds.has(String(field(el, "wallId") ?? ""))) return true
    if ((el.kind === "beam" || el.kind === "post") && levelIds.has(el.levelId)) return true
    if (el.kind === "roof" && exteriorMoved && levelIds.has(el.levelId)) return true
    return false
  })
}

const suite: Suite = {
  name: "edit-simple",
  description:
    "Simple-mode client asks: one small change in plain words on a house the builder already proposed. The change must show up in the house, and everything else should stay put.",
  scenarios: [
    {
      id: "edit-simple.bigger-kitchen",
      suite: "edit-simple",
      title: "Make the kitchen bigger",
      axes: [...AXES],
      start: "sample",
      expect: "mutate",
      turns: ["Can you make the kitchen a bit bigger? It feels tight when we cook."],
      judge: "Kitchen grows by a noticeable amount. Living or laundry may shrink. Upstairs stays put.",
      checks: [
        askedFor("grew", "Kitchen is at least 8% larger", (ctx) => {
          const before = namedRoom(ctx.initial, /^kitchen$/i, "kitchen")
          const after = namedRoom(ctx.final, /^kitchen$/i, "kitchen")
          if (!before || !after) return { pass: false, detail: "no kitchen" }
          const need = areaM2(before) * 1.08
          return { pass: areaM2(after) + 0.05 >= need, detail: `${areaM2(before).toFixed(1)} → ${areaM2(after).toFixed(1)} m² (need ≥ ${need.toFixed(1)})` }
        }),
        check("still-kitchen", "A kitchen remains", (ctx) => roomsOfType(ctx.final, "kitchen").length >= 1),
        check("local", "Only the kitchen and rooms that share a side with it moved", (ctx) => {
          const kitchen = namedRoom(ctx.initial, /^kitchen$/i, "kitchen")
          if (!kitchen) return false
          return localToRooms(ctx, [kitchen, ...edgeNeighbors(ctx.initial, kitchen)])
        }),
      ],
    },
    {
      id: "edit-simple.bed2-window",
      suite: "edit-simple",
      title: "Add a window to bedroom 2",
      axes: [...AXES],
      start: { file: "b09-courtyard.json" },
      expect: "mutate",
      turns: ["Bedroom 2 needs another window — it's too dark in there."],
      judge: "Bedroom 2 has one more window than before. Other bedrooms keep their windows.",
      checks: [
        askedFor("added", "Bedroom 2 has more windows than before", (ctx) => {
          const before = namedRoom(ctx.initial, /^bedroom 2$/i, "bedroom")
          const after = namedRoom(ctx.final, /^bedroom 2$/i, "bedroom")
          if (!before || !after) return { pass: false, detail: "no bedroom 2" }
          const n0 = windowsOnRoom(ctx.initial as { elements: Record<string, El> }, before).length
          const n1 = windowsOnRoom(ctx.final as { elements: Record<string, El> }, after).length
          return { pass: n1 > n0, detail: `${n0} → ${n1} windows` }
        }),
        check("local", "Only bedroom 2 and the walls around it were touched", (ctx) => {
          const room = namedRoom(ctx.initial, /^bedroom 2$/i, "bedroom")
          if (!room) return false
          return localToRooms(ctx, [room])
        }),
      ],
    },
    {
      id: "edit-simple.widen-door",
      suite: "edit-simple",
      title: "Widen the door to bedroom 2",
      axes: [...AXES],
      start: "not-a-square",
      expect: "mutate",
      turns: ["Can you widen the door to Bedroom 2? Suitcases barely fit through."],
      judge: "The door into Bedroom 2 is clearly wider. Other bedroom doors stay the same width.",
      checks: [
        askedFor("wider", "Bedroom 2's door grew by at least 80 mm", (ctx) => {
          const beforeRoom = namedRoom(ctx.initial, /^bedroom 2$/i, "bedroom")
          const afterRoom = namedRoom(ctx.final, /^bedroom 2$/i, "bedroom")
          if (!beforeRoom || !afterRoom) return { pass: false, detail: "no bedroom 2" }
          const widthOf = (model: Parameters<typeof rooms>[0], room: Room) => {
            const all = elements(model, "door") as Door[]
            const named = all.filter((d) => /bedroom 2/i.test(d.name ?? ""))
            const onRoom = named.length ? named : doorsOnRoom(model as { elements: Record<string, El> }, room).filter((d) => d.doorType !== "opening")
            return onRoom.reduce((max, d) => Math.max(max, d.widthMm ?? 0), 0)
          }
          const w0 = widthOf(ctx.initial, beforeRoom)
          const w1 = widthOf(ctx.final, afterRoom)
          return { pass: w1 >= w0 + 80, detail: `${w0} → ${w1} mm` }
        }),
        check("local", "Only that door and its wall were touched", (ctx) => {
          const room = namedRoom(ctx.initial, /^bedroom 2$/i, "bedroom")
          if (!room) return false
          const found = doorsOnRoom(ctx.initial as { elements: Record<string, El> }, room)
          const wallIds = new Set(found.map((d) => d.wallId))
          const doorIds = new Set(found.map((d) => d.id))
          return untouchedExcept(ctx, (el) => doorIds.has(el.id) || wallIds.has(el.id))
        }),
      ],
    },
    {
      id: "edit-simple.tub-to-shower",
      suite: "edit-simple",
      title: "Swap the bathtub for a walk-in shower",
      axes: [...AXES],
      start: { file: "edit-simple-bath.json" },
      expect: "mutate",
      turns: ["Swap the bathtub for a walk-in shower."],
      judge: "The bathtub is gone. A shower is in the bathroom. Toilet and basin stay.",
      checks: [
        check("no-tub", "No bathtub remains", (ctx) => {
          const tubs = byField(ctx.final, "plumbing.fixture", "fixtureType", "bathtub")
          return { pass: tubs.length === 0, detail: tubs.length ? `${tubs.length} bathtub(s) left` : undefined }
        }),
        askedFor("shower-in-bath", "The bathroom has a shower", (ctx) => {
          const bath = namedRoom(ctx.final, /bath/i, "bathroom")
          if (!bath) return { pass: false, detail: "no bathroom" }
          const showers = inRoom(ctx.final, bath, "plumbing.fixture").filter((f) => field(f, "fixtureType") === "shower")
          return { pass: showers.length >= 1, detail: showers.length ? undefined : "no shower in the bathroom" }
        }),
        check("kept-fixtures", "Toilet and basin are still in the bathroom", (ctx) => {
          const bath = namedRoom(ctx.final, /bath/i, "bathroom")
          if (!bath) return false
          const types = new Set(inRoom(ctx.final, bath, "plumbing.fixture").map((f) => field<string>(f, "fixtureType")))
          const missing = ["toilet", "lavatory"].filter((t) => !types.has(t))
          return { pass: missing.length === 0, detail: missing.length ? `missing ${missing.join(", ")}` : undefined }
        }),
        check("local", "Only the bathroom's fittings were touched", (ctx) => {
          const bath = namedRoom(ctx.initial, /bath/i, "bathroom")
          if (!bath) return false
          const fixtureIds = new Set(inRoom(ctx.initial, bath, "plumbing.fixture").map((f) => f.id))
          return untouchedExcept(ctx, (el) => {
            if (el.id === bath.id || fixtureIds.has(el.id)) return true
            return el.systemId === "plumbing" && el.levelId === bath.levelId
          })
        }),
      ],
    },
    {
      id: "edit-simple.study-to-guest",
      suite: "edit-simple",
      title: "Turn the study into a guest bedroom",
      axes: [...AXES],
      start: "sample",
      expect: "mutate",
      turns: ["Turn the study into a guest bedroom."],
      judge: "The old study is a bedroom now, named as a guest room. Other rooms keep their names.",
      checks: [
        askedFor("bedroom", "The study is now a bedroom", (ctx) => {
          const room = ctx.final.elements.gf_room_study
          if (!room || room.kind !== "room") {
            const guests = rooms(ctx.final).filter((r) => r.roomType === "bedroom" && /guest/i.test(r.name ?? ""))
            return { pass: guests.length >= 1, detail: guests.length ? undefined : "no guest bedroom" }
          }
          return { pass: room.roomType === "bedroom", detail: `type=${room.roomType}` }
        }),
        check("named", "A room is called a guest bedroom", (ctx) => {
          const hits = rooms(ctx.final).filter((r) => /guest/i.test(r.name ?? "") && (r.roomType === "bedroom" || /bedroom/i.test(r.name ?? "")))
          return { pass: hits.length >= 1, detail: hits.map((r) => r.name).join(", ") || "no guest name" }
        }),
        check("no-study", "No room is still a study", (ctx) => {
          const left = rooms(ctx.final).filter((r) => r.roomType === "study" || /^study$/i.test(r.name ?? ""))
          return { pass: left.length === 0, detail: left.map((r) => r.name ?? r.id).join(", ") || undefined }
        }),
        check("local", "Only the study and what sits in it were touched", (ctx) => {
          const study = namedRoom(ctx.initial, /^study$/i, "study")
          if (!study) return false
          const house = ctx.initial as { elements: Record<string, El> }
          const doorIds = new Set(doorsOnRoom(house, study).map((d) => d.id))
          const winIds = new Set(windowsOnRoom(house, study).map((w) => w.id))
          return untouchedExcept(ctx, (el) => el.id === study.id || doorIds.has(el.id) || winIds.has(el.id) || el.kind === "furnishings.object")
        }),
      ],
    },
    {
      id: "edit-simple.primary-closet",
      suite: "edit-simple",
      title: "Add a closet to the primary bedroom",
      axes: [...AXES],
      start: "sample",
      expect: "mutate",
      turns: ["Can you add a closet to the primary bedroom?"],
      judge: "The primary bedroom gained a closet — a closet room carved from it, or a wardrobe inside it.",
      checks: [
        askedFor("closet", "Primary bedroom has a closet or wardrobe", (ctx) => {
          const primary = namedRoom(ctx.final, /primary/i, "bedroom") ?? namedRoom(ctx.initial, /primary/i, "bedroom")
          const initialPrimary = namedRoom(ctx.initial, /primary/i, "bedroom")
          if (!primary || !initialPrimary) return { pass: false, detail: "no primary bedroom" }
          const wardrobe = inRoom(ctx.final, primary, "furnishings.object").filter((f) => {
            const t = field<string>(f, "objectType")
            return t === "wardrobe" || t === "tall-cabinet"
          })
          const closets = rooms(ctx.final).filter((r) => {
            if (r.roomType !== "closet" && !/closet/i.test(r.name ?? "")) return false
            const centre = {
              x: r.polygon.reduce((s, p) => s + p.x, 0) / r.polygon.length,
              y: r.polygon.reduce((s, p) => s + p.y, 0) / r.polygon.length,
            }
            return pointInPoly(centre, initialPrimary.polygon) || distToBoundary(centre, primary.polygon) <= 800
          })
          return {
            pass: wardrobe.length >= 1 || closets.length >= 1,
            detail: wardrobe.length ? `wardrobe ×${wardrobe.length}` : closets.length ? closets.map((c) => c.name ?? c.id).join(", ") : "none",
          }
        }),
        check("local", "Only the primary bedroom and rooms beside it were touched", (ctx) => {
          const primary = namedRoom(ctx.initial, /primary/i, "bedroom")
          if (!primary) return false
          return localToRooms(ctx, [primary, ...edgeNeighbors(ctx.initial, primary)], (el) => {
            if (el.kind === "furnishings.object") return true
            if (el.kind === "room" && (field(el, "roomType") === "closet" || /closet/i.test(el.name ?? ""))) return true
            return false
          })
        }),
      ],
    },
    {
      id: "edit-simple.open-kitchen",
      suite: "edit-simple",
      title: "Open the kitchen to the living room",
      axes: [...AXES],
      start: { file: "b11-farmhouse.json" },
      expect: "mutate",
      turns: ["Open the kitchen to the living room by removing the wall between them."],
      judge: "Kitchen and living share a wide opening. The rest of the farmhouse stays as it was.",
      checks: [
        askedFor("opened", "Kitchen and living share a wide opening", (ctx) => {
          const kitchen = namedRoom(ctx.final, /kitchen/i, "kitchen")
          const living = namedRoom(ctx.final, /living/i, "living")
          if (!kitchen || !living) return { pass: false, detail: "missing kitchen or living" }
          const house = ctx.final as { elements: Record<string, El> }
          const width = openingWidthBetween(house, kitchen, living)
          const gap = uncoveredBetween(house, kitchen, living)
          const k0 = namedRoom(ctx.initial, /kitchen/i, "kitchen")
          const l0 = namedRoom(ctx.initial, /living/i, "living")
          const startWidth = k0 && l0 ? openingWidthBetween(ctx.initial as { elements: Record<string, El> }, k0, l0) : 0
          const need = Math.max(1800, startWidth + 1200)
          return {
            pass: width >= need || gap >= 1800,
            detail: `opening ${width} mm, gap ${Math.round(gap)} mm (was ${startWidth})`,
          }
        }),
        check("local", "Only kitchen, living, and the wall between them were touched", (ctx) => {
          const kitchen = namedRoom(ctx.initial, /kitchen/i, "kitchen")
          const living = namedRoom(ctx.initial, /living/i, "living")
          if (!kitchen || !living) return false
          const entry = namedRoom(ctx.initial, /entry/i, "hall")
          const focus = [kitchen, living]
          if (entry && edgeAdjacent(kitchen, entry)) focus.push(entry)
          return localToRooms(ctx, focus, (el) => serviceKind(el) && el.levelId === kitchen.levelId)
        }),
      ],
    },
  ],
}

export default suite
