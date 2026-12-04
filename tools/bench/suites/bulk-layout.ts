/** Large edits that touch many elements: storeys, wings, shifts, mirrors, stacking. */
import { pointInPolygon, polygonCentroid } from "@/core/geometry/polygons"
import type { RoomElement } from "@/core/model/elements"
import type { HouseModel } from "@/core/model/types"
import { areaM2, askedFor, calledTool, check, rooms, roomsNamed, roomsOfType, totalRoomAreaM2 } from "../kit"
import type { CheckContext, CheckOutcome, Suite } from "../types"

const AXES = ["speed", "errors", "quality"] as const

function centroidOf(room: RoomElement) {
  return polygonCentroid(room.polygon)
}

function roomBox(model: HouseModel) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const room of rooms(model)) {
    for (const p of room.polygon) {
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  return { minX, minY, maxX, maxY }
}

function southMm(model: HouseModel, levelId?: string) {
  const list = rooms(model).filter((room) => !levelId || room.levelId === levelId)
  if (list.length === 0) return 0
  return Math.max(...list.flatMap((room) => room.polygon.map((p) => p.y)))
}

function northMm(model: HouseModel, levelId?: string) {
  const list = rooms(model).filter((room) => !levelId || room.levelId === levelId)
  if (list.length === 0) return 0
  return Math.min(...list.flatMap((room) => room.polygon.map((p) => p.y)))
}

function stairsConnect(model: HouseModel): CheckOutcome {
  const levels = [...model.levels].sort((a, b) => a.elevationMm - b.elevationMm)
  if (levels.length < 2) return { pass: false, detail: `${levels.length} storey(s)` }
  const missing: string[] = []
  for (let i = 1; i < levels.length; i += 1) {
    const upper = rooms(model).filter((room) => room.levelId === levels[i]!.id && room.roomType === "stair")
    const lower = rooms(model).filter((room) => room.levelId === levels[i - 1]!.id && room.roomType === "stair")
    const stacked = upper.some((a) =>
      lower.some((b) => {
        const ca = centroidOf(a)
        const cb = centroidOf(b)
        if (pointInPolygon(ca, b.polygon) || pointInPolygon(cb, a.polygon)) return true
        const ax = a.polygon.map((p) => p.x)
        const ay = a.polygon.map((p) => p.y)
        const bx = b.polygon.map((p) => p.x)
        const by = b.polygon.map((p) => p.y)
        const w = Math.min(Math.max(...ax), Math.max(...bx)) - Math.max(Math.min(...ax), Math.min(...bx))
        const h = Math.min(Math.max(...ay), Math.max(...by)) - Math.max(Math.min(...ay), Math.min(...by))
        return w > 800 && h > 800
      }),
    )
    if (!stacked) missing.push(`${levels[i - 1]!.name} → ${levels[i]!.name}`)
  }
  return { pass: missing.length === 0, detail: missing.length ? `no stacked stair: ${missing.join(", ")}` : `${levels.length} storeys linked` }
}

function newCirculation(ctx: CheckContext): string[] {
  const prior = new Set(
    ctx.issuesInitial
      .filter((issue) => (issue.code ?? issue.id).startsWith("arch.circulation"))
      .map((issue) => `${issue.code ?? issue.id}|${issue.roomId ?? issue.levelId ?? ""}`),
  )
  return ctx.issuesFinal
    .filter((issue) => (issue.code ?? issue.id).startsWith("arch.circulation"))
    .filter((issue) => issue.severity === "error" || issue.blocking === true)
    .filter((issue) => !prior.has(`${issue.code ?? issue.id}|${issue.roomId ?? issue.levelId ?? ""}`))
    .map((issue) => `${issue.code ?? issue.id}${issue.roomId ? ` ${issue.roomId}` : ""}`)
}

function reachable(ctx: CheckContext): CheckOutcome {
  const extra = newCirculation(ctx)
  return { pass: extra.length === 0, detail: extra.length ? extra.slice(0, 8).join(", ") : undefined }
}

function actionsPerChange(ctx: CheckContext): CheckOutcome {
  const changed = ctx.diff.addedIds.length + ctx.diff.changedIds.length + ctx.diff.removedIds.length
  const actions = ctx.toolCalls.length
  const ratio = changed > 0 ? actions / changed : actions
  return {
    pass: true,
    detail: `${actions} actions / ${changed} elements changed (${ratio.toFixed(2)} actions each)`,
  }
}

function occupiedOn(model: HouseModel, levelId: string) {
  return rooms(model).filter((room) => room.levelId === levelId && room.roomType !== "stair")
}

function mirroredRooms(ctx: CheckContext): CheckOutcome {
  const before = rooms(ctx.initial)
  const after = rooms(ctx.final)
  if (after.length < Math.ceil(before.length * 0.7)) {
    return { pass: false, detail: `rooms ${before.length}→${after.length}` }
  }
  const initBox = roomBox(ctx.initial)
  const finalBox = roomBox(ctx.final)
  const midInit = (initBox.minX + initBox.maxX) / 2
  const midFinal = (finalBox.minX + finalBox.maxX) / 2
  const used = new Set<string>()
  const missed: string[] = []
  let hits = 0
  for (const room of before) {
    const c = centroidOf(room)
    const expectedX = midFinal - (c.x - midInit)
    const expectedY = finalBox.minY + (c.y - initBox.minY)
    const match = after.find((candidate) => {
      if (used.has(candidate.id) || candidate.roomType !== room.roomType) return false
      const p = centroidOf(candidate)
      return Math.hypot(p.x - expectedX, p.y - expectedY) < 1800
    })
    if (match) {
      hits += 1
      used.add(match.id)
    } else {
      missed.push(room.name ?? room.id)
    }
  }
  return {
    pass: hits / before.length >= 0.7,
    detail: `${hits}/${before.length} rooms mirrored${missed.length ? `; missed ${missed.slice(0, 5).join(", ")}` : ""}`,
  }
}

function bedroomGrowth(ctx: CheckContext): CheckOutcome {
  const before = roomsOfType(ctx.initial, "bedroom")
  const after = roomsOfType(ctx.final, "bedroom")
  if (before.length === 0) return { pass: false, detail: "no starting bedrooms" }
  if (after.length < before.length) return { pass: false, detail: `bedrooms ${before.length}→${after.length}` }
  const kept = before.filter((room) => ctx.final.elements[room.id]?.kind === "room")
  if (kept.length === before.length) {
    const rows: string[] = []
    let ok = 0
    for (const room of before) {
      const next = ctx.final.elements[room.id] as RoomElement
      const ratio = areaM2(room) > 0 ? areaM2(next) / areaM2(room) : 0
      rows.push(`${room.name ?? room.id} ${ratio.toFixed(2)}×`)
      if (ratio >= 1.05 && ratio <= 1.35) ok += 1
    }
    return { pass: ok === before.length, detail: rows.join(", ") }
  }
  const totalBefore = totalRoomAreaM2(ctx.initial, (room) => room.roomType === "bedroom")
  const totalAfter = totalRoomAreaM2(ctx.final, (room) => room.roomType === "bedroom")
  const ratio = totalBefore > 0 ? totalAfter / totalBefore : 0
  return {
    pass: after.length === before.length && ratio >= 1.05 && ratio <= 1.35,
    detail: `total ${ratio.toFixed(2)}×, ${after.length} bedrooms`,
  }
}

const efficiency = check("actions-per-change", "Actions per element changed", actionsPerChange, 0)

const suite: Suite = {
  name: "bulk-layout",
  description:
    "Large layout edits where speed and tool efficiency matter: extra storeys, wings, shifts, mirrors, stacking, and growing every bedroom.",
  scenarios: [
    {
      id: "bulk-layout.second-storey",
      suite: "bulk-layout",
      title: "Add a second storey with a connecting stair",
      axes: [...AXES],
      tags: ["bulk", "storey"],
      start: { file: "b01-cottage.json" },
      expect: "mutate",
      turns: ["Add a second storey, with a stair that actually connects so we can get upstairs."],
      judge: "A real upper floor sits over the cottage, with a stair stacked on both floors and a way into the new rooms.",
      checks: [
        askedFor("two-storeys", "House has at least two storeys", (ctx) => ({
          pass: ctx.final.levels.length >= 2,
          detail: `${ctx.final.levels.length} storey(s)`,
        })),
        check("upper-rooms", "The new storey has rooms besides a stair", (ctx) => {
          const originalTop = Math.max(...ctx.initial.levels.map((level) => level.elevationMm))
          const upper = ctx.final.levels.filter((level) => level.elevationMm > originalTop)
          const count = upper.reduce((sum, level) => sum + occupiedOn(ctx.final, level.id).length, 0)
          return { pass: upper.length >= 1 && count >= 1, detail: `${count} occupied room(s) on ${upper.length} new storey(s)` }
        }),
        check("stair-connects", "A stair stacks from the ground to the floor above", (ctx) => stairsConnect(ctx.final)),
        check("ground-kept", "The ground floor still has the cottage rooms", (ctx) => {
          const ground = [...ctx.final.levels].sort((a, b) => a.elevationMm - b.elevationMm)[0]
          const count = ground ? occupiedOn(ctx.final, ground.id).length : 0
          return { pass: count >= 4, detail: `${count} occupied room(s) on the ground` }
        }),
        check("reachable", "No new rooms are cut off", reachable),
        efficiency,
      ],
    },
    {
      id: "bulk-layout.two-bed-wing",
      suite: "bulk-layout",
      title: "Add a two-bedroom wing",
      axes: [...AXES],
      tags: ["bulk", "wing"],
      start: { file: "b03-ranch.json" },
      expect: "mutate",
      turns: ["Add a two-bedroom wing onto the house."],
      judge: "Two new bedrooms sit in added floor area, with doors, and the existing ranch rooms remain usable.",
      checks: [
        askedFor("two-more-bedrooms", "There are two more bedrooms", (ctx) => {
          const before = roomsOfType(ctx.initial, "bedroom").length
          const after = roomsOfType(ctx.final, "bedroom").length
          return { pass: after >= before + 2, detail: `${before}→${after} bedrooms` }
        }),
        check("bedroom-area", "Bedroom floor area grew by a wing", (ctx) => {
          const before = totalRoomAreaM2(ctx.initial, (room) => room.roomType === "bedroom")
          const after = totalRoomAreaM2(ctx.final, (room) => room.roomType === "bedroom")
          return { pass: after >= before + 12, detail: `${before.toFixed(1)}→${after.toFixed(1)} m² bedrooms` }
        }),
        check("footprint-grew", "The house got larger on the plan", (ctx) => {
          const a = roomBox(ctx.initial)
          const b = roomBox(ctx.final)
          const grewX = b.maxX - b.minX - (a.maxX - a.minX)
          const grewY = b.maxY - b.minY - (a.maxY - a.minY)
          const grew = Math.max(grewX, grewY)
          return { pass: grew >= 2000, detail: `plan grew ${Math.round(grew)} mm` }
        }),
        check("living-stays", "Living space is still there", (ctx) => ({
          pass: roomsOfType(ctx.final, "living").length >= 1,
          detail: `${roomsOfType(ctx.final, "living").length} living room(s)`,
        })),
        check("reachable", "No new rooms are cut off", reachable),
        efficiency,
      ],
    },
    {
      id: "bulk-layout.extend-south",
      suite: "bulk-layout",
      title: "Extend the whole house 2 m to the south",
      axes: [...AXES],
      tags: ["bulk", "shift"],
      start: "sample",
      expect: "mutate",
      turns: ["Extend the whole house 2 metres to the south."],
      judge: "Every storey is 2 m deeper to the south. The north wall stays put. Rooms are not merely renamed.",
      checks: [
        askedFor("south-2m", "The south face moved about 2 m", (ctx) => {
          const delta = southMm(ctx.final) - southMm(ctx.initial)
          return { pass: delta >= 1600 && delta <= 2600, detail: `south moved ${Math.round(delta)} mm` }
        }),
        check("both-floors", "Both storeys grew to the south", (ctx) => {
          const rows = ctx.initial.levels.map((level) => {
            const delta = southMm(ctx.final, level.id) - southMm(ctx.initial, level.id)
            return { name: level.name, delta }
          })
          const ok = rows.every((row) => row.delta >= 1600 && row.delta <= 2600)
          return { pass: ok, detail: rows.map((row) => `${row.name} ${Math.round(row.delta)} mm`).join(", ") }
        }),
        check("north-stays", "The north face stayed put", (ctx) => {
          const delta = northMm(ctx.final) - northMm(ctx.initial)
          return { pass: Math.abs(delta) <= 400, detail: `north moved ${Math.round(delta)} mm` }
        }),
        check("width-stays", "The house is still about as wide", (ctx) => {
          const a = roomBox(ctx.initial)
          const b = roomBox(ctx.final)
          const delta = b.maxX - b.minX - (a.maxX - a.minX)
          return { pass: Math.abs(delta) <= 800, detail: `width changed ${Math.round(delta)} mm` }
        }),
        check("reachable", "No new rooms are cut off", reachable),
        efficiency,
      ],
    },
    {
      id: "bulk-layout.mirror",
      suite: "bulk-layout",
      title: "Mirror the plan left to right",
      axes: [...AXES],
      tags: ["bulk", "mirror"],
      start: { file: "b03-ranch.json" },
      expect: "mutate",
      turns: ["Mirror the plan left to right."],
      judge: "Bedrooms and living swap sides. The plan is a left-right reflection, not a rotate or a rename.",
      checks: [
        askedFor("reflected", "Room positions are a left-right mirror", mirroredRooms),
        check("beds-moved-east", "The bedrooms are now on the east side", (ctx) => {
          const beds = roomsOfType(ctx.final, "bedroom")
          const living = [...roomsOfType(ctx.final, "living"), ...roomsOfType(ctx.final, "kitchen")]
          if (beds.length === 0 || living.length === 0) return { pass: false, detail: "missing rooms" }
          const bedX = beds.reduce((s, room) => s + centroidOf(room).x, 0) / beds.length
          const liveX = living.reduce((s, room) => s + centroidOf(room).x, 0) / living.length
          return { pass: bedX > liveX + 500, detail: `bedrooms x=${Math.round(bedX)} living/kitchen x=${Math.round(liveX)}` }
        }),
        check("room-count", "The same rooms are still here", (ctx) => {
          const before = rooms(ctx.initial).length
          const after = rooms(ctx.final).length
          return { pass: after >= before - 1 && after <= before + 2, detail: `rooms ${before}→${after}` }
        }),
        check("reachable", "No new rooms are cut off", reachable),
        efficiency,
      ],
    },
    {
      id: "bulk-layout.garage-to-bedroom",
      suite: "bulk-layout",
      title: "Turn the garage into a bedroom",
      axes: [...AXES],
      tags: ["bulk", "convert"],
      start: { file: "bulk-layout-garage.json" },
      expect: "mutate",
      turns: ["Turn the garage into a bedroom."],
      judge: "The garage bay is a bedroom with a door. There is no garage left.",
      checks: [
        askedFor("no-garage", "No room is still a garage", (ctx) => ({
          pass: roomsOfType(ctx.final, "garage").length === 0 && roomsNamed(ctx.final, /^garage$/i).length === 0,
          detail: `${roomsOfType(ctx.final, "garage").length} garage room(s)`,
        })),
        check("one-more-bedroom", "There is one more bedroom", (ctx) => {
          const before = roomsOfType(ctx.initial, "bedroom").length
          const after = roomsOfType(ctx.final, "bedroom").length
          return { pass: after >= before + 1, detail: `${before}→${after} bedrooms` }
        }),
        check("same-place", "The new bedroom sits where the garage was", (ctx) => {
          const garage = roomsOfType(ctx.initial, "garage")[0]
          if (!garage) return { pass: false, detail: "no starting garage" }
          const here = centroidOf(garage)
          const hit = roomsOfType(ctx.final, "bedroom").some((room) => pointInPolygon(here, room.polygon))
          return { pass: hit, detail: hit ? `bedroom covers ${garage.name}` : "garage bay is not a bedroom" }
        }),
        check("bedroom-door", "The new bedroom has a door", (ctx) => {
          const extra = ctx.issuesFinal.filter(
            (issue) => issue.code === "arch.circulation.bedroom.door" && !ctx.issuesInitial.some((was) => was.id === issue.id),
          )
          return { pass: extra.length === 0, detail: extra.map((issue) => issue.roomId ?? issue.id).join(", ") || undefined }
        }),
        check("reachable", "No new rooms are cut off", reachable),
        efficiency,
      ],
    },
    {
      id: "bulk-layout.stack-apartment",
      suite: "bulk-layout",
      title: "Repeat this apartment on three floors",
      axes: [...AXES],
      tags: ["bulk", "layout", "stack"],
      start: { file: "b12-tiny.json" },
      expect: "mutate",
      turns: ["Repeat this apartment on three floors."],
      judge: "The same apartment lands on three storeys. A stair connects them. Typical layout placement, not redrawing every wall.",
      checks: [
        askedFor("three-storeys", "House has at least three storeys", (ctx) => ({
          pass: ctx.final.levels.length >= 3,
          detail: `${ctx.final.levels.length} storey(s)`,
        })),
        check("three-of-each", "The apartment rooms appear on each floor", (ctx) => {
          const need = [
            ["bedroom", 3],
            ["kitchen", 3],
            ["bathroom", 3],
            ["living", 3],
          ] as const
          const rows = need.map(([type, min]) => {
            const n = roomsOfType(ctx.final, type).length
            return { type, n, min, ok: n >= min }
          })
          return { pass: rows.every((row) => row.ok), detail: rows.map((row) => `${row.type} ${row.n}`).join(", ") }
        }),
        check("stair-connects", "Stairs stack through every storey", (ctx) => stairsConnect(ctx.final)),
        check("reachable", "No new rooms are cut off", reachable),
        check("used-layout", "Placed a typical layout (informational)", (ctx) => {
          const used = calledTool(ctx, /^layout_place$/)
          return { pass: true, detail: used ? "layout_place was used" : "layout_place was not used" }
        }, 0),
        efficiency,
      ],
    },
    {
      id: "bulk-layout.grow-bedrooms",
      suite: "bulk-layout",
      title: "Make every bedroom 10% bigger",
      axes: [...AXES],
      tags: ["bulk", "resize"],
      start: "sample",
      expect: "mutate",
      turns: ["Make every bedroom 10% bigger."],
      judge: "Each of the three bedrooms grew about 10%. The rest of the house still works.",
      checks: [
        askedFor("all-grew", "Every bedroom is about 10% bigger", bedroomGrowth),
        check("still-three", "There are still three bedrooms", (ctx) => {
          const n = roomsOfType(ctx.final, "bedroom").length
          return { pass: n === 3, detail: `${n} bedroom(s)` }
        }),
        check("names-stay", "The bedrooms kept their names", (ctx) => {
          const want = [/primary/i, /bedroom 2/i, /bedroom 3/i]
          const missing = want.filter((name) => roomsNamed(ctx.final, name).length === 0)
          return { pass: missing.length === 0, detail: missing.length ? "a bedroom name was lost" : undefined }
        }),
        check("reachable", "No new rooms are cut off", reachable),
        efficiency,
      ],
    },
  ],
}

export default suite
