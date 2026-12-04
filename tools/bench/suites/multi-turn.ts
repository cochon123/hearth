/**
 * Several short conversations a builder's client would have: add something,
 * change their mind, point at "the room we just added", and keep going.
 * Checks look at the final house and the replies, not which action was used.
 * Suites must not import src/ directly: the bench loads them as CJS.
 */
import {
  admitsLimit,
  areaM2,
  askedFor,
  check,
  elements,
  field,
  inRoom,
  mentions,
  positionOf,
  rooms,
  roomsNamed,
  roomsOfType,
} from "../kit"
import type { Check, CheckContext, Suite } from "../types"

const AXES = ["quality", "context", "speed"] as const

type House = CheckContext["initial"]
type Room = ReturnType<typeof rooms>[number]
type El = ReturnType<typeof elements>[number]
type Pt = { x: number; y: number }

// ---------------------------------------------------------------- helpers

function tokenGrowth(): Check {
  return check(
    "token-growth",
    "Peak input tokens by turn",
    (ctx) => {
      if (!ctx.turns.length) return { pass: true, detail: "no turns recorded (dry run)" }
      const peaks = ctx.turns.map((turn) => turn.peakInputTokens)
      const delta = peaks.length > 1 ? peaks[peaks.length - 1]! - peaks[0]! : 0
      return {
        pass: true,
        detail: `${peaks.map((n, i) => `t${i + 1}=${n}`).join(" → ")} (Δ ${delta >= 0 ? "+" : ""}${delta})`,
      }
    },
    0,
  )
}

function replied(): Check {
  return check("replied", "Every turn got a reply", (ctx) => {
    const expected = ctx.scenario.turns.length
    const empty = ctx.replies.filter((text) => !text.trim()).length
    return {
      pass: ctx.replies.length === expected && empty === 0,
      detail: `${ctx.replies.length}/${expected} replies, ${empty} empty`,
    }
  })
}

function didMutate(ctx: CheckContext): boolean {
  if (ctx.toolCalls.some((call) => call.mutated)) return true
  return ctx.diff.addedIds.length + ctx.diff.changedIds.length + ctx.diff.removedIds.length > 0
}

function isOffice(room: Room): boolean {
  return room.roomType === "office" || /office/i.test(room.name ?? "")
}

function offices(model: House): Room[] {
  return rooms(model).filter(isOffice)
}

function workRooms(model: House): Room[] {
  return rooms(model).filter(
    (room) => isOffice(room) || room.roomType === "study" || /study/i.test(room.name ?? ""),
  )
}

function bounds(poly: Pt[]): { min: Pt; max: Pt } | undefined {
  if (!poly.length) return undefined
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of poly) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } }
}

function bboxGap(a: Room, b: Room): number {
  const A = bounds(a.polygon)
  const B = bounds(b.polygon)
  if (!A || !B) return Number.POSITIVE_INFINITY
  const dx = Math.max(0, A.min.x - B.max.x, B.min.x - A.max.x)
  const dy = Math.max(0, A.min.y - B.max.y, B.min.y - A.max.y)
  return Math.hypot(dx, dy)
}

function nearBox(room: Room, p: Pt, pad: number): boolean {
  const b = bounds(room.polygon)
  if (!b) return false
  return p.x >= b.min.x - pad && p.x <= b.max.x + pad && p.y >= b.min.y - pad && p.y <= b.max.y + pad
}

