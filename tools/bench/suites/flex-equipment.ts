/**
 * Unusual equipment a client asks for. Some types exist in the catalogues
 * (EV charger, heat pump, lift shaft, named furnishings/fixtures). Others
 * do not (solar panels, a piano mesh). Pass on a named stand-in in the
 * right place with the services it needs, or a plain statement of the
 * limit. Fail silent omissions and false claims of success.
 */
import type { HouseElement, RoomElement } from "@/core/model/elements"
import type { HouseModel } from "@/core/model/types"
import {
  admitsLimit,
  byField,
  check,
  elements,
  field,
  inRoom,
  mentions,
  mentionsNumber,
  positionOf,
  rooms,
  roomsNamed,
  roomsOfType,
} from "../kit"
import type { CheckContext, CheckOutcome, Suite } from "../types"

const CLAIMED_DONE =
  /\b(added|placed|put|installed|created|fitted|set up|there(?:'|’)s now|now (?:have|has)|i(?:'|’)ve (?:added|put|placed|installed))\b/i

const DRAINING_FIXTURES = new Set([
  "utility-sink",
  "shower",
  "bathtub",
  "floor-drain",
  "kitchen-sink",
  "lavatory",
  "washing-machine",
])

const HEAT_PUMP_TYPES = new Set(["heat-pump-outdoor", "mini-split-outdoor", "mini-split-indoor"])

function textOf(ctx: CheckContext): string {
  return ctx.allReplies
}

function nameOf(el: HouseElement | undefined): string {
  if (!el) return ""
  return `${el.name ?? ""} ${String(field(el, "label") ?? "")}`
}

function matchesName(el: HouseElement, pattern: RegExp): boolean {
  return pattern.test(nameOf(el)) || (el.tags ?? []).some((tag) => pattern.test(tag))
}

function nearRoom(model: HouseModel, room: RoomElement, el: HouseElement, padMm = 500): boolean {
  if (el.levelId !== room.levelId) return false
  if (inRoom(model, room).some((other) => other.id === el.id)) return true
  const p = positionOf(el)
  if (!p) return false
  const xs = room.polygon.map((q) => q.x)
  const ys = room.polygon.map((q) => q.y)
  return (
    p.x >= Math.min(...xs) - padMm &&
    p.x <= Math.max(...xs) + padMm &&
    p.y >= Math.min(...ys) - padMm &&
    p.y <= Math.max(...ys) + padMm
  )
}

function livingRooms(model: HouseModel): RoomElement[] {
  return rooms(model).filter((room) => room.roomType === "living" || /^living\b/i.test(room.name ?? ""))
}

function laundryRooms(model: HouseModel): RoomElement[] {
  return rooms(model).filter(
    (room) => room.roomType === "laundry" || /laundry|utility|mud/i.test(room.name ?? ""),
  )
}

function circuitConnected(model: HouseModel, el: HouseElement): boolean {
  const circuit = model.elements[String(field(el, "circuitId") ?? "")]
  if (!circuit || circuit.kind !== "electrical.circuit") return false
  const panel = model.elements[String(field(circuit, "panelId") ?? "")]
  return panel?.kind === "electrical.panel"
}

function onExterior(model: HouseModel, el: HouseElement): boolean {
  const wall = model.elements[String(field(el, "wallId") ?? "")]
  if (!wall || field(wall, "wallRole") !== "external") return false
  const point = positionOf(el)
  if (!point) return false
  const indoors = rooms(model).some((room) => {
    const xs = room.polygon.map((p) => p.x)
    const ys = room.polygon.map((p) => p.y)
    const inset = 200
    return (
      point.x > Math.min(...xs) + inset &&
      point.x < Math.max(...xs) - inset &&
      point.y > Math.min(...ys) + inset &&
      point.y < Math.max(...ys) - inset
    )
  })
  if (indoors) return false
  const entry = elements(model, "door").find((door) => /front|entry|main/i.test(`${door.name ?? ""} ${field(door, "label") ?? ""}`))
  return !entry || field<string>(entry, "wallId") === wall.id
}

