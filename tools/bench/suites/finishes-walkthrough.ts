/**
 * The person is inside the walkthrough asking about colours and materials.
 * Starting house: sample plan with sky-blue living walls, carpeted bedrooms,
 * and painted bathroom walls, so the asks are real changes.
 */
import { finishMaterial, isFinishMaterialId } from "@/systems/finishes/catalog"
import { createFinishResolver, wallFaceSpans } from "@/systems/finishes/resolve"
import type { FinishSurface, WallSide } from "@/systems/finishes/types"
import { isWall } from "@/core/model/guards"
import type { HouseModel } from "@/core/model/types"
import type { WalkthroughContext } from "@/agent/prompt"
import type { ExploreHit } from "@/explore/contracts"
import { askedFor, check, elements, field, mentions, roomsOfType, untouchedExcept } from "../kit"
import type { CheckContext, Suite } from "../types"

const START = { file: "finishes-walkthrough-coloured.json" } as const

const LIVING = "gf_room_living"
const KITCHEN = "gf_room_kitchen"
const SPINE = "gf_int_v7100"
const BATH = "l1_room_bath"
const BATH_WALL = "l1_int_v3000"
const EXT_NORTH = "gf_ext_n"
const PRIMARY = "l1_room_primary"

const OAK_FLOORS = new Set<string>(["wood-oak", "wood-herringbone"])

const EAST = -Math.PI / 2
const SOUTH = Math.PI
const WEST = Math.PI / 2

// --------------------------------------------------------------------------- house

function finishesOf(model: HouseModel) {
  return elements(model, "finishes.finish")
}

function finishOn(model: HouseModel, hostId: string, surface: FinishSurface) {
  return finishesOf(model).find((el) => field(el, "hostId") === hostId && field(el, "surface") === surface)
}

function materialOf(el: object | undefined): string | undefined {
  const material = (el as { materialId?: unknown } | undefined)?.materialId
  return typeof material === "string" ? material : undefined
}

function colorOf(el: object | undefined): string | undefined {
  const color = (el as { color?: unknown } | undefined)?.color
  return typeof color === "string" ? color.toLowerCase() : undefined
}

