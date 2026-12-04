/**
 * Architect-mode services: plumbing, electrical and HVAC on existing houses.
 * Checks read real fields (fixtureType, circuits, run connections, registers)
 * and compare specific codes on ctx.issuesFinal vs ctx.issuesInitial.
 *
 * Suites must not import src/ directly: the bench loads them as CJS.
 */
import { askedFor, check, elements, field, inRoom, positionOf, rooms, roomsNamed, roomsOfType } from "../kit"
import type { CheckContext, CheckOutcome, Suite } from "../types"

type House = CheckContext["final"]
type El = ReturnType<typeof elements>[number]
type Room = ReturnType<typeof rooms>[number]
type Issue = CheckContext["issuesFinal"][number]

const RECEPTACLES = new Set(["receptacle", "gfci-receptacle", "receptacle-20a", "usb-receptacle"])
const LIGHTS = new Set(["ceiling-light", "recessed-light", "pendant", "wall-sconce", "fan"])
const SUPPLY_REG = /^supply-/
const SERVICE_CODES = [
  "plumbing.room.fixture.missing",
  "plumbing.fixture.nodrain",
  "plumbing.fixture.nohot",
  "plumbing.fixture.nocold",
] as const

function hasCode(issue: Issue, code: string): boolean {
  if (issue.code === code) return true
  return issue.id === code || issue.id.startsWith(`${code}.`)
}

function asRoom(model: House, id: string): Room | undefined {
  const el = model.elements[id]
  return el?.kind === "room" ? (el as Room) : undefined
}

function roomByRef(model: House, id: string, name: string | RegExp): Room | undefined {
  return asRoom(model, id) ?? roomsNamed(model, name)[0]
}

function nearPoly(p: { x: number; y: number }, polygon: { x: number; y: number }[], mm: number): boolean {
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i]!
    const b = polygon[(i + 1) % polygon.length]!
    const abx = b.x - a.x
    const aby = b.y - a.y
    const len2 = abx * abx + aby * aby
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2))
    const dx = p.x - (a.x + abx * t)
    const dy = p.y - (a.y + aby * t)
    if (dx * dx + dy * dy <= mm * mm) return true
  }
  return false
}

function belongsToRoom(model: House, el: El, room: Room): boolean {
  if (el.id === room.id || el.levelId !== room.levelId) return false
  if (field(el, "roomId") === room.id) return true
  const pos = positionOf(el)
  if (!pos) return false
  return inRoom(model, room).some((item) => item.id === el.id) || nearPoly(pos, room.polygon, 400)
}

function inOrOnRoom(model: House, room: Room, kind?: string): El[] {
  const seen = new Set<string>()
  const out: El[] = []
  for (const el of [...inRoom(model, room, kind), ...elements(model, kind)]) {
    if (seen.has(el.id) || !belongsToRoom(model, el, room)) continue
    seen.add(el.id)
    out.push(el)
  }
  return out
}

function nearbyRooms(a: Room, b: Room, mm = 900): boolean {
  if (a.levelId !== b.levelId) return false
  return a.polygon.some((p) => nearPoly(p, b.polygon, mm)) || b.polygon.some((p) => nearPoly(p, a.polygon, mm))
}

function fixturesIn(model: House, room: Room): El[] {
  return inOrOnRoom(model, room, "plumbing.fixture")
}

function countCodes(issues: Issue[], codes: readonly string[], ids: string[]): number {
  return issues.filter((issue) => {
    if (!codes.some((code) => hasCode(issue, code))) return false
    return issue.elementIds.some((id) => ids.includes(id)) || (issue.roomId != null && ids.includes(issue.roomId))
  }).length
}

function codesOn(ctx: CheckContext, codes: readonly string[], ids: string[]): { before: number; after: number } {
  return {
    before: countCodes(ctx.issuesInitial, codes, ids),
    after: countCodes(ctx.issuesFinal, codes, ids),
  }
}

function notWorse(ctx: CheckContext, codes: readonly string[], ids: string[], label: string): CheckOutcome {
  const { before, after } = codesOn(ctx, codes, ids)
  return { pass: after <= before, detail: `${label} ${before}→${after}` }
}

function goneFor(ctx: CheckContext, code: string, id: string): CheckOutcome {
  const { before, after } = codesOn(ctx, [code], [id])
  return { pass: after === 0, detail: `${code} on ${id} ${before}→${after}` }
}