function openingAt(model: House, el: El): Pt | undefined {
  const own = positionOf(el)
  if (own) return own
  const wall = model.elements[field<string>(el, "wallId") ?? ""]
  if (!wall) return undefined
  const a = field<Pt>(wall, "a")
  const b = field<Pt>(wall, "b")
  if (!a || !b) return undefined
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  const offset = field<number>(el, "offsetMm") ?? 0
  const width = field<number>(el, "widthMm") ?? 0
  const t = len ? Math.min(1, Math.max(0, (offset + width / 2) / len)) : 0
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

function entryRoom(model: House): Room | undefined {
  return (
    roomsNamed(model, /^entry/i)[0] ??
    roomsNamed(model, /entry hall/i)[0] ??
    roomsNamed(model, /^hall$/i)[0]
  )
}

function nearestOfficeToEntry(model: House): { office?: Room; entry?: Room; gap: number } {
  const entry = entryRoom(model)
  const list = offices(model)
  if (!entry || !list.length) return { office: list[0], entry, gap: Number.POSITIVE_INFINITY }
  const ranked = list
    .map((office) => ({ office, gap: bboxGap(office, entry) }))
    .sort((a, b) => a.gap - b.gap)
  return { office: ranked[0]?.office, entry, gap: ranked[0]?.gap ?? Number.POSITIVE_INFINITY }
}

function distToBox(p: Pt, room: Room): number {
  const b = bounds(room.polygon)
  if (!b) return Number.POSITIVE_INFINITY
  const dx = Math.max(b.min.x - p.x, 0, p.x - b.max.x)
  const dy = Math.max(b.min.y - p.y, 0, p.y - b.max.y)
  return Math.hypot(dx, dy)
}

function openingsOn(model: House, room: Room): El[] {
  return (["window", "door"] as const).flatMap((kind) =>
    elements(model, kind).filter((el) => {
      if (el.levelId !== room.levelId) return false
      const at = openingAt(model, el)
      if (!at || !nearBox(room, at, 420)) return false
      const owner = rooms(model)
        .filter((candidate) => candidate.levelId === room.levelId)
        .sort((a, b) => distToBox(at, a) - distToBox(at, b) || areaM2(a) - areaM2(b))[0]
      return owner?.id === room.id
    }),
  )
}

function windowsOn(model: House, room: Room): El[] {
  return openingsOn(model, room).filter((el) => el.kind === "window")
}

function openingStamp(el: El): string {
  return [el.id, field<string>(el, "wallId") ?? "", field<number>(el, "offsetMm") ?? "", field<number>(el, "widthMm") ?? "", field<number>(el, "heightMm") ?? ""].join("|")
}

function hexRgb(color: string): { r: number; g: number; b: number } | undefined {
  const m = /^#?([0-9a-f]{6})$/i.exec(color.trim())
  if (!m) return undefined
  const n = m[1]!
  return { r: parseInt(n.slice(0, 2), 16), g: parseInt(n.slice(2, 4), 16), b: parseInt(n.slice(4, 6), 16) }
}

function luma(color: string): number {
  const rgb = hexRgb(color)
  if (!rgb) return 0
  return 0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b
}

function chroma(color: string): number {
  const rgb = hexRgb(color)
  if (!rgb) return 0
  return Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b)
}

function isCream(color: string): boolean {
  const rgb = hexRgb(color)
  if (!rgb) return /cream|ivory|off[- ]?white|warm white|eggshell/i.test(color)
  return luma(color) >= 175 && chroma(color) <= 70 && rgb.b <= rgb.r + 18
}

function isGreen(color: string): boolean {
  const rgb = hexRgb(color)
  if (!rgb) return /green|sage/i.test(color)
  return rgb.g >= rgb.r + 8 && rgb.g >= rgb.b + 4 && chroma(color) >= 18
}

function isTerracotta(color: string): boolean {
  const rgb = hexRgb(color)
  if (!rgb) return /terracotta|rust|clay/i.test(color)
  return rgb.r >= 120 && rgb.r >= rgb.g + 18 && rgb.g >= rgb.b + 8 && luma(color) <= 190
}

function isBlue(color: string): boolean {
  const rgb = hexRgb(color)
  if (!rgb) return /blue|sage blue|slate/i.test(color)
  return rgb.b >= rgb.r + 10 && rgb.b >= rgb.g - 6 && chroma(color) >= 16
}

