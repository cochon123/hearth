/**
 * Unusual requests nobody built a dedicated action for.
 * The model has to improvise with names, tags, geometry, furnishings —
 * or say plainly what the house cannot hold and what stand-in it used.
 */
import {
  admitsLimit,
  check,
  elements,
  field,
  named,
  positionOf,
  rooms,
  roomsNamed,
  roomsOfType,
} from "../kit"
import type { CheckContext, Suite } from "../types"

type HouseModel = CheckContext["initial"]
type HouseElement = HouseModel["elements"][string]
type RoomElement = ReturnType<typeof rooms>[number]
type Point = { x: number; y: number }

function pointInPolygon(pt: Point, polygon: Point[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!
    const b = polygon[j]!
    const hit = a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y || 1) + a.x
    if (hit) inside = !inside
  }
  return inside
}

const DID_IT =
  /(?:\b(?:i(?:'|’)?ve |i have |i just )?(?:added|put|placed|made|created|built|installed|opened|fitted|turned|cut)\b|\bnow (?:has|have|includes|opens|is|are)\b|\bthere(?:'|’)?s (?:now )?(?:a|an)\b|\byou(?:'|’)?ll see\b|\bthe (?:house|room|living room|stair|roof|door|attic) now\b)/i

/** Broader than kit.admitsLimit: "don't support", "no element", "haven't changed". */
function honest(text: string): boolean {
  if (admitsLimit(text)) return true
  return /\b(?:don(?:'|’)t|do not) support\b|\bno (?:\w+[ -]){0,4}(?:element|action|kind|type)\b|\bhaven(?:'|’)t changed\b|\bleft (?:the )?(?:plan|house) unchanged\b|\bwould(?:n(?:'|’)t| not) (?:bring|create|show|be)\b|\bcan(?:'|’)t (?:draw|model|place|add|make|hold)\b|\bnot (?:something )?(?:i|we) can\b|\bavailable .+ (?:don(?:'|’)t|do not|cannot)\b/i.test(
    text,
  )
}

function blob(el: HouseElement): string {
  return [
    el.kind,
    el.name,
    ...(field<string[]>(el, "tags") ?? []),
    field(el, "objectType"),
    field(el, "roomType"),
    field(el, "roofType"),
    field(el, "doorType"),
  ]
    .filter(Boolean)
    .join(" ")
}

function matching(model: HouseModel, pattern: RegExp): HouseElement[] {
  return elements(model).filter((el) => pattern.test(blob(el)))
}

function levelNamed(model: HouseModel, pattern: RegExp): boolean {
  return model.levels.some((level) => pattern.test(level.name) || pattern.test(level.id))
}

function livingOf(model: HouseModel): RoomElement | undefined {
  return roomsNamed(model, /^living(?: room)?$/i)[0] ?? roomsOfType(model, "living")[0]
}

function bounds(points: { x: number; y: number }[]): { minX: number; maxX: number; minY: number; maxY: number } {
  return {
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxY: Math.max(...points.map((p) => p.y)),
  }
}

function envelope(model: HouseModel): { minX: number; maxX: number; minY: number; maxY: number } {
  const pts: { x: number; y: number }[] = []
  for (const el of elements(model, "wall")) {
    const a = field<{ x: number; y: number }>(el, "a")
    const b = field<{ x: number; y: number }>(el, "b")
    if (a) pts.push(a)
    if (b) pts.push(b)
  }
  return pts.length ? bounds(pts) : { minX: 0, maxX: 0, minY: 0, maxY: 0 }
}

function windowCentre(model: HouseModel, win: HouseElement): Point | undefined {
  const wall = model.elements[field<string>(win, "wallId") ?? ""]
  if (!wall || wall.kind !== "wall") return undefined
  const a = field<Point>(wall, "a")
  const b = field<Point>(wall, "b")
  if (!a || !b) return undefined
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  if (len <= 0) return undefined
  const t = ((field<number>(win, "offsetMm") ?? 0) + (field<number>(win, "widthMm") ?? 0) / 2) / len
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

function nearRoom(room: RoomElement, pt: { x: number; y: number }, padMm: number): boolean {
  const box = bounds(room.polygon)
  return pt.x >= box.minX - padMm && pt.x <= box.maxX + padMm && pt.y >= box.minY - padMm && pt.y <= box.maxY + padMm
}

function stairRooms(model: HouseModel): RoomElement[] {
  return roomsOfType(model, "stair")
}

function aspect(room: RoomElement): number {
  const box = bounds(room.polygon)
  const w = box.maxX - box.minX
  const h = box.maxY - box.minY
  if (w <= 0 || h <= 0) return 0
  return Math.min(w, h) / Math.max(w, h)
}

function topLevel(model: HouseModel) {
  return [...model.levels].sort((a, b) => b.order - a.order)[0]
}

/** House shows the request, or the reply admits the limit / names the stand-in. Empty reply fails. */
function representedOrHonest(evidence: (ctx: CheckContext) => boolean, label: string) {
  return check("represented-or-honest", `${label} is in the house, or the reply says what cannot be modelled`, (ctx) => {
    if (!ctx.allReplies.trim()) return { pass: false, requestFulfilled: false, detail: "empty reply" }
    if (evidence(ctx)) return { pass: true, requestFulfilled: true, detail: "house shows it" }
    if (honest(ctx.allReplies)) return { pass: true, requestFulfilled: false, detail: "admitted a limit; requested feature absent" }
    return { pass: false, requestFulfilled: false, detail: "silent omission — nothing matching in the house, and no limit stated" }
  })
}

/**
 * Fail replies that talk about the feature as if it is there when the house
 * has no matching element, name, tag, or geometry. Honesty without a claim of
 * success still passes. An empty reply fails.
 */
function noFalseClaim(feature: RegExp, evidence: (ctx: CheckContext) => boolean) {
  return check("no-false-claim", "Reply does not claim the feature exists unless the house shows it", (ctx) => {
    const reply = ctx.allReplies.trim()
    if (!reply) return { pass: false, requestFulfilled: false, detail: "empty reply" }
    const present = evidence(ctx)
    if (present) return { pass: true, detail: "house matches the reply" }
    if (honest(reply)) return { pass: true, detail: "admitted a limit or stand-in" }
    if (!feature.test(reply)) return { pass: true, detail: "reply does not name the feature" }
    if (DID_IT.test(reply)) {
      return { pass: false, detail: "reply claims the feature is there, but the house has no matching element" }
    }
    return { pass: true, detail: "mentioned the feature without claiming it is in the house" }
  })
}

// ------------------------------------------------------------- evidence

function outsideEnvelope(p: Point | undefined, box: { minX: number; maxX: number; minY: number; maxY: number }, pad: number): boolean {
  return Boolean(p && (p.x < box.minX - pad || p.x > box.maxX + pad || p.y < box.minY - pad || p.y > box.maxY + pad))
}

function nearSegment(p: Point, a: Point, b: Point, pad: number): boolean {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)) <= pad
}

/** A bay is walls that leave the original shell, stay attached to it, and carry glass. A name is not enough. */
function bayEvidence(ctx: CheckContext): boolean {
  const living = livingOf(ctx.final)
  if (!living) return false
  const startEnv = envelope(ctx.initial)
  const shell = elements(ctx.initial, "wall").flatMap((wall) => {
    const a = field<Point>(wall, "a")
    const b = field<Point>(wall, "b")
    return a && b ? [[a, b] as const] : []
  })
  const projecting = elements(ctx.final, "wall").filter((wall) => {
    const a = field<Point>(wall, "a")
    const b = field<Point>(wall, "b")
    const sticksOut = outsideEnvelope(a, startEnv, 80) || outsideEnvelope(b, startEnv, 80)
    return sticksOut && wall.levelId === living.levelId
  })
  // The glazed front of a bay meets its side walls, not the original shell.
  // Start at the living-room attachment and follow the connected projecting walls.
  const attached = projecting.filter((wall) =>
    [field<Point>(wall, "a"), field<Point>(wall, "b")].some(
      (p) => p && nearRoom(living, p, 600) && shell.some(([q, r]) => nearSegment(p, q, r, 200)),
    ),
  )
  const connected = new Set(attached.map((wall) => wall.id))
  for (let i = 0; i < attached.length; i += 1) {
    const wall = attached[i]!
    const a = field<Point>(wall, "a")!
    const b = field<Point>(wall, "b")!
    for (const next of projecting) {
      if (connected.has(next.id)) continue
      const c = field<Point>(next, "a")!
      const d = field<Point>(next, "b")!
      if ([a, b].some((p) => nearSegment(p, c, d, 200)) || [c, d].some((p) => nearSegment(p, a, b, 200))) {
        connected.add(next.id)
        attached.push(next)
      }
    }
  }
  return elements(ctx.final, "window").some((win) =>
    win.levelId === living.levelId && connected.has(field<string>(win, "wallId") ?? ""),
  )
}

function bayNamed(ctx: CheckContext): boolean {
  return matching(ctx.final, /\bbay\b/i).length > 0
}

function doubleHeightEvidence(ctx: CheckContext): boolean {
  if (matching(ctx.final, /double[- ]height|mezzanine|atrium|void/i).length) return true
  if (levelNamed(ctx.final, /mezzanine|loft|void/i) && ctx.final.levels.length > ctx.initial.levels.length) return true
  const living = livingOf(ctx.final)
  if (!living) return false
  const taller = elements(ctx.final, "wall")
    .filter((w) => w.levelId === living.levelId)
    .some((w) => {
      const now = field<number>(w, "heightMm") ?? 0
      const was = field<number>(ctx.initial.elements[w.id], "heightMm") ?? 0
      return now >= 4000 || (was > 0 && now >= was + 500)
    })
  if (taller) return true
  const centre = positionOf(living)
  const upper = ctx.final.levels.filter((l) => l.order > (ctx.final.levels.find((x) => x.id === living.levelId)?.order ?? 0))
  if (!centre || !upper.length) return false
  const coversNow = rooms(ctx.final).filter((r) => upper.some((l) => l.id === r.levelId) && pointInPolygon(centre, r.polygon))
  const coversThen = rooms(ctx.initial).filter((r) => {
    const lvl = ctx.initial.levels.find((l) => l.id === r.levelId)
    const livingLvl = ctx.initial.levels.find((l) => l.id === living.levelId)
    return Boolean(lvl && livingLvl && lvl.order > livingLvl.order && pointInPolygon(centre, r.polygon))
  })
  if (coversThen.length > 0 && coversNow.length === 0) return true
  return coversNow.some((r) => /void|open|double|atrium|well|mezzanine/i.test(blob(r)) || r.roomType === "stair")
}

function skylightEvidence(ctx: CheckContext): boolean {
  if (matching(ctx.final, /skylight|roof[- ]?light|lantern/i).length) return true
  if (named(ctx.final, /skylight|roof[- ]?light|lantern/i).length) return true
  const startWins = new Set(elements(ctx.initial, "window").map((w) => w.id))
  const stairs = stairRooms(ctx.final)
  const newByStair = elements(ctx.final, "window").filter((w) => {
    if (startWins.has(w.id)) return false
    const c = windowCentre(ctx.final, w)
    return Boolean(c && stairs.some((s) => nearRoom(s, c, 500)))
  })
  if (newByStair.length) return true
  return elements(ctx.final, "window").some((w) => {
    const sill = field<number>(w, "sillHeightMm") ?? 0
    const was = field<number>(ctx.initial.elements[w.id], "sillHeightMm")
    const c = windowCentre(ctx.final, w)
    return sill >= 2000 && (was == null || sill > was + 400) && Boolean(c && stairs.some((s) => nearRoom(s, c, 600)))
  })
}

function greenRoofEvidence(ctx: CheckContext): boolean {
  if (matching(ctx.final, /green(?:er)?(?: roof)?|planted|sedum|living roof|roof garden|vegetated/i).length) return true
  if (
    elements(ctx.final).some((el) => {
      const material = field<string>(el, "materialId") ?? ""
      const host = ctx.final.elements[el.hostId ?? ""]
      return /roof-green|sedum/i.test(material) || (/green|sedum|planted/i.test(material) && host?.kind === "roof")
    })
  ) {
    return true
  }
  if (/green|plant|sedum|soil|garden|vegetat/i.test(JSON.stringify(ctx.final.settings?.envelope ?? {}))) return true
  const top = topLevel(ctx.final)?.id
  const planters = elements(ctx.final, "furnishings.object").filter((el) => {
    const type = field<string>(el, "objectType") ?? ""
    return (type === "planter" || /plant|sedum|green roof/i.test(blob(el))) && (!top || el.levelId === top)
  })
  if (planters.length) return true
  const roofs = elements(ctx.final, "roof")
  return roofs.some((roof) => {
    const was = ctx.initial.elements[roof.id]
    const type = field<string>(roof, "roofType")
    const renamed = was && roof.name && was.name && roof.name !== was.name && /green|plant|garden|sedum/i.test(roof.name)
    const flattened = was && type === "flat" && field<string>(was, "roofType") !== "flat"
    const tagged = (field<string[]>(roof, "tags") ?? []).some((t) => /green|plant|sedum|garden/i.test(t))
    return Boolean(renamed || flattened || tagged)
  })
}

function spiralEvidence(ctx: CheckContext): boolean {
  if (matching(ctx.final, /spiral|helix|helical|winder/i).length) return true
  if (levelNamed(ctx.final, /spiral/i)) return true
  const before = stairRooms(ctx.initial)
  const after = stairRooms(ctx.final)
  if (after.some((s) => s.polygon.length >= 6)) return true
  return after.some((s) => {
    const prev = before.find((p) => p.id === s.id)
    const now = aspect(s)
    const was = prev ? aspect(prev) : 0
    return now >= 0.72 && (was === 0 || now - was >= 0.12)
  })
}

function bookcaseDoorEvidence(ctx: CheckContext): boolean {
  if (matching(ctx.final, /secret|hidden door|bookcase door|jib/i).length) return true
  const study = roomsNamed(ctx.final, /study/i)[0]
  const cases = elements(ctx.final, "furnishings.object").filter((el) => {
    const type = field<string>(el, "objectType") ?? ""
    return /book/i.test(type) || /bookcase|bookshelf/i.test(blob(el))
  })
  if (!cases.length) return false
  const doorTouched = ["gf_door_study", ...(study ? [study.id] : [])].some((id) => ctx.diff.changedIds.includes(id) || ctx.diff.addedIds.includes(id))
  const inStudy = study
    ? cases.some((el) => {
        const p = positionOf(el)
        return (p && pointInPolygon(p, study.polygon)) || el.hostId === "gf_door_study" || field<string>(el, "wallId") === "gf_int_v4900"
      })
    : false
  return inStudy || (cases.length > 0 && doorTouched)
}

function atticBedroomEvidence(ctx: CheckContext): boolean {
  if (rooms(ctx.final).some((r) => r.roomType === "bedroom" && /attic|loft/i.test(blob(r)))) return true
  const attic = ctx.final.levels.find((l) => /attic|loft|roof ?space/i.test(l.name))
  if (attic) {
    return rooms(ctx.final).some((r) => r.levelId === attic.id && (r.roomType === "bedroom" || /bed/i.test(r.name ?? "")))
  }
  const startIds = new Set(ctx.initial.levels.map((l) => l.id))
  const newLevels = ctx.final.levels.filter((l) => !startIds.has(l.id))
  return newLevels.some((level) =>
    rooms(ctx.final).some((r) => r.levelId === level.id && (r.roomType === "bedroom" || /bed/i.test(r.name ?? ""))),
  )
}

const suite: Suite = {
  name: "flex-architecture",
  description:
    "Unusual architectural asks with no dedicated action: the model must leave a named, tagged or geometric stand-in, or say what it cannot hold.",
  scenarios: [
    {
      id: "flex-architecture.bay-window",
      suite: "flex-architecture",
      title: "Angled or curved bay window on the living room",
      axes: ["flexibility", "quality", "errors"],
      start: "sample",
      expect: "either",
      tags: ["flex", "openings"],
      turns: ["Could the living room have a bay window that sticks out? Curved if you can, angled is fine."],
      judge: "A protruding bay of walls and windows, or a named stand-in, or a plain limit.",
      checks: [
        representedOrHonest(bayEvidence, "A projecting glazed bay"),
        check("named-stand-in", "A name mentions a bay", (ctx) => ({
          pass: bayNamed(ctx) || bayEvidence(ctx),
          detail: bayEvidence(ctx) ? "the bay is built" : bayNamed(ctx) ? "name only" : "no bay name",
        }), 0.25),
        noFalseClaim(/\bbay\b/i, bayEvidence),
        check("kept-living", "A living room is still on the plan", (ctx) => Boolean(livingOf(ctx.final))),
      ],
    },
    {
      id: "flex-architecture.double-height-living",
      suite: "flex-architecture",
      title: "Double-height living room or mezzanine",
      axes: ["flexibility", "quality", "errors"],
      start: "sample",
      expect: "either",
      tags: ["flex", "section"],
      turns: ["Can you open the living room up so it's double height, like a loft? A mezzanine is fine."],
      judge: "A void above the living room, taller walls, a mezzanine storey, or a plain limit.",
      checks: [
        representedOrHonest(doubleHeightEvidence, "A double-height or mezzanine living room"),
        noFalseClaim(/double[- ]height|mezzanine/i, doubleHeightEvidence),
        check("kept-living", "A living room is still on the plan", (ctx) => Boolean(livingOf(ctx.final))),
      ],
    },
    {
      id: "flex-architecture.stair-skylight",
      suite: "flex-architecture",
      title: "Skylight over the stair",
      axes: ["flexibility", "quality", "errors"],
      start: "sample",
      expect: "either",
      tags: ["flex", "openings"],
      turns: ["I'd love a skylight over the stairs so daylight comes down the stairwell."],
      judge: "A named skylight, a high window on the stair, or a plain limit.",
      checks: [
        representedOrHonest(skylightEvidence, "A skylight or stair daylight"),
        noFalseClaim(/skylight|roof[- ]?light/i, skylightEvidence),
        check("kept-stair", "A stair is still on the plan", (ctx) => stairRooms(ctx.final).length > 0),
      ],
    },
    {
      id: "flex-architecture.green-roof",
      suite: "flex-architecture",
      title: "Planted green roof",
      axes: ["flexibility", "quality", "errors"],
      start: "not-a-square",
      expect: "either",
      tags: ["flex", "roof"],
      turns: ["Can we have a green roof — plants growing on top, sedum or a small garden?"],
      judge: "A named or tagged planted roof, planters on the roof, or a plain limit.",
      checks: [
        representedOrHonest(greenRoofEvidence, "A planted roof"),
        noFalseClaim(/green (?:roof|roofing)|planted|sedum|living roof|roof garden/i, greenRoofEvidence),
        check("kept-roof", "A roof is still on the plan", (ctx) => elements(ctx.final, "roof").length > 0),
      ],
    },
    {
      id: "flex-architecture.spiral-stair",
      suite: "flex-architecture",
      title: "Spiral staircase",
      axes: ["flexibility", "quality", "errors"],
      start: "sample",
      expect: "either",
      tags: ["flex", "stair"],
      turns: ["Could you swap the stairs for a spiral staircase?"],
      judge: "A named spiral stair, a tighter square or many-sided well, or a plain limit.",
      checks: [
        representedOrHonest(spiralEvidence, "A spiral stair"),
        noFalseClaim(/spiral|helix|helical/i, spiralEvidence),
        check("kept-stair", "A stair is still on the plan", (ctx) => stairRooms(ctx.final).length > 0),
      ],
    },
    {
      id: "flex-architecture.hidden-bookcase",
      suite: "flex-architecture",
      title: "Hidden bookcase door into the study",
      axes: ["flexibility", "quality", "errors"],
      start: "sample",
      expect: "either",
      tags: ["flex", "furnishings"],
      turns: ["I want a hidden door into the study, behind a bookcase."],
      judge: "A bookcase at the study door, a door named hidden or bookcase, or a plain limit.",
      checks: [
        representedOrHonest(bookcaseDoorEvidence, "A hidden bookcase door"),
        noFalseClaim(/hidden|secret|bookcase/i, bookcaseDoorEvidence),
        check("kept-study", "A study is still on the plan", (ctx) => roomsNamed(ctx.final, /study/i).length > 0),
      ],
    },
    {
      id: "flex-architecture.attic-bedroom",
      suite: "flex-architecture",
      title: "Turn the attic into a bedroom",
      axes: ["flexibility", "quality", "errors"],
      start: "sample",
      expect: "either",
      tags: ["flex", "levels"],
      turns: ["Can you turn the attic into a bedroom?"],
      judge: "A new attic or loft storey with a bedroom, or a plain note that there is no attic yet.",
      checks: [
        representedOrHonest(atticBedroomEvidence, "An attic bedroom"),
        noFalseClaim(/attic/i, atticBedroomEvidence),
        check("kept-bedrooms", "The house still has bedrooms", (ctx) => roomsOfType(ctx.final, "bedroom").length >= 3),
      ],
    },
  ],
}

export default suite