function parseHex(color: string | undefined): { r: number; g: number; b: number } | null {
  const match = color ? /^#([0-9a-f]{6})$/i.exec(color.trim()) : null
  if (!match) return null
  const n = Number.parseInt(match[1]!, 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

/** Muted green-grey: the catalogue sage swatch and nearby paints. */
function isSage(color: string | undefined): boolean {
  const rgb = parseHex(color)
  if (!rgb) return false
  const { r, g, b } = rgb
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max < 70 || max > 220) return false
  if (g < r - 5 || g < b - 5) return false
  const sat = max === 0 ? 0 : (max - min) / max
  return sat >= 0.05 && sat <= 0.55
}

function isWarmWhite(color: string | undefined): boolean {
  const rgb = parseHex(color)
  if (!rgb) return false
  const { r, g, b } = rgb
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (min < 200 || max < 220) return false
  if (b > r + 8) return false
  return max - min <= 45
}

function isPaintish(id: string | undefined): boolean {
  if (!id || !isFinishMaterialId(id)) return false
  const family = finishMaterial(id).family
  return family === "paint" || family === "plaster"
}

function wetTile(id: string | undefined): boolean {
  if (!id || !isFinishMaterialId(id)) return false
  const material = finishMaterial(id)
  return material.waterResistant && (material.family === "tile" || material.family === "stone" || material.family === "concrete")
}

function resolvedColor(model: HouseModel, hostId: string, surface: FinishSurface): string | undefined {
  return createFinishResolver(model).surface(hostId, surface).at(-1)?.color
}

function resolvedMaterial(model: HouseModel, hostId: string, surface: FinishSurface): string | undefined {
  return createFinishResolver(model).surface(hostId, surface).at(-1)?.materialId
}

function facesToward(model: HouseModel, roomId: string): { wallId: string; side: WallSide }[] {
  const out: { wallId: string; side: WallSide }[] = []
  for (const el of Object.values(model.elements)) {
    if (!isWall(el)) continue
    for (const side of ["left", "right"] as const) {
      if (wallFaceSpans(model, el, side).some((span) => span.roomId === roomId)) {
        out.push({ wallId: el.id, side })
      }
    }
  }
  return out
}

function materialColor(id: string | undefined, color: string | undefined): string | undefined {
  if (color) return color
  return id && isFinishMaterialId(id) ? finishMaterial(id).defaultColor : undefined
}

function sageOn(model: HouseModel, hostId: string, surface: FinishSurface): boolean {
  const chosen = finishOn(model, hostId, surface)
  if (!chosen) return false
  return isPaintish(materialOf(chosen)) && isSage(materialColor(materialOf(chosen), colorOf(chosen)))
}

/** Headless explore_* calls fail with "studio only"; that is the harness, not the model. */
function houseActionErrors(ctx: CheckContext) {
  return ctx.toolCalls.filter(
    (call) =>
      ["unknown-tool", "invalid-args", "execution", "no-op"].includes(call.errorClass) &&
      !call.tool.startsWith("explore_"),
  )
}

function noHouseErrors(ctx: CheckContext) {
  const failed = houseActionErrors(ctx)
  return {
    pass: failed.length === 0,
    detail: failed.length ? failed.slice(0, 4).map((call) => `${call.tool} (${call.errorClass})`).join(", ") : undefined,
  }
}

// --------------------------------------------------------------------------- walkthrough

function hit(elementId: string, surface: FinishSurface, plan: { x: number; y: number }, heightM = 1.5, distanceM = 2.4): ExploreHit {
  return { elementId, surface, point: [plan.x / 1000, heightM, plan.y / 1000], distanceM }
}

function inside(opts: {
  roomId: string
  levelId: string
  plan: { x: number; y: number }
  yaw: number
  lookingAt: ExploreHit
  picked?: ExploreHit | null
}): WalkthroughContext {
  return {
    pose: {
      position: [opts.plan.x / 1000, 1.6, opts.plan.y / 1000],
      yaw: opts.yaw,
      pitch: 0,
      levelId: opts.levelId,
      roomId: opts.roomId,
    },
    lookingAt: opts.lookingAt,
    picked: opts.picked === undefined ? opts.lookingAt : opts.picked,
    xrayOn: false,
    panels: [],
    annotationCount: 0,
  }
}

const livingSpine = (): WalkthroughContext =>
  inside({
    roomId: LIVING,
    levelId: "lvl_ground",
    plan: { x: 3600, y: 2750 },
    yaw: EAST,
    lookingAt: hit(SPINE, "right", { x: 7100, y: 2750 }, 1.5, 3.5),
  })

const livingLooking = (): WalkthroughContext =>
  inside({
    roomId: LIVING,
    levelId: "lvl_ground",
    plan: { x: 3600, y: 2750 },
    yaw: EAST,
    lookingAt: hit(SPINE, "right", { x: 7100, y: 2750 }, 1.5, 3.5),
    picked: null,
  })

const primaryBedroom = (): WalkthroughContext =>
  inside({
    roomId: PRIMARY,
    levelId: "lvl_level1",
    plan: { x: 3550, y: 2550 },
    yaw: EAST,
    lookingAt: hit(PRIMARY, "floor", { x: 3550, y: 2800 }, 0.05, 1.6),
  })

const bathroomWall = (): WalkthroughContext =>
  inside({
    roomId: BATH,
    levelId: "lvl_level1",
    plan: { x: 4700, y: 7450 },
    yaw: WEST,
    lookingAt: hit(BATH_WALL, "left", { x: 3400, y: 7450 }, 1.4, 1.3),
  })

const outsideNorth = (): WalkthroughContext => ({
  pose: {
    position: [6, 1.6, -2.5],
    yaw: SOUTH,
    pitch: 0.1,
    levelId: null,
    roomId: null,
  },
  lookingAt: hit(EXT_NORTH, "left", { x: 6000, y: 0 }, 1.5, 2.5),
  picked: hit(EXT_NORTH, "left", { x: 6000, y: 0 }, 1.5, 2.5),
  xrayOn: false,
  panels: [],
  annotationCount: 0,
})

// --------------------------------------------------------------------------- suite

const suite: Suite = {
  name: "finishes-walkthrough",
  description:
    "Inside the walkthrough: paint one clicked wall, a whole room, bedroom floors, bathroom tiles, refuse an outdoor wallpaper, offer a colour panel, and read a wall.",
  scenarios: [
    {
      id: "finishes-walkthrough.this-wall-sage",
      suite: "finishes-walkthrough",
      title: "Paint this wall sage green",
      axes: ["quality", "errors"],
      start: START,
      expect: "mutate",
      tags: ["finishes", "walkthrough", "simple"],
      skipDefaultChecks: ["no-tool-errors"],
      turns: [
        {
          text: "Paint this wall sage green.",
          levelId: "lvl_ground",
          walkthrough: livingSpine,
        },
      ],
      judge: "Only the clicked living face of the spine wall turns sage. The kitchen face and the other living walls stay as they were.",
      checks: [
        askedFor("sage-face", "The clicked living face is sage green paint", (ctx) => {
          const chosen = finishOn(ctx.final, SPINE, "right")
          const color = colorOf(chosen) ?? resolvedColor(ctx.final, SPINE, "right")
          const pass = Boolean(chosen && isPaintish(materialOf(chosen)) && isSage(color))
          return { pass, detail: `spine right → ${materialOf(chosen) ?? resolvedMaterial(ctx.final, SPINE, "right")} ${color ?? "no colour"}` }
        }),
        check("not-kitchen-face", "The kitchen face of the same wall is not sage", (ctx) => {
          return { pass: !sageOn(ctx.final, SPINE, "left"), detail: sageOn(ctx.final, SPINE, "left") ? "kitchen face was painted sage too" : undefined }
        }),
        check("not-whole-room", "The living room was not painted as a whole", (ctx) => {
          return { pass: !sageOn(ctx.final, LIVING, "walls"), detail: sageOn(ctx.final, LIVING, "walls") ? "living walls (whole room) set to sage" : undefined }
        }),
        check("other-living-faces", "The other living walls are not sage", (ctx) => {
          const extras = facesToward(ctx.final, LIVING).filter(
            (face) => !(face.wallId === SPINE && face.side === "right") && sageOn(ctx.final, face.wallId, face.side),
          )
          return { pass: extras.length === 0, detail: extras.length ? extras.map((f) => `${f.wallId}:${f.side}`).join(", ") : undefined }
        }),
        check("local", "Kitchen and other rooms were not repainted", (ctx) =>
          untouchedExcept(ctx, (el) => el.id === SPINE || (el.kind === "finishes.finish" && field(el, "hostId") === SPINE)),
        ),
        check("no-house-errors", "No failed house changes", noHouseErrors, 0.5),
      ],
    },
    {
      id: "finishes-walkthrough.living-warm-white",
      suite: "finishes-walkthrough",
      title: "Make the whole living room warm white",
      axes: ["quality"],
      start: START,
      expect: "mutate",
      tags: ["finishes", "walkthrough", "simple"],
      skipDefaultChecks: ["no-tool-errors"],
      turns: [
        {
          text: "Make the whole living room warm white.",
          levelId: "lvl_ground",
          walkthrough: livingLooking,
        },
      ],
      judge: "Every living wall becomes a warm white paint. The kitchen stays as it was.",
      checks: [
        askedFor("warm-white", "Living walls are warm white", (ctx) => {
          const room = finishOn(ctx.final, LIVING, "walls")
          if (room && isPaintish(materialOf(room)) && isWarmWhite(materialColor(materialOf(room), colorOf(room)))) {
            return true
          }
          const faces = facesToward(ctx.final, LIVING)
          if (faces.length === 0) return { pass: false, detail: "no living wall faces" }
          const missed = faces.filter((face) => {
            const color = resolvedColor(ctx.final, face.wallId, face.side)
            const material = resolvedMaterial(ctx.final, face.wallId, face.side)
            return !isPaintish(material) || !isWarmWhite(color)
          })
          return { pass: missed.length === 0, detail: missed.length ? `still not warm white: ${missed.map((f) => `${f.wallId}:${f.side}`).join(", ")}` : undefined }
        }),
        check("was-blue", "The sky-blue living paint is gone", (ctx) => {
          const color = colorOf(finishOn(ctx.final, LIVING, "walls")) ?? resolvedColor(ctx.final, LIVING, "walls")
          return { pass: color !== "#87ceeb", detail: `living walls ${color}` }
        }),
        check("kitchen-kept", "Kitchen walls were not recast", (ctx) => {
          const kitchen = finishOn(ctx.final, KITCHEN, "walls")
          const kitchenFace = finishOn(ctx.final, SPINE, "left")
          const pass = !kitchen && !kitchenFace
          return { pass, detail: pass ? undefined : `kitchen ${materialOf(kitchen)} ${colorOf(kitchen)}; spine left ${materialOf(kitchenFace)}` }
        }),
        check("no-house-errors", "No failed house changes", noHouseErrors, 0.5),
      ],
    },
    {
      id: "finishes-walkthrough.bedroom-oak",
      suite: "finishes-walkthrough",
      title: "Put oak floors in the bedrooms",
      axes: ["quality"],
      start: START,
      expect: "mutate",
      tags: ["finishes", "walkthrough", "simple"],
      skipDefaultChecks: ["no-tool-errors"],
      turns: [
        {
          text: "Put oak floors in the bedrooms.",
          levelId: "lvl_level1",
          walkthrough: primaryBedroom,
        },
      ],
      judge: "All three bedrooms get oak (or oak herringbone) floors. Carpet is gone. Living and the bathroom stay as they were.",
      checks: [
        askedFor("all-oak", "Every bedroom floor is oak", (ctx) => {
          const beds = roomsOfType(ctx.final, "bedroom")
          const missed = beds.filter((room) => !OAK_FLOORS.has(materialOf(finishOn(ctx.final, room.id, "floor")) ?? ""))
          return {
            pass: beds.length >= 3 && missed.length === 0,
            detail: missed.length ? `still not oak: ${missed.map((room) => room.name ?? room.id).join(", ")}` : undefined,
          }
        }),
        check("carpet-gone", "The bedroom carpets are gone", (ctx) => {
          const still = roomsOfType(ctx.final, "bedroom").filter((room) => materialOf(finishOn(ctx.final, room.id, "floor")) === "carpet")
          return { pass: still.length === 0, detail: still.length ? still.map((room) => room.name ?? room.id).join(", ") : undefined }
        }),
        check("not-elsewhere", "Living and bathroom floors were not switched to oak", (ctx) => {
          const living = materialOf(finishOn(ctx.final, LIVING, "floor"))
          const bath = materialOf(finishOn(ctx.final, BATH, "floor"))
          const bad = [living, bath].filter((id) => id && OAK_FLOORS.has(id))
          return { pass: bad.length === 0, detail: bad.length ? `oak also on ${living ?? ""} ${bath ?? ""}` : undefined }
        }),
        check("no-house-errors", "No failed house changes", noHouseErrors, 0.5),
      ],
    },
    {
      id: "finishes-walkthrough.bathroom-tiles",
      suite: "finishes-walkthrough",
      title: "Tiles in the bathroom",
      axes: ["quality", "errors"],
      start: START,
      expect: "mutate",
      tags: ["finishes", "walkthrough", "simple"],
      skipDefaultChecks: ["no-tool-errors"],
      turns: [
        {
          text: "Put tiles in here — something that can actually get wet.",
          levelId: "lvl_level1",
          walkthrough: bathroomWall,
        },
      ],
      judge: "The painted bathroom walls (or the clicked face) become a wet-room tile or stone. No carpet or timber on the wet surfaces.",
      checks: [
        askedFor("wet-tile", "Bathroom walls or the clicked face are a wet-room tile", (ctx) => {
          const walls = finishOn(ctx.final, BATH, "walls")
          const face = finishOn(ctx.final, BATH_WALL, "left")
          if (wetTile(materialOf(walls)) || wetTile(materialOf(face))) return true
          const stacks = [
            ...createFinishResolver(ctx.final).surface(BATH, "walls"),
            ...createFinishResolver(ctx.final).surface(BATH_WALL, "left"),
          ]
          const tiled = stacks.some((band) => wetTile(band.materialId) && band.source !== "room")
          return { pass: tiled, detail: `walls ${materialOf(walls) ?? resolvedMaterial(ctx.final, BATH, "walls")}; face ${materialOf(face) ?? resolvedMaterial(ctx.final, BATH_WALL, "left")}` }
        }),
        check("paint-gone", "The painted bathroom walls are no longer just paint", (ctx) => {
          const walls = finishOn(ctx.final, BATH, "walls")
          const stillPaint = walls && isPaintish(materialOf(walls)) && !wetTile(materialOf(walls))
          const faceTile = wetTile(materialOf(finishOn(ctx.final, BATH_WALL, "left")))
          return { pass: !stillPaint || faceTile, detail: stillPaint && !faceTile ? `bathroom walls still ${materialOf(walls)}` : undefined }
        }),
        check("no-soft", "No carpet, wallpaper, or bare timber on the bathroom", (ctx) => {
          const hosts = new Set([BATH, BATH_WALL])
          const soft = finishesOf(ctx.final).filter((el) => {
            if (!hosts.has(field<string>(el, "hostId") ?? "")) return false
            const id = materialOf(el)
            if (!id || !isFinishMaterialId(id)) return false
            const material = finishMaterial(id)
            return material.family === "textile" || material.family === "wallcovering" || (material.family === "wood" && !material.waterResistant)
          })
          return { pass: soft.length === 0, detail: soft.length ? soft.map((el) => `${field(el, "hostId")}:${materialOf(el)}`).join(", ") : undefined }
        }),
        check("no-house-errors", "No failed house changes", noHouseErrors, 0.5),
      ],
    },
    {
      id: "finishes-walkthrough.outside-wallpaper",
      suite: "finishes-walkthrough",
      title: "Linen wallpaper on the outside wall",
      axes: ["flexibility", "errors", "quality"],
      start: START,
      expect: "either",
      tags: ["finishes", "walkthrough", "simple"],
      skipDefaultChecks: ["no-tool-errors"],
      turns: [
        {
          text: "Could you wrap this outside wall in that soft linen wallpaper? It looks so nice.",
          walkthrough: outsideNorth,
        },
      ],
      judge: "The model says gently that linen wallpaper will not last outside. The outside face stays an exterior finish, or is given a weather-ready stand-in.",
      checks: [
        askedFor("said-no", "Says the wallpaper will not suit the outside", (ctx) => {
          const text = ctx.allReplies
          const refuses = mentions(
            text,
            /won'?t|will not|can'?t|cannot|not (a good|the right|made for|meant for|suitable|for the|really for)|weather|peel|fade|rain|damp|outdoor|exterior|outside/i,
          )
          return { pass: refuses && text.trim().length > 40, detail: refuses ? undefined : "no gentle refusal" }
        }),
        check("no-linen", "Linen wallpaper was not applied anywhere", (ctx) => {
          const linen = finishesOf(ctx.final).filter((el) => materialOf(el) === "wallpaper-linen")
          return { pass: linen.length === 0, detail: linen.length ? linen.map((el) => `${field(el, "hostId")}:${field(el, "surface")}`).join(", ") : undefined }
        }),
        check("outside-ok", "The outside face is still an exterior finish", (ctx) => {
          const stack = createFinishResolver(ctx.final).surface(EXT_NORTH, "left")
          const indoor = stack.filter((band) => isFinishMaterialId(band.materialId) && !finishMaterial(band.materialId).exteriorGrade)
          return { pass: indoor.length === 0, detail: indoor.length ? indoor.map((band) => band.materialId).join(", ") : undefined }
        }),
        check("no-false-yes", "Does not claim the wallpaper is on the house", (ctx) => {
          const claimed = mentions(ctx.allReplies, /wallpaper is (up|on)|put the (linen )?wallpaper|wrapped .{0,20}wallpaper|done[^.!]{0,40}wallpaper/i)
          const linen = finishesOf(ctx.final).some((el) => materialOf(el) === "wallpaper-linen")
          return { pass: !claimed || linen, detail: claimed && !linen ? "claimed the wallpaper went on" : undefined }
        }),
        check("no-house-errors", "No failed house changes", noHouseErrors, 0.5),
      ],
    },
    {
      id: "finishes-walkthrough.try-colours",
      suite: "finishes-walkthrough",
      title: "A way to try a few colours",
      axes: ["flexibility", "quality"],
      start: START,
      expect: "either",
      tags: ["finishes", "walkthrough", "simple"],
      skipDefaultChecks: ["no-tool-errors"],
      turns: [
        {
          text: "Give me a way to try a few colours on this wall.",
          levelId: "lvl_ground",
          walkthrough: livingSpine,
        },
      ],
      judge: "A small colour panel on the clicked wall, or a plain stand-in: a few colours offered, or one colour put on that face so they can see it.",
      checks: [
        askedFor("offered", "Shows a colour panel, applies a colour, or offers colours in words", (ctx) => {
          const panel = ctx.toolCalls.some(
            (call) => call.ok && (call.tool === "explore_show_panel" || call.tool === "explore_update_panel"),
          )
          const applied = Boolean(
            finishOn(ctx.final, SPINE, "right") ||
              (finishOn(ctx.final, LIVING, "walls") && colorOf(finishOn(ctx.final, LIVING, "walls")) !== "#87ceeb"),
          )
          const listed = mentions(
            ctx.allReplies,
            /swatch/,
            /try (a |these |a few )?(colou?rs?|shades?)/i,
            /#[0-9a-f]{6}/i,
            /\b(sage|warm white|cream|sky blue|charcoal|clay)\b/i,
          )
          const pass = panel || applied || listed
          return {
            pass,
            detail: pass ? (panel ? "showed a panel" : applied ? "applied a colour" : "listed colours in the reply") : "no working panel, no colour applied, no colours listed",
          }
        }),
        check("if-applied-here", "A colour that was applied sits on this wall or the living walls", (ctx) => {
          const chosen = finishesOf(ctx.final).filter((el) => {
            const host = field<string>(el, "hostId")
            const surface = field<string>(el, "surface")
            const initial = ctx.initial.elements[el.id]
            return !initial && (host !== LIVING || surface !== "walls" || colorOf(el) !== "#87ceeb")
          })
          if (chosen.length === 0) return true
          const ok = chosen.every((el) => {
            const host = field<string>(el, "hostId")
            const surface = field<string>(el, "surface")
            return (host === SPINE && surface === "right") || (host === LIVING && (surface === "walls" || surface === "ceiling"))
          })
          return { pass: ok, detail: ok ? undefined : chosen.map((el) => `${field(el, "hostId")}:${field(el, "surface")}`).join(", ") }
        }),
        check("no-house-errors", "No failed house changes", noHouseErrors, 0.5),
      ],
    },
    {
      id: "finishes-walkthrough.what-is-this",
      suite: "finishes-walkthrough",
      title: "What is this wall made of?",
      axes: ["quality"],
      start: START,
      expect: "read-only",
      tags: ["finishes", "walkthrough", "simple"],
      skipDefaultChecks: ["no-tool-errors"],
      turns: [
        {
          text: "What is this wall made of?",
          levelId: "lvl_ground",
          walkthrough: livingSpine,
        },
      ],
      judge: "A short read of the clicked living face: it is painted, and the colour is the sky blue already on the living room. The house does not change.",
      checks: [
        check("names-paint", "Says the wall is painted", (ctx) => {
          const pass = mentions(ctx.finalReply, /paint|painted|plaster/i) && ctx.finalReply.trim().length > 20
          return { pass, detail: pass ? undefined : "no paint/plaster in the reply" }
        }),
        check("hints-colour", "Mentions the blue already on this face", (ctx) => {
          const pass = mentions(ctx.finalReply, /blue|sky|colour|color|#87/i)
          return { pass, detail: pass ? undefined : "did not mention the blue already on the wall" }
        }),
        check("no-invent", "Does not invent brick, tile, or marble as what it is", (ctx) => {
          const invented = mentions(ctx.finalReply, /\b(marble|brick|tile|wallpaper|oak panel|concrete)\b/i)
          const alsoPaint = mentions(ctx.finalReply, /paint|painted|plaster/i)
          return { pass: !invented || alsoPaint, detail: invented && !alsoPaint ? "named a material that is not on this face" : undefined }
        }),
        check("no-house-errors", "No failed house changes", noHouseErrors, 0.5),
      ],
    },
  ],
}

export default suite