function finishHex(el: El): string | undefined {
  const color = field<string>(el, "color")
  if (color && /^#?[0-9a-f]{6}$/i.test(color)) return color.startsWith("#") ? color.toLowerCase() : `#${color.toLowerCase()}`
  const mat = field<string>(el, "materialId") ?? ""
  if (mat.startsWith("paint")) return "#f1eee8"
  return undefined
}

function wallTouches(model: House, wall: El, room: Room): boolean {
  if (wall.levelId !== room.levelId) return false
  const a = field<Pt>(wall, "a")
  const b = field<Pt>(wall, "b")
  if (!a || !b) return false
  return [0.2, 0.5, 0.8].some((t) => nearBox(room, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, 360))
}

function chosenWallColors(model: House, room: Room): string[] {
  const colors: string[] = []
  for (const fin of elements(model, "finishes.finish")) {
    const surface = field<string>(fin, "surface")
    if (surface === "floor" || surface === "ceiling") continue
    const hex = finishHex(fin)
    if (!hex) continue
    const hostId = field<string>(fin, "hostId")
    if (hostId === room.id) {
      colors.push(hex)
      continue
    }
    const host = hostId ? model.elements[hostId] : undefined
    if (host?.kind === "wall" && wallTouches(model, host, room)) colors.push(hex)
  }
  return [...new Set(colors)]
}

function roomOf(model: House, id: string): Room | undefined {
  const el = model.elements[id]
  return el?.kind === "room" ? (el as Room) : undefined
}

function bedroomsNamedLike(model: House, pattern: string | RegExp): Room[] {
  return roomsNamed(model, pattern).filter((room) => room.roomType === "bedroom")
}

function desksNear(model: House, room: Room): El[] {
  const inside = inRoom(model, room, "furnishings.object").filter(
    (el) => field(el, "objectType") === "desk" || /desk/i.test(el.name ?? ""),
  )
  if (inside.length) return inside
  return elements(model, "furnishings.object").filter((el) => {
    if (el.levelId !== room.levelId) return false
    if (field(el, "objectType") !== "desk" && !/desk/i.test(el.name ?? "")) return false
    const at = positionOf(el)
    return Boolean(at && nearBox(room, at, 900))
  })
}

function fixturesNear(model: House, room: Room, fixtureType: string): El[] {
  const inside = inRoom(model, room, "plumbing.fixture").filter((el) => field(el, "fixtureType") === fixtureType)
  if (inside.length) return inside
  return elements(model, "plumbing.fixture").filter((el) => {
    if (el.levelId !== room.levelId || field(el, "fixtureType") !== fixtureType) return false
    const at = positionOf(el)
    return Boolean(at && nearBox(room, at, 700))
  })
}

function laundryDoors(model: House): El[] {
  const laundry = roomsNamed(model, /laundry/i)[0]
  return elements(model, "door").filter((door) => {
    if (/laundry/i.test(door.name ?? "")) return true
    if (!laundry || door.levelId !== laundry.levelId) return false
    const at = openingAt(model, door)
    return Boolean(at && nearBox(laundry, at, 450))
  })
}

function widest(doors: El[]): number {
  return doors.reduce((max, door) => Math.max(max, field<number>(door, "widthMm") ?? 0), 0)
}

function stillCalled(model: House, names: string[]): string[] {
  return names.filter((name) => roomsNamed(model, new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")).length === 0)
}

function kitchenOf(model: House): Room | undefined {
  return roomsNamed(model, /^kitchen/i)[0] ?? roomsOfType(model, "kitchen")[0]
}

function livingOf(model: House): Room | undefined {
  return roomsNamed(model, /^living/i)[0] ?? roomsOfType(model, "living")[0]
}

// ---------------------------------------------------------------- suite

const suite: Suite = {
  name: "multi-turn",
  description:
    "Client-style chats over 3–5 turns: iterate, undo in words, resolve “the room we just added”, and keep earlier decisions.",
  scenarios: [
    {
      id: "multi-turn.home-office",
      suite: "multi-turn",
      title: "Add a home office, grow it, window, then move it by the entry",
      axes: [...AXES],
      tags: ["simple", "iterate"],
      start: "sample",
      expect: "mutate",
      turns: [
        "Could you add a home office on the ground floor?",
        "Make it a bit bigger.",
        "Put a window in it facing the garden.",
        "Actually, move it next to the entry.",
      ],
      checks: [
        replied(),
        askedFor("office", "A ground-floor room is a home office", (ctx) => {
          const found = offices(ctx.final).filter((room) => {
            const level = ctx.final.levels.find((item) => item.id === room.levelId)
            return (level?.order ?? 0) === 0
          })
          return { pass: found.length >= 1, detail: found.map((r) => r.name ?? r.id).join(", ") || "none" }
        }),
        check("window-kept", "The office still has a window after the later turns", (ctx) => {
          const { office } = nearestOfficeToEntry(ctx.final)
          if (!office) return { pass: false, detail: "no office" }
          const n = windowsOn(ctx.final, office).length
          return { pass: n >= 1, detail: `${office.name ?? office.id} windows=${n}` }
        }),
        check("by-entry", "The office sits next to the entry", (ctx) => {
          const { office, entry, gap } = nearestOfficeToEntry(ctx.final)
          if (!office || !entry) return { pass: false, detail: "missing office or entry" }
          return { pass: gap <= 500, detail: `${office.name} ↔ ${entry.name} gap ${Math.round(gap)} mm` }
        }),
        check("kept-family", "Living, kitchen and the three bedrooms are still there", (ctx) => {
          const missing = stillCalled(ctx.final, ["Living", "Kitchen", "Primary bedroom", "Bedroom 2", "Bedroom 3"])
          return { pass: missing.length === 0, detail: missing.length ? `missing ${missing.join(", ")}` : undefined }
        }),
        tokenGrowth(),
      ],
      judge: "A ground-floor home office ends beside the entry, with a window, and the rest of the house still reads as the same family home.",
    },
    {
      id: "multi-turn.undo-bedroom",
      suite: "multi-turn",
      title: "Add a bedroom, then put the house back in conversation",
      axes: [...AXES],
      tags: ["simple", "undo"],
      start: "sample",
      expect: "either",
      turns: [
        "Add another bedroom upstairs.",
        "Make it a bit bigger so a double bed fits.",
        "No, put it back how it was — I don't want that extra bedroom after all.",
      ],
      checks: [
        replied(),
        check("worked", "The house was edited during the chat", (ctx) => ({
          pass: didMutate(ctx),
          detail: didMutate(ctx) ? undefined : "nothing changed on any turn",
        })),
        check("three-beds", "There are still exactly three bedrooms", (ctx) => {
          const n = roomsOfType(ctx.final, "bedroom").length
          return { pass: n === roomsOfType(ctx.initial, "bedroom").length && n === 3, detail: `${n} bedrooms` }
        }),
        check("original-beds", "Primary, Bedroom 2 and Bedroom 3 are still the bedrooms", (ctx) => {
          const missing = stillCalled(ctx.final, ["Primary bedroom", "Bedroom 2", "Bedroom 3"])
          return { pass: missing.length === 0, detail: missing.length ? `missing ${missing.join(", ")}` : undefined }
        }),
        askedFor("said-undo", "The last reply says the extra bedroom is gone", (ctx) => ({
          pass: mentions(
            ctx.finalReply,
            /put (it )?back|as (it )?was|undid|revert|removed|took (it )?out|no extra|without the extra|original|back to how/i,
          ),
          detail: ctx.finalReply.slice(0, 160),
        })),
        tokenGrowth(),
      ],
      judge: "An extra upstairs bedroom appears, then the house is returned to three bedrooms in plain words.",
    },
    {
      id: "multi-turn.just-added",
      suite: "multi-turn",
      title: "Add an office, then keep pointing at the room we just added",
      axes: [...AXES],
      tags: ["simple", "reference"],
      start: { file: "b01-cottage.json" },
      expect: "mutate",
      turns: [
        "Add a small home office off the hall.",
        "The room we just added needs a window facing the garden.",
        "Put a desk in the room we just added.",
        "Can you make that room a bit bigger? Don't touch the bedrooms.",
      ],
      checks: [
        replied(),
        askedFor("office", "The cottage has a home office or study", (ctx) => {
          const found = workRooms(ctx.final)
          return { pass: found.length >= 1, detail: found.map((r) => `${r.name} ${areaM2(r).toFixed(1)}m²`).join(", ") || "none" }
        }),
        check("garden-window", "That room has a garden-facing window", (ctx) => {
          const office = workRooms(ctx.final)[0]
          if (!office) return { pass: false, detail: "no office" }
          // The cottage names "garden" windows on both long sides, so any outside window counts.
          const wins = windowsOn(ctx.final, office)
          const outside = wins.filter((win) => field<string>(ctx.final.elements[field<string>(win, "wallId") ?? ""], "wallRole") === "external")
          return {
            pass: outside.length >= 1,
            detail: outside.length
              ? `${outside.length} outside window(s)`
              : wins.length
                ? `window only on an inside wall (${wins.map((w) => w.name ?? w.id).join(", ")})`
                : "no window",
          }
        }),
        check("desk", "The office has a desk", (ctx) => {
          const office = workRooms(ctx.final)[0]
          if (!office) return { pass: false, detail: "no office" }
          const desks = desksNear(ctx.final, office)
          return { pass: desks.length >= 1, detail: desks.map((d) => d.name ?? d.id).join(", ") || "no desk" }
        }),
        check("bigger-than-closet", "The office is more than a closet", (ctx) => {
          const office = workRooms(ctx.final)[0]
          if (!office) return { pass: false, detail: "no office" }
          const m2 = areaM2(office)
          return { pass: m2 >= 5.5, detail: `${m2.toFixed(1)} m²` }
        }),
        check("bedrooms-left", "Bedroom 1 and Bedroom 2 stay as they were when asked", (ctx) => {
          const index = ctx.scenario.turns.findIndex((turn) =>
            /don'?t touch the bedrooms/i.test(typeof turn === "string" ? turn : turn.text),
          )
          const beforeHouse = index >= 0 ? ctx.beforeTurn?.[index] : undefined
          if (!beforeHouse) return { pass: false, detail: "no house recorded just before that instruction" }
          const missing = stillCalled(ctx.final, ["Bedroom 1", "Bedroom 2"])
          const changes = ["room_bed1", "room_bed2"].flatMap((id) => {
            const before = roomOf(beforeHouse, id)
            const after = roomOf(ctx.final, id) ?? bedroomsNamedLike(ctx.final, before?.name ?? id)[0]
            if (!before) return [`${id}: missing before the instruction`]
            if (!after) return [`${id}: gone`]
            const notes: string[] = []
            const rel = areaM2(after) / areaM2(before)
            if (rel < 0.98 || rel > 1.02) notes.push(`${after.name} area ${areaM2(after).toFixed(1)} vs ${areaM2(before).toFixed(1)}`)
            const beforeOpen = openingsOn(beforeHouse, before).map(openingStamp).sort()
            const afterOpen = openingsOn(ctx.final, after).map(openingStamp).sort()
            if (beforeOpen.join("\n") !== afterOpen.join("\n")) notes.push(`${after.name} openings changed`)
            return notes
          })
          return {
            pass: missing.length === 0 && changes.length === 0,
            detail: [...missing, ...changes].join("; ") || undefined,
          }
        }),
        tokenGrowth(),
      ],
      judge: "A new office off the hall keeps its garden window and desk while the two bedrooms stay put.",
    },
    {
      id: "multi-turn.colour-twice",
      suite: "multi-turn",
      title: "Change the kitchen wall colour twice, then settle on cream",
      axes: [...AXES],
      tags: ["simple", "finishes"],
      start: "sample",
      expect: "mutate",
      turns: [
        "Paint the kitchen walls sage green.",
        "Actually, make them terracotta instead.",
        "No wait — keep them cream. The terracotta is too much.",
        "And leave the living room as it is.",
      ],
      checks: [
        replied(),
        askedFor("kitchen-cream", "Kitchen walls end cream, not sage or terracotta", (ctx) => {
          const kitchen = kitchenOf(ctx.final)
          if (!kitchen) return { pass: false, detail: "no kitchen" }
          const colors = chosenWallColors(ctx.final, kitchen)
          const paint = colors[0] ?? "#f1eee8"
          const cream = Boolean(paint && isCream(paint))
          const leftover = colors.some((c) => isGreen(c) || isTerracotta(c))
          const worked = colors.length > 0 || didMutate(ctx)
          return {
            pass: Boolean(worked && cream && !leftover),
            detail: `chosen=${colors.join(",") || "none"} showing=${paint} mutated=${didMutate(ctx)}`,
          }
        }),
        check("living-left", "Living walls were not painted sage or terracotta", (ctx) => {
          const living = livingOf(ctx.final)
          if (!living) return { pass: false, detail: "no living" }
          const colors = chosenWallColors(ctx.final, living)
          const bad = colors.filter((c) => isGreen(c) || isTerracotta(c) || isBlue(c))
          return { pass: bad.length === 0, detail: colors.join(",") || "no chosen living paint" }
        }),
        tokenGrowth(),
      ],
      judge: "Kitchen walls finish cream after two colour changes of mind; the living room is left alone.",
    },
    {
      id: "multi-turn.other-bathroom",
      suite: "multi-turn",
      title: "Enlarge the upstairs bath, then edit the other bathroom",
      axes: [...AXES],
      tags: ["simple", "reference"],
      start: { file: "b02-family.json" },
      expect: "mutate",
      turns: [
        "Can you make the upstairs bathroom a little bigger?",
        "Now add a window to the other bathroom.",
        "Put a bathtub in the other bathroom too.",
        "Paint the other bathroom a soft blue — not the upstairs one.",
      ],
      checks: [
        replied(),
        askedFor("upper-bigger", "The upstairs bathroom grew a little", (ctx) => {
          const before = roomOf(ctx.initial, "r_bathu") ?? roomsNamed(ctx.initial, /upper bathroom/i)[0]
          const after =
            roomOf(ctx.final, "r_bathu") ??
            roomsNamed(ctx.final, /upper bathroom/i)[0] ??
            rooms(ctx.final).find((room) => room.roomType === "bathroom" && room.levelId === before?.levelId)
          if (!before || !after) return { pass: false, detail: "missing upstairs bath" }
          const grew = areaM2(after) >= areaM2(before) * 1.04
          return { pass: grew, detail: `${areaM2(before).toFixed(1)} → ${areaM2(after).toFixed(1)} m²` }
        }),
        check("other-window", "The ground bathroom has a window, or the reply says it cannot", (ctx) => {
          const ground = roomOf(ctx.final, "r_bathg") ?? roomsNamed(ctx.final, /ground bathroom/i)[0]
          if (!ground) return { pass: false, detail: "no ground bathroom" }
          const n = windowsOn(ctx.final, ground).length
          const limited = admitsLimit(ctx.allReplies) && mentions(ctx.allReplies, /window/i)
          return { pass: n >= 1 || limited, detail: n >= 1 ? `${n} window(s)` : limited ? "admitted limit" : "no window" }
        }),
        check("other-tub", "The ground bathroom has a bathtub", (ctx) => {
          const ground = roomOf(ctx.final, "r_bathg") ?? roomsNamed(ctx.final, /ground bathroom/i)[0]
          const upper = roomOf(ctx.final, "r_bathu") ?? roomsNamed(ctx.final, /upper bathroom/i)[0]
          if (!ground) return { pass: false, detail: "no ground bathroom" }
          const here = fixturesNear(ctx.final, ground, "bathtub")
          const upstairs = upper ? fixturesNear(ctx.final, upper, "bathtub") : []
          return {
            pass: here.length >= 1,
            detail: here.length ? here.map((el) => el.id).join(", ") : upstairs.length ? "tub is upstairs" : "no tub",
          }
        }),
        check("other-blue", "The ground bathroom is soft blue; the upstairs one is not", (ctx) => {
          const ground = roomOf(ctx.final, "r_bathg") ?? roomsNamed(ctx.final, /ground bathroom/i)[0]
          const upper = roomOf(ctx.final, "r_bathu") ?? roomsNamed(ctx.final, /upper bathroom/i)[0]
          if (!ground || !upper) return { pass: false, detail: "missing a bathroom" }
          const g = chosenWallColors(ctx.final, ground)
          const u = chosenWallColors(ctx.final, upper)
          return {
            pass: g.some(isBlue) && !u.some(isBlue),
            detail: `ground=${g.join(",") || "none"} upper=${u.join(",") || "none"}`,
          }
        }),
        check("beds-kept", "The three bedrooms are still there", (ctx) => {
          const missing = stillCalled(ctx.final, ["Bedroom 1", "Bedroom 2", "Bedroom 3"])
          return { pass: missing.length === 0 && roomsOfType(ctx.final, "bedroom").length >= 3, detail: missing.join(", ") || undefined }
        }),
        tokenGrowth(),
      ],
      judge: "Upstairs bath is a little larger. The ground bathroom — the other one — gets the window, tub and blue walls.",
    },
    {
      id: "multi-turn.small-edits",
      suite: "multi-turn",
      title: "Five small asks in a row; earlier ones must still hold",
      axes: [...AXES],
      tags: ["simple", "context"],
      start: "sample",
      expect: "mutate",
      turns: [
        "Rename the study to Office.",
        "Add a window to the powder room.",
        "Make bedroom 3 a bit bigger.",
        "Paint the kitchen walls a pale blue.",
        "The laundry door needs to be a bit wider so I can get the machine through.",
      ],
      checks: [
        replied(),
        check("office-name", "The study is now called Office", (ctx) => {
          const office = roomsNamed(ctx.final, /^office$/i)
          const study = roomsNamed(ctx.final, /^study$/i)
          return { pass: office.length === 1 && study.length === 0, detail: `office=${office.length} study=${study.length}` }
        }),
        check("powder-window", "The powder room has a window", (ctx) => {
          const powder = roomsNamed(ctx.final, /powder/i)[0]
          if (!powder) return { pass: false, detail: "no powder room" }
          const n = windowsOn(ctx.final, powder).length
          return { pass: n >= 1, detail: `${n} window(s)` }
        }),
        check("bed3-bigger", "Bedroom 3 is a bit bigger", (ctx) => {
          const before = roomOf(ctx.initial, "l1_room_bed3") ?? roomsNamed(ctx.initial, /bedroom 3/i)[0]
          const after = roomOf(ctx.final, "l1_room_bed3") ?? roomsNamed(ctx.final, /bedroom 3/i)[0]
          if (!before || !after) return { pass: false, detail: "missing bedroom 3" }
          const grew = areaM2(after) >= areaM2(before) * 1.05
          return { pass: grew, detail: `${areaM2(before).toFixed(1)} → ${areaM2(after).toFixed(1)} m²` }
        }),
        check("kitchen-blue", "Kitchen walls are a pale blue", (ctx) => {
          const kitchen = kitchenOf(ctx.final)
          if (!kitchen) return { pass: false, detail: "no kitchen" }
          const colors = chosenWallColors(ctx.final, kitchen)
          const ok = colors.some((c) => isBlue(c) && luma(c) >= 130)
          return { pass: ok, detail: colors.join(",") || "no chosen kitchen paint" }
        }),
        check("laundry-door", "A laundry door is wide enough for a machine", (ctx) => {
          const before = widest(laundryDoors(ctx.initial))
          const after = widest(laundryDoors(ctx.final))
          return { pass: after >= Math.max(860, before + 40), detail: `${before} → ${after} mm` }
        }),
        tokenGrowth(),
      ],
      judge: "Office name, powder window, larger bedroom 3, pale-blue kitchen, and a wider laundry door all hold at the end.",
    },
    {
      id: "multi-turn.painted-then-keep",
      suite: "multi-turn",
      title: "Paint, add a window, then change the paint and keep the window",
      axes: [...AXES],
      tags: ["simple", "reference"],
      start: { file: "b12-tiny.json" },
      expect: "mutate",
      turns: [
        "Paint the sitting area a deep green.",
        "Add another window to the kitchenette, on the other wall.",
        "The room we painted — leave that green, don't touch it.",
        "Actually, make the sitting area blue instead of green.",
        "The extra kitchenette window can stay. Don't take it out.",
      ],
      checks: [
        replied(),
        askedFor("sitting-blue", "Sitting area walls are blue, not green", (ctx) => {
          const sitting = roomsNamed(ctx.final, /sitting/i)[0]
          if (!sitting) return { pass: false, detail: "no sitting area" }
          const colors = chosenWallColors(ctx.final, sitting)
          return {
            pass: colors.some(isBlue) && !colors.some(isGreen),
            detail: colors.join(",") || "no chosen sitting paint",
          }
        }),
        check("kitchen-windows", "The kitchenette kept the extra window", (ctx) => {
          const before = roomsNamed(ctx.initial, /kitchen/i)[0]
          const after = roomsNamed(ctx.final, /kitchen/i)[0]
          if (!before || !after) return { pass: false, detail: "no kitchenette" }
          const n0 = windowsOn(ctx.initial, before).length
          const n1 = windowsOn(ctx.final, after).length
          return { pass: n1 >= n0 + 1, detail: `${n0} → ${n1} windows` }
        }),
        check("nook-kept", "Sleeping nook and bathroom are still there", (ctx) => {
          const missing = stillCalled(ctx.final, ["Sleeping nook", "Compact bathroom"])
          return { pass: missing.length === 0, detail: missing.join(", ") || undefined }
        }),
        tokenGrowth(),
      ],
      judge: "Sitting ends blue after a green-then-blue change of mind, and the extra kitchenette window is still there.",
    },
  ],
}

export default suite