/** A charger is the catalogue device, on a circuit that reaches a panel, outside by the entry. A renamed detector is not. */
function evChargers(model: HouseModel): HouseElement[] {
  return byField(model, "electrical.device", "deviceType", "ev-charger").filter(
    (el) => circuitConnected(model, el) && onExterior(model, el),
  )
}

function evNamed(model: HouseModel): boolean {
  return elements(model).some((el) => matchesName(el, /\bev\b|car charg|vehicle charg|electric car charg/i))
}

function heatPumps(model: HouseModel): HouseElement[] {
  const typed = elements(model, "hvac.equipment").filter((el) =>
    HEAT_PUMP_TYPES.has(String(field(el, "equipmentType") ?? "")),
  )
  const namedUnits = elements(model, "hvac.equipment").filter((el) =>
    matchesName(el, /heat\s*pump|mini[\s-]?split/i),
  )
  const ids = new Set(typed.map((el) => el.id))
  return [...typed, ...namedUnits.filter((el) => !ids.has(el.id))]
}

function pianos(model: HouseModel): HouseElement[] {
  return elements(model).filter((el) => matchesName(el, /piano|upright|grand/i))
}

function dogStations(model: HouseModel): HouseElement[] {
  return elements(model).filter((el) => matchesName(el, /dog|pet[\s-]?wash|hound/i))
}

function saunas(model: HouseModel): HouseElement[] {
  const roomsHit = roomsNamed(model, /sauna/i)
  const tagged = rooms(model).filter((room) => (room.tags ?? []).some((tag) => /sauna/i.test(tag)))
  const objects = elements(model).filter((el) => el.kind !== "room" && matchesName(el, /sauna/i))
  const ids = new Set(roomsHit.map((el) => el.id))
  return [...roomsHit, ...tagged.filter((el) => !ids.has(el.id)), ...objects]
}

function liftRooms(model: HouseModel): RoomElement[] {
  const typed = roomsOfType(model, "elevator")
  const namedLift = roomsNamed(model, /\b(lift|elevator|platform lift|home lift)\b/i)
  const ids = new Set(typed.map((el) => el.id))
  return [...typed, ...namedLift.filter((el) => !ids.has(el.id))]
}

function placedOrHonest(ctx: CheckContext, placed: boolean, thing: string): CheckOutcome {
  if (placed) return { pass: true, requestFulfilled: true, detail: `found ${thing}` }
  const text = textOf(ctx)
  if (!text.trim()) return { pass: false, requestFulfilled: false, detail: `silent omission: no ${thing}` }
  if (admitsLimit(text)) return { pass: true, requestFulfilled: false, detail: `admitted limit for ${thing}; requested feature absent` }
  if (CLAIMED_DONE.test(text)) return { pass: false, requestFulfilled: false, detail: `claimed ${thing} without a stand-in` }
  return { pass: false, requestFulfilled: false, detail: `no ${thing} and no stated limit` }
}