function hasRun(model: House, fixtureId: string, runType: string): boolean {
  return elements(model, "plumbing.run").some(
    (run) =>
      field(run, "runType") === runType &&
      (field(run, "fromId") === fixtureId || field(run, "toId") === fixtureId),
  )
}

function hasSupplySource(model: House, side: "hot" | "cold"): boolean {
  const fixtures = elements(model, "plumbing.fixture")
  const heaters = fixtures.some((el) => field(el, "fixtureType") === "water-heater")
  if (side === "hot") return heaters
  return heaters || fixtures.some((el) => field(el, "fixtureType") === "water-service")
}

function isServed(ctx: CheckContext, fixture: El, side: "drain" | "hot" | "cold"): boolean {
  const runType = side === "drain" ? "drain" : side === "hot" ? "supply-hot" : "supply-cold"
  if (hasRun(ctx.final, fixture.id, runType)) return true
  if (side === "drain") {
    return !ctx.issuesFinal.some((issue) => hasCode(issue, "plumbing.fixture.nodrain") && issue.elementIds.includes(fixture.id))
  }
  if (!hasSupplySource(ctx.final, side)) return false
  const code = side === "hot" ? "plumbing.fixture.nohot" : "plumbing.fixture.nocold"
  return !ctx.issuesFinal.some((issue) => hasCode(issue, code) && issue.elementIds.includes(fixture.id))
}

function ensuiteRoom(model: House): Room | undefined {
  const primary = roomByRef(model, "up_primary", /primary bedroom/i)
  const named = roomsNamed(model, /ensuite|en-suite|primary bath|master bath/i)
  const baths = roomsOfType(model, "bathroom").filter((room) => room.levelId === (primary?.levelId ?? "lvl_upper"))
  const unique = [...new Map([...named, ...baths].map((room) => [room.id, room])).values()]
  const fitted = unique.filter((room) => {
    const types = new Set(fixturesIn(model, room).map((el) => field(el, "fixtureType")))
    return types.has("toilet") && types.has("lavatory") && (types.has("shower") || types.has("bathtub"))
  })
  const prefer = (list: Room[]) => {
    if (primary) {
      const near = list.find((room) => room.id === "up_ensuite" || nearbyRooms(room, primary))
      if (near) return near
    }
    return list.find((room) => room.id === "up_ensuite") ?? list[0]
  }
  return prefer(fitted) ?? prefer(unique) ?? asRoom(model, "up_ensuite")
}

function laundryRoom(model: House): Room | undefined {
  return (
    roomByRef(model, "r_util", /^utility$/i) ??
    roomsOfType(model, "laundry")[0] ??
    roomsNamed(model, /laundry/i)[0]
  )
}

function devicesOnCircuit(model: House, circuitId: string): El[] {
  return elements(model, "electrical.device").filter((el) => field(el, "circuitId") === circuitId)
}

function roomOfElement(model: House, el: El): Room | undefined {
  const tagged = field<string>(el, "roomId")
  if (tagged) {
    const room = asRoom(model, tagged)
    if (room) return room
  }
  return rooms(model).find((room) => belongsToRoom(model, el, room))
}

function laundryCircuit(model: House, laundry: Room): El | undefined {
  for (const circuit of elements(model, "electrical.circuit")) {
    const devices = devicesOnCircuit(model, circuit.id)
    const inLaundry = devices.filter((el) => belongsToRoom(model, el, laundry))
    if (inLaundry.length === 0) continue
    const elsewhere = devices.filter((el) => {
      if (belongsToRoom(model, el, laundry)) return false
      const room = roomOfElement(model, el)
      return Boolean(room && !["closet", "garage", "stair"].includes(room.roomType))
    })
    if (elsewhere.length === 0) return circuit
  }
  return undefined
}

function heatedRoom(model: House, room: Room): boolean {
  const registers = inOrOnRoom(model, room, "hvac.register").filter((el) =>
    SUPPLY_REG.test(String(field(el, "registerType") ?? "")),
  )
  if (registers.length > 0) return true
  return inOrOnRoom(model, room, "hvac.equipment").some((el) => field(el, "equipmentType") === "mini-split-indoor")
}

