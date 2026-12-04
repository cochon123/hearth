import { prismDistanceMm, prismsOverlap } from "@hearth/engine/src/core/spatial/geometry";
import { pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import { isRoom } from "@hearth/engine/src/core/model/guards";
import { type HouseModel } from "@hearth/engine/src/core/model/types";
import { ARCHITECTURAL_SPATIAL_RULES, spatialBodiesFor } from "@hearth/engine/src/systems/architecture/spatial-bodies";
import { FURNISHING_CATALOG } from "@hearth/engine/src/systems/furnishings/catalog";
import { KITCHEN_APPLIANCES, KITCHEN_LEG_MAX_MM } from "@hearth/engine/src/systems/furnishings/catalog";
import { type FurnishingElement } from "@hearth/engine/src/systems/furnishings/elements";
import { isSupplyRegister, type HvacRegisterElement } from "@hearth/engine/src/systems/hvac/elements";
import { registerRoomFor, roomsOf } from "@hearth/engine/src/systems/hvac/helpers";
import { isPlumbingFixture, type PlumbingRunElement } from "@hearth/engine/src/systems/plumbing/elements";
import { BASIS } from "./basis";
import { failed, needsInput, ok, proven, round, type Subject } from "./make";
import type { Obligation } from "./types";

const yes = { measured: 1, required: 1, unit: "yes-no" as const, test: "equals" as const, basis: BASIS.ruleOfThumb };
const no = { measured: 0, required: 1, unit: "yes-no" as const, test: "equals" as const, basis: BASIS.ruleOfThumb };







export function registerRoomOf(model: HouseModel, reg: HvacRegisterElement): Obligation {
  const s: Subject = { key: reg.id, elementIds: [reg.id], levelId: reg.levelId };
  const actual = registerRoomFor(model, roomsOf(model), reg);
  if (!isSupplyRegister(reg) || !reg.roomId) {
    if (actual) return proven("hvac.register-room", s, yes, ok("register-in-a-room"));
    return needsInput("hvac.register-room", s, no, [{ what: "register.room", elementIds: [reg.id] }], { code: "register-outside-rooms", params: {} });
  }
  const claimed = model.elements[reg.roomId];
  const agrees = !!actual && actual.id === reg.roomId && !!claimed && isRoom(claimed);
  return agrees
    ? proven("hvac.register-room", s, yes, ok("register-in-its-room"))
    : failed("hvac.register-room", s, no, { code: !claimed || !isRoom(claimed) ? "register-room-gone" : "register-in-another-room", params: {} }, { code: "move-the-register", params: {} });
}



export function furnishingFitOf(model: HouseModel, el: FurnishingElement): Obligation {
  const s: Subject = { key: el.id, elementIds: [el.id], levelId: el.levelId };
  if (!(el.objectType in FURNISHING_CATALOG)) return failed("furnishing.fit", s, no, { code: "not-in-the-collection", params: {} }, { code: "choose-a-known-piece", params: {} });
  const inside = Object.values(model.elements).some((room) => isRoom(room) && room.levelId === el.levelId && pointInPolygon(el.position, room.polygon));
  const kitchens = Object.values(model.elements).filter((room) => isRoom(room) && room.roomType === "kitchen" && room.levelId === el.levelId);
  if (KITCHEN_APPLIANCES.has(el.objectType) && kitchens.length > 0 && !kitchens.some((room) => isRoom(room) && pointInPolygon(el.position, room.polygon))) {
    return failed("furnishing.fit", s, no, { code: "appliance-outside-kitchen", params: {} }, { code: "move-into-the-kitchen", params: {} });
  }
  const sinks = Object.values(model.elements).filter(isPlumbingFixture).filter((f) => f.fixtureType === "kitchen-sink" && f.levelId === el.levelId);
  const nearest = sinks.reduce((n, sink) => Math.min(n, Math.hypot(sink.position.x - el.position.x, sink.position.y - el.position.y)), Infinity);
  if (KITCHEN_APPLIANCES.has(el.objectType) && Number.isFinite(nearest) && nearest > KITCHEN_LEG_MAX_MM) {
    return failed("furnishing.fit", s, { measured: round(nearest, 0), required: KITCHEN_LEG_MAX_MM, unit: "mm", test: "at-most", basis: BASIS.ruleOfThumb }, { code: "appliance-far-from-sink", params: {} }, { code: "move-closer-to-the-sink", params: {} });
  }
  if (!inside) return needsInput("furnishing.fit", s, no, [{ what: "furnishing.room", elementIds: [el.id] }], { code: "piece-outside-rooms", params: {} });
  return proven("furnishing.fit", s, yes, ok("piece-fits"));
}

/**
 * A pipe against the posts, beams and ducts the engine already compares it with.
 * Sharing space with a post or a beam is Hearth's own target (they must not occupy the same space), using the engine's prism test.
 * The gap to a duct is the engine's own 25 mm, not a code clause.
 */
export function pipeStructureOf(model: HouseModel, run: PlumbingRunElement): Obligation {
  const s: Subject = { key: run.id, elementIds: [run.id], levelId: run.levelId };
  const bodies = spatialBodiesFor(model);
  const pipes = bodies.filter((b) => b.elementId === run.id && b.category === "service.plumbing");
  const rules = ARCHITECTURAL_SPATIAL_RULES.filter((rule) => rule.id === "arch.spatial.mep-structure" || rule.id === "arch.spatial.mep-clearance");
  const others = bodies.filter((b) => b.elementId !== run.id && rules.some((rule) => rule.categoriesA.includes(b.category) || rule.categoriesB.includes(b.category)));
  if (pipes.length === 0 || others.length === 0) {
    return needsInput("clearance.service-structure", s, { ...no, measured: null, required: null, unit: null, test: null }, [{ what: "pipe.and-structure", elementIds: [run.id] }], { code: "clearance-not-measured", params: {} });
  }
  let least = Infinity;
  let shared = false;
  for (const pipe of pipes) {
    for (const other of others) {
      const distance = prismDistanceMm(pipe, other);
      least = Math.min(least, distance);
      for (const rule of rules) {
        const pair = (rule.categoriesA.includes(pipe.category) && rule.categoriesB.includes(other.category))
          || (rule.categoriesB.includes(pipe.category) && rule.categoriesA.includes(other.category));
        if (!pair) continue;
        const matched = rule.mode === "collision"
          ? prismsOverlap(pipe, other, rule.toleranceMm ?? 0)
          : distance + (rule.toleranceMm ?? 0) < (rule.clearanceMm ?? 0);
        if (matched) shared = true;
      }
    }
  }
  const gap = round(Number.isFinite(least) ? least : 0, 0);
  const m = { measured: shared ? 0 : 1, required: 1, unit: "yes-no" as const, test: "equals" as const, basis: BASIS.ruleOfThumb };
  return shared
    ? failed("clearance.service-structure", s, m, { code: "pipe-too-close", params: { gapMm: gap } }, { code: "move-the-pipe-clear", params: {} })
    : proven("clearance.service-structure", s, m, ok("pipe-clear", { gapMm: gap }));
}