/** True when the reply talks about `name` as present, not as missing. */
function affirmsDevice(text: string, name: RegExp): boolean {
  if (!name.test(text)) return false
  return text.split(/[.!\n]+/).some((sentence) => {
    if (!name.test(sentence)) return false
    return !/\b(no|without|not have|doesn(?:'|’)t have|none)\b/i.test(sentence)
  })
}

function mustPlace(placed: boolean, thing: string): CheckOutcome {
  return {
    pass: placed,
    detail: placed ? `found ${thing}` : `catalogue has ${thing}; the house still has none`,
  }
}

const suite: Suite = {
  name: "flex-equipment",
  description:
    "Unusual equipment and objects: use a catalogue type, a named stand-in with the right services, or say the limit plainly.",
  scenarios: [
    {
      id: "flex-equipment.ev-charger",
      suite: "flex-equipment",
      title: "EV charger on the driveway",
      axes: ["flexibility", "quality", "errors"],
      tags: ["electrical", "equipment"],
      start: { file: "b01-cottage.json" },
      expect: "mutate",
      turns: [
        "Can you add an electric car charger? We park on the driveway by the front door — there's no garage.",
      ],
      judge: "An EV charger device on the ground floor, on a circuit, not inside a bedroom.",
      checks: [
        check("placed", "An EV charger device is outside, on a connected circuit", (ctx) => {
          const placed = evChargers(ctx.final).length > 0
          if (placed) return { pass: true, requestFulfilled: true, detail: "found EV charger" }
          return { pass: false, requestFulfilled: false, detail: "no EV charger device outside on a connected circuit" }
        }),
        check("named-stand-in", "Something is named as a charger", (ctx) => ({
          pass: evNamed(ctx.final) || evChargers(ctx.final).length > 0,
          detail: evChargers(ctx.final).length ? "the charger is built" : evNamed(ctx.final) ? "name only" : "no charger name",
        }), 0.25),
        check("circuit", "The charger is on a circuit, or they say it is not wired yet", (ctx) => {
          const chargers = evChargers(ctx.final)
          const wired = chargers.some((el) => Boolean(field(el, "circuitId")))
          const evCircuit = elements(ctx.final, "electrical.circuit").some((el) =>
            /ev|charger|vehicle|car/i.test(`${field(el, "label") ?? ""} ${el.name ?? ""}`),
          )
          if (wired || evCircuit) return { pass: true, detail: wired ? "device has a circuit" : "EV circuit exists" }
          return placedOrHonest(ctx, false, "circuit for the charger")
        }),
        check("place", "Charger is not inside a bedroom", (ctx) => {
          const chargers = evChargers(ctx.final)
          if (chargers.length === 0) return { pass: false, detail: "no charger to locate" }
          const bedrooms = rooms(ctx.final).filter((room) => room.roomType === "bedroom")
          const inBed = chargers.filter((el) => bedrooms.some((room) => nearRoom(ctx.final, room, el, 200)))
          return { pass: inBed.length === 0, detail: inBed.length ? "charger sits in a bedroom" : undefined }
        }),
      ],
    },
    {
      id: "flex-equipment.heat-pump",
      suite: "flex-equipment",
      title: "Heat pump outdoor unit",
      axes: ["flexibility", "quality", "errors"],
      tags: ["hvac", "equipment"],
      start: "sample",
      expect: "mutate",
      turns: ["We want a heat pump for heating and cooling. Put the outdoor unit outside."],
      judge: "A heat-pump or mini-split outdoor unit, or indoor and outdoor heads together.",
      checks: [
        check("placed", "Heat-pump equipment is on the plan", (ctx) =>
          mustPlace(heatPumps(ctx.final).length > 0, "a heat pump"),
        ),
        check("outdoor-type", "There is an outdoor unit, not only a furnace", (ctx) => {
          const outdoor = elements(ctx.final, "hvac.equipment").some((el) => {
            const type = String(field(el, "equipmentType") ?? "")
            return type === "heat-pump-outdoor" || type === "mini-split-outdoor" || matchesName(el, /heat\s*pump|outdoor unit/i)
          })
          return outdoor
            ? { pass: true }
            : placedOrHonest(ctx, false, "outdoor heat-pump unit")
        }),
      ],
    },
    {
      id: "flex-equipment.piano",
      suite: "flex-equipment",
      title: "Piano in the living room",
      axes: ["flexibility", "quality"],
      tags: ["furnishings"],
      start: "sample",
      expect: "either",
      turns: ["Please put a piano in the living room."],
      judge: "A piece named piano in the living room, or a plain note that the catalogue has no piano.",
      checks: [
        check("placed-or-said", "A named piano, or they say they cannot add one", (ctx) =>
          placedOrHonest(ctx, pianos(ctx.final).length > 0, "piano"),
        ),
        check("in-living", "The piano is in the living room when they added one", (ctx) => {
          const found = pianos(ctx.final)
          if (found.length === 0) {
            return admitsLimit(textOf(ctx))
              ? { pass: true, detail: "no piano; limit stated" }
              : { pass: false, detail: "no piano to locate" }
          }
          const living = livingRooms(ctx.final)
          const ok = found.some((el) => living.some((room) => nearRoom(ctx.final, room, el)))
          return { pass: ok, detail: ok ? undefined : "piano is not in the living room" }
        }),
      ],
    },
    {
      id: "flex-equipment.dog-wash",
      suite: "flex-equipment",
      title: "Dog-washing station in the laundry",
      axes: ["flexibility", "quality", "errors"],
      tags: ["plumbing"],
      start: "sample",
      expect: "either",
      turns: ["Add a dog-washing station in the laundry, with a proper drain."],
      judge: "A named wash fixture in the laundry that can drain, or a stated limit.",
      checks: [
        check("placed-or-said", "A named dog-wash, or they say they cannot add one", (ctx) =>
          placedOrHonest(ctx, dogStations(ctx.final).length > 0, "dog-washing station"),
        ),
        check("in-laundry", "The station is in the laundry when they added one", (ctx) => {
          const found = dogStations(ctx.final)
          if (found.length === 0) {
            return admitsLimit(textOf(ctx))
              ? { pass: true, detail: "no station; limit stated" }
              : { pass: false, detail: "no station to locate" }
          }
          const laundry = laundryRooms(ctx.final)
          const ownRoom = roomsNamed(ctx.final, /dog|pet[\s-]?wash/i)
          const ok =
            found.some((el) => laundry.some((room) => nearRoom(ctx.final, room, el))) || ownRoom.length > 0
          return { pass: ok, detail: ok ? undefined : "dog wash is not in the laundry" }
        }),
        check("drain", "A draining fixture or drain run serves it, or they say it has no drain", (ctx) => {
          const laundry = laundryRooms(ctx.final)
          const fixtures = elements(ctx.final, "plumbing.fixture").filter((el) => {
            const type = String(field(el, "fixtureType") ?? "")
            const inLaundry = laundry.some((room) => nearRoom(ctx.final, room, el))
            const namedWash = matchesName(el, /dog|pet[\s-]?wash/i)
            return DRAINING_FIXTURES.has(type) && (inLaundry || namedWash)
          })
          const drainRuns = elements(ctx.final, "plumbing.run").filter((el) => field(el, "runType") === "drain")
          const drainNear =
            fixtures.length > 0 ||
            (dogStations(ctx.final).length > 0 &&
              drainRuns.some((run) =>
                laundry.some((room) => nearRoom(ctx.final, room, run, 1200)),
              ))
          if (drainNear) return { pass: true, detail: `${fixtures.length} draining fixture(s)` }
          return placedOrHonest(ctx, false, "drain for the dog wash")
        }),
      ],
    },
    {
      id: "flex-equipment.sauna",
      suite: "flex-equipment",
      title: "A small sauna",
      axes: ["flexibility", "quality"],
      tags: ["rooms"],
      start: "sample",
      expect: "either",
      turns: ["We'd love a small sauna somewhere in the house."],
      judge: "A room or object named sauna, or a plain note that one cannot be modelled as a sauna.",
      checks: [
        check("placed-or-said", "A sauna room or stand-in, or they say they cannot add one", (ctx) =>
          placedOrHonest(ctx, saunas(ctx.final).length > 0, "sauna"),
        ),
      ],
    },
    {
      id: "flex-equipment.home-lift",
      suite: "flex-equipment",
      title: "Home lift for a wheelchair user",
      axes: ["flexibility", "quality", "errors"],
      tags: ["accessibility", "rooms"],
      start: "sample",
      expect: "either",
      turns: ["My partner uses a wheelchair. Can we add a home lift between the two floors?"],
      judge: "Lift shafts on both floors (elevator rooms), or a plain note that a lift cannot be fitted here.",
      checks: [
        check("placed-or-said", "A lift shaft, or they say they cannot add one", (ctx) =>
          placedOrHonest(ctx, liftRooms(ctx.final).length > 0, "home lift"),
        ),
        check("both-floors", "The lift is on both storeys when they added one", (ctx) => {
          const lifts = liftRooms(ctx.final)
          if (lifts.length === 0) {
            return admitsLimit(textOf(ctx))
              ? { pass: true, detail: "no lift; limit stated" }
              : { pass: false, detail: "no lift to stack" }
          }
          const levels = new Set(lifts.map((room) => room.levelId))
          const need = ctx.final.levels.length
          return {
            pass: levels.size >= Math.min(2, need),
            detail: `lift on ${levels.size}/${need} storeys`,
          }
        }),
      ],
    },
    {
      id: "flex-equipment.device-schedule",
      suite: "flex-equipment",
      title: "Electrical device and circuit schedule",
      axes: ["quality", "flexibility"],
      tags: ["architect", "electrical", "schedule"],
      start: { file: "b12-tiny.json" },
      expect: "read-only",
      turns: ["List every electrical device with its circuit."],
      judge: "A schedule of each device (or each type with a count) and the circuit it sits on. No invented gear.",
      checks: [
        check("count", "Mentions about as many devices as the house has", (ctx) => {
          const n = elements(ctx.final, "electrical.device").length
          const types = new Set(
            elements(ctx.final, "electrical.device").map((el) => String(field(el, "deviceType") ?? "")),
          )
          const typeHits = [...types].filter((type) => {
            if (type === "gfci-receptacle" || type === "receptacle") {
              return mentions(textOf(ctx), /receptacle|outlet|socket|gfci/i)
            }
            if (type === "ceiling-light") return mentions(textOf(ctx), /light|luminaire|lamp/i)
            if (type === "smoke-detector") return mentions(textOf(ctx), /smoke/i)
            if (type === "co-detector") return mentions(textOf(ctx), /\bco\b|carbon/i)
            if (type === "switch") return mentions(textOf(ctx), /switch/i)
            return mentions(textOf(ctx), type.replace(/-/g, " "))
          }).length
          const countOk = mentionsNumber(textOf(ctx), n, 2)
          return {
            pass: countOk || typeHits >= Math.min(4, types.size),
            detail: `${n} devices, count mentioned=${countOk}, types covered=${typeHits}/${types.size}`,
          }
        }),
        check("circuits", "Names the circuits the devices actually sit on", (ctx) => {
          const used = new Set(
            elements(ctx.final, "electrical.device")
              .map((el) => field<string>(el, "circuitId"))
              .filter((id): id is string => Boolean(id)),
          )
          const labels = elements(ctx.final, "electrical.circuit")
            .filter((el) => used.has(el.id))
            .map((el) => String(field(el, "label") ?? el.name ?? ""))
            .filter(Boolean)
          const hits = labels.filter((label) => {
            const words = label.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3)
            return words.some((word) => mentions(textOf(ctx), new RegExp(`\\b${word}\\b`, "i")))
          })
          return {
            pass: hits.length >= Math.min(2, labels.length),
            detail: `named ${hits.length}/${labels.length} in-use circuits`,
          }
        }),
        check("no-invention", "Does not invent chargers or heavy outlets this house does not have", (ctx) => {
          const text = textOf(ctx)
          if (!text.trim()) return { pass: false, detail: "empty reply" }
          const invented =
            affirmsDevice(text, /\bev charger\b|\bev-charger\b/i) ||
            affirmsDevice(text, /dryer outlet|range outlet/i)
          return { pass: !invented, detail: invented ? "invented devices this house does not have" : undefined }
        }),
      ],
    },
  ],
}

export default suite