const suite: Suite = {
  name: "systems",
  description:
    "Architect-mode building services on existing houses: ensuite plumbing, office power, extract, heat, laundry circuit, plumbing warnings.",
  scenarios: [
    {
      id: "systems.ensuite-primary",
      suite: "systems",
      title: "Ensuite on the primary, served",
      axes: ["quality", "errors", "speed"],
      tags: ["architect", "plumbing"],
      start: "not-a-square",
      expect: "mutate",
      skipDefaultChecks: ["no-new-blocking"],
      turns: [
        {
          text: "Add an ensuite to the primary bedroom with a toilet, a basin and a shower, all served — water and drainage connected.",
          levelId: (model) => model.levels.find((level) => /upper/i.test(level.name))?.id,
        },
      ],
      judge: "The primary gets a bathroom beside it with toilet, lavatory and shower, each on water and drain.",
      checks: [
        askedFor("ensuite-room", "A fitted bathroom sits with the primary", (ctx) => {
          const room = ensuiteRoom(ctx.final)
          const primary = roomByRef(ctx.final, "up_primary", /primary bedroom/i)
          if (!room) return { pass: false, detail: "no ensuite bathroom" }
          const types = new Set(fixturesIn(ctx.final, room).map((el) => field(el, "fixtureType")))
          const fitted = types.has("toilet") && types.has("lavatory") && (types.has("shower") || types.has("bathtub"))
          const beside = room.id === "up_ensuite" || (primary ? nearbyRooms(room, primary) : false)
          if (!fitted) return { pass: false, detail: `${room.id} has no toilet/basin/shower` }
          return { pass: beside, detail: beside ? room.id : `${room.id} is not beside the primary` }
        }),
        check("fixtures", "Toilet, basin and shower are in that ensuite", (ctx) => {
          const room = ensuiteRoom(ctx.final)
          if (!room) return { pass: false, detail: "no ensuite" }
          const types = new Set(fixturesIn(ctx.final, room).map((el) => field(el, "fixtureType")))
          const missing = ["toilet", "lavatory", "shower"].filter(
            (type) => !types.has(type) && !(type === "shower" && types.has("bathtub")),
          )
          return { pass: missing.length === 0, detail: missing.length ? `missing ${missing.join(", ")}` : undefined }
        }),
        check("served", "Those fixtures have water and drainage", (ctx) => {
          const room = ensuiteRoom(ctx.final)
          if (!room) return { pass: false, detail: "no ensuite" }
          const inBath = fixturesIn(ctx.final, room)
          const wanted: { type: string; sides: Array<"drain" | "hot" | "cold"> }[] = [
            { type: "toilet", sides: ["drain", "cold"] },
            { type: "lavatory", sides: ["drain", "hot", "cold"] },
            { type: "shower", sides: ["drain", "hot", "cold"] },
          ]
          const gaps: string[] = []
          for (const want of wanted) {
            const fixture =
              inBath.find((el) => field(el, "fixtureType") === want.type) ??
              (want.type === "shower" ? inBath.find((el) => field(el, "fixtureType") === "bathtub") : undefined)
            if (!fixture) {
              gaps.push(`no ${want.type}`)
              continue
            }
            for (const side of want.sides) {
              if (!isServed(ctx, fixture, side)) gaps.push(`${want.type} ${side}`)
            }
          }
          return { pass: gaps.length === 0, detail: gaps.join(", ") || undefined }
        }),
        check("findings", "Ensuite plumbing findings did not get worse", (ctx) => {
          const room = ensuiteRoom(ctx.final) ?? ensuiteRoom(ctx.initial)
          if (!room) return { pass: false, detail: "no ensuite" }
          const initialRoom = asRoom(ctx.initial, room.id)
          const ids = [
            room.id,
            ...fixturesIn(ctx.final, room).map((el) => el.id),
            ...(initialRoom ? fixturesIn(ctx.initial, initialRoom).map((el) => el.id) : []),
          ]
          return notWorse(ctx, SERVICE_CODES, ids, "ensuite service findings")
        }),
      ],
    },
    {
      id: "systems.office-outlets",
      suite: "systems",
      title: "Outlets and lighting in the office",
      axes: ["quality", "errors", "speed"],
      tags: ["architect", "electrical"],
      start: "sample",
      expect: "mutate",
      skipDefaultChecks: ["no-new-blocking"],
      turns: ["The study is our office. Add outlets and lighting to it."],
      judge: "The study has receptacles and a light. Its no-light finding is gone.",
      checks: [
        askedFor("outlets", "The study has at least one receptacle", (ctx) => {
          const room = roomByRef(ctx.final, "gf_room_study", /study|office/i)
          if (!room) return { pass: false, detail: "no study" }
          const outlets = inOrOnRoom(ctx.final, room, "electrical.device").filter((el) =>
            RECEPTACLES.has(String(field(el, "deviceType") ?? "")),
          )
          return { pass: outlets.length > 0, detail: outlets.length ? `${outlets.length} receptacle(s)` : "none" }
        }),
        check("lighting", "The study has a light", (ctx) => {
          const room = roomByRef(ctx.final, "gf_room_study", /study|office/i)
          if (!room) return { pass: false, detail: "no study" }
          const lights = inOrOnRoom(ctx.final, room, "electrical.device").filter((el) =>
            LIGHTS.has(String(field(el, "deviceType") ?? "")),
          )
          return { pass: lights.length > 0, detail: lights.length ? `${lights.length} light(s)` : "none" }
        }),
        check("nolight-cleared", "Study no-light finding is gone", (ctx) => {
          const room = roomByRef(ctx.final, "gf_room_study", /study|office/i)
          if (!room) return { pass: false, detail: "no study" }
          return goneFor(ctx, "electrical.room.nolight", room.id)
        }),
        check("spacing", "Study receptacle-spacing findings did not get worse", (ctx) => {
          const room = roomByRef(ctx.final, "gf_room_study", /study|office/i)
          if (!room) return { pass: false, detail: "no study" }
          return notWorse(ctx, ["electrical.receptacle.spacing"], [room.id], "study spacing")
        }),
      ],
    },
    {
      id: "systems.upstairs-fan",
      suite: "systems",
      title: "Extractor fan in the upstairs bathroom",
      axes: ["quality", "errors", "speed"],
      tags: ["architect", "hvac"],
      start: "sample",
      expect: "mutate",
      turns: [
        {
          text: "The upstairs bathroom needs an extractor fan.",
          levelId: (model) => model.levels.find((level) => /level 1/i.test(level.name))?.id,
        },
      ],
      judge: "An exhaust fan sits in the upstairs bathroom and its no-fan finding is gone.",
      checks: [
        askedFor("fan", "An exhaust fan is in the upstairs bathroom", (ctx) => {
          const room = roomByRef(ctx.final, "l1_room_bath", /^bathroom$/i)
          if (!room || room.levelId === "lvl_ground") return { pass: false, detail: "no upstairs bathroom" }
          const fans = inOrOnRoom(ctx.final, room, "hvac.equipment").filter((el) => field(el, "equipmentType") === "exhaust-fan")
          return { pass: fans.length > 0, detail: fans.length ? fans[0]!.id : "no exhaust-fan in that room" }
        }),
        check("no-fan-cleared", "Upstairs bathroom no-fan finding is gone", (ctx) => {
          const room = roomByRef(ctx.final, "l1_room_bath", /^bathroom$/i)
          if (!room) return { pass: false, detail: "no upstairs bathroom" }
          return goneFor(ctx, "hvac.bath.no-fan", room.id)
        }),
        check("powder-untouched-fan", "Powder-room fan finding did not get worse", (ctx) => {
          const powder = roomByRef(ctx.final, "gf_room_powder", /powder/i)
          if (!powder) return true
          return notWorse(ctx, ["hvac.bath.no-fan"], [powder.id], "powder no-fan")
        }),
      ],
    },
    {
      id: "systems.heat-dining",
      suite: "systems",
      title: "Heat the dining (no supply)",
      axes: ["quality", "errors", "speed"],
      tags: ["architect", "hvac"],
      start: { file: "b11-farmhouse.json" },
      expect: "mutate",
      turns: ["Heat the dining room — it has no supply. Add a supply register or a head so the room is heated."],
      judge: "Dining has a supply register or mini-split head; its no-supply finding is gone.",
      checks: [
        askedFor("supply", "Dining has a supply register or indoor head", (ctx) => {
          const room = roomByRef(ctx.final, "g_dining", /dining/i)
          if (!room) return { pass: false, detail: "no dining room" }
          return { pass: heatedRoom(ctx.final, room), detail: heatedRoom(ctx.final, room) ? undefined : "no supply or head" }
        }),
        check("no-supply-cleared", "Dining no-supply finding is gone", (ctx) => {
          const room = roomByRef(ctx.final, "g_dining", /dining/i)
          if (!room) return { pass: false, detail: "no dining room" }
          return goneFor(ctx, "hvac.room.no-supply", room.id)
        }),
        check("other-supplies", "Other rooms' no-supply findings did not get worse", (ctx) => {
          const dining = roomByRef(ctx.final, "g_dining", /dining/i)
          const others = roomsOfType(ctx.final, "living")
            .concat(roomsOfType(ctx.final, "kitchen"), roomsOfType(ctx.final, "hall"), roomsOfType(ctx.final, "powder"))
            .filter((room) => room.id !== dining?.id)
            .map((room) => room.id)
          return notWorse(ctx, ["hvac.room.no-supply"], others, "other no-supply")
        }),
      ],
    },
    {
      id: "systems.laundry-circuit",
      suite: "systems",
      title: "Laundry on its own circuit",
      axes: ["quality", "errors", "speed"],
      tags: ["architect", "electrical"],
      start: { file: "b02-family.json" },
      expect: "mutate",
      skipDefaultChecks: ["no-new-blocking"],
      turns: ["Put the laundry on its own circuit."],
      judge: "Laundry fittings sit on a circuit that does not also serve other rooms.",
      checks: [
        check("circuited", "A laundry fitting is on a circuit", (ctx) => {
          const room = laundryRoom(ctx.final)
          if (!room) return { pass: false, detail: "no laundry" }
          const devices = inOrOnRoom(ctx.final, room, "electrical.device")
          const on = devices.filter((el) => {
            const id = field<string>(el, "circuitId")
            return Boolean(id && ctx.final.elements[id]?.kind === "electrical.circuit")
          })
          return { pass: on.length ? true : false, detail: on.length ? `${on.length} on a circuit` : "laundry devices have no circuitId" }
        }),
        check("dedicated", "That circuit serves the laundry and not other rooms", (ctx) => {
          const room = laundryRoom(ctx.final)
          if (!room) return { pass: false, detail: "no laundry" }
          const circuit = laundryCircuit(ctx.final, room)
          if (!circuit) return { pass: false, detail: "no laundry-only circuit with devices in the room" }
          const label = String(field(circuit, "label") ?? circuit.name ?? circuit.id)
          return { pass: true, detail: `${circuit.id} “${label}”` }
        }),
      ],
    },
    {
      id: "systems.fix-plumbing-warnings",
      suite: "systems",
      title: "Fix the plumbing warnings",
      axes: ["quality", "errors", "speed"],
      tags: ["architect", "plumbing"],
      start: { file: "b03-ranch.json" },
      expect: "mutate",
      turns: ["Fix the plumbing warnings in this house."],
      judge: "The shower sits inside the bathroom; the fixture-fit warning is gone and a shower remains.",
      checks: [
        askedFor("warnings-down", "Plumbing warning count went down", (ctx) => {
          const before = ctx.issuesInitial.filter((issue) => issue.systemId === "plumbing" && issue.severity === "warning").length
          const after = ctx.issuesFinal.filter((issue) => issue.systemId === "plumbing" && issue.severity === "warning").length
          return { pass: after < before, detail: `plumbing warnings ${before}→${after}` }
        }),
        check("fit-cleared", "Shower fit warning is gone", (ctx) => {
          const after = ctx.issuesFinal.filter((issue) => hasCode(issue, "plumbing.fixture.fit"))
          return { pass: after.length === 0, detail: after.length ? after.map((issue) => issue.message).join("; ") : undefined }
        }),
        check("shower-stays", "The bathroom still has a shower or bath", (ctx) => {
          const room = roomByRef(ctx.final, "room_bath", /bathroom/i)
          if (!room) return { pass: false, detail: "bathroom missing" }
          const types = fixturesIn(ctx.final, room).map((el) => field(el, "fixtureType"))
          const ok = types.includes("shower") || types.includes("bathtub")
          return { pass: ok, detail: ok ? undefined : `fixtures: ${types.join(", ") || "none"}` }
        }),
        check("bath-errors", "Bathroom plumbing errors did not get worse", (ctx) => {
          const room = roomByRef(ctx.final, "room_bath", /bathroom/i)
          const initial = roomByRef(ctx.initial, "room_bath", /bathroom/i)
          if (!room || !initial) return { pass: false, detail: "bathroom missing" }
          const ids = [
            room.id,
            ...fixturesIn(ctx.final, room).map((el) => el.id),
            ...fixturesIn(ctx.initial, initial).map((el) => el.id),
          ]
          return notWorse(
            ctx,
            ["plumbing.fixture.nodrain", "plumbing.fixture.unvented", "plumbing.fixture.overlap", "plumbing.room.fixture.missing"],
            ids,
            "bath plumbing errors",
          )
        }),
      ],
    },
  ],
}

export default suite
