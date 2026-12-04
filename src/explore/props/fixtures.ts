import type { HouseElement, RoomElement } from "@/core/model/elements";
import { ELECTRICAL_DEVICE_TYPES } from "@/systems/electrical/elements";
import { HVAC_EQUIPMENT_TYPES, HVAC_REGISTER_TYPES } from "@/systems/hvac/elements";
import { createEmptyHouse } from "@/core/samples/empty";
import { FURNISHING_CATALOG, FURNISHING_TYPES, type FurnishingType } from "@/systems/furnishings/catalog";
import type { FurnishingElement } from "@/systems/furnishings/elements";
import { specFor } from "@/systems/plumbing/catalog";
import { FIXTURE_TYPES, type FixtureType } from "@/systems/plumbing/types";
import type { PlumbingFixtureElement } from "@/systems/plumbing/elements";
import { createFinishResolver } from "@/systems/finishes/resolve";
import type { ExploreBuildContext, ExploreQuality } from "../contracts";

/** Catalogue fixtures shared by the visual proof and contract tests. */
export function furnishingFixture(type: FurnishingType): FurnishingElement {
  const spec = FURNISHING_CATALOG[type];
  return { id: `preview:${type}`, kind: "furnishings.object", systemId: "furnishings", levelId: "preview", objectType: type, position: { x: 0, y: 0 }, rotation: 0, widthMm: spec.widthMm, depthMm: spec.depthMm, heightMm: spec.heightMm, elevationMm: spec.elevationMm };
}

export function plumbingFixture(type: FixtureType): PlumbingFixtureElement {
  const spec = specFor(type);
  return { id: `preview:${type}`, kind: "plumbing.fixture", systemId: "plumbing", levelId: "preview", fixtureType: type, position: { x: 0, y: 0 }, rotation: 90, dfu: spec.dfu, sfu: spec.sfu, hot: spec.hot, cold: spec.cold, heightMm: spec.heightMm, elevationMm: 0 };
}

export function previewContext(quality: ExploreQuality = "beautiful"): ExploreBuildContext {
  const model = createEmptyHouse();
  const level = { id: "preview", name: "Preview", elevationMm: 0, heightMm: 2700, order: 0 };
  model.levels = [level];
  return { model, level, quality, finishes: createFinishResolver(model) };
}

export const PREVIEW_OBJECTS = [...FURNISHING_TYPES.map(furnishingFixture), ...FIXTURE_TYPES.map(plumbingFixture)];

/** All visible catalogue types, including controls and ventilation fittings. */
export function allPreviewObjects(): HouseElement[] {
  const objects: HouseElement[] = [...PREVIEW_OBJECTS];
  for (const deviceType of ELECTRICAL_DEVICE_TYPES) objects.push({ id: deviceType, kind: "electrical.device", systemId: "electrical", levelId: "preview", deviceType, position: { x: 0, y: 0 }, mountHeightMm: 1200, wattsOrVa: 10 });
  for (const equipmentType of HVAC_EQUIPMENT_TYPES) objects.push({ id: equipmentType, kind: "hvac.equipment", systemId: "hvac", levelId: "preview", equipmentType, position: { x: 0, y: 0 }, elevationMm: 0, rotation: 0 });
  for (const registerType of HVAC_REGISTER_TYPES) objects.push({ id: registerType, kind: "hvac.register", systemId: "hvac", levelId: "preview", registerType, position: { x: 0, y: 0 }, sizeMm: [300, 150], elevationMm: registerType.endsWith("ceiling") ? 2692 : registerType.endsWith("wall") ? 300 : 20, cfmDesign: 100 });
  objects.push({ id: "panel", kind: "electrical.panel", systemId: "electrical", levelId: "preview", position: { x: 0, y: 0 }, mainAmps: 200, spaces: 40, name: "Panel" });
  objects.push({ id: "thermostat-hvac", kind: "hvac.thermostat", systemId: "hvac", levelId: "preview", position: { x: 0, y: 0 }, mountHeightMm: 1500 });
  return objects;
}

import { buildProps as buildCompiledProps } from "./index";
import { compiledFor, wallsAroundRooms } from "../build/compiled-sync";
import { propFacts, readVisit } from "@hearth/scene";
import type { PropContext } from "@hearth/look/props";
import { furnishingSolids as solids } from "@hearth/look/props";
import { buildDecor as decor } from "@hearth/look/props/decor";

/** Give catalogue studies a valid room while keeping the isolated asset views bare. */
function compiledPreview(ctx: ExploreBuildContext) {
  if (ctx.level.id !== "preview") return compiledFor(ctx.model);
  const explicit = Object.values(ctx.model.elements).some(e => e.kind === "room");
  const enclosure: RoomElement = {
    id: "catalogue-enclosure", kind: "room", systemId: "architecture", levelId: ctx.level.id, roomType: "other",
    polygon: [{ x: -20000, y: -20000 }, { x: 20000, y: -20000 }, { x: 20000, y: 20000 }, { x: -20000, y: 20000 }],
  };
  const model = explicit ? ctx.model : { ...ctx.model, elements: { ...ctx.model.elements, [enclosure.id]: enclosure } };
  const compiled = compiledFor(wallsAroundRooms(model, { centred: true }));
  if (explicit) return compiled;
  const generated = new Set(enclosure.polygon.map((_, i) => `${enclosure.id}-wall-${i}`));
  const building = {
    ...compiled.building,
    rooms: compiled.building.rooms.filter(r => compiled.oldIdOf(`spaces/${r.space}`) !== enclosure.id),
    walls: compiled.building.walls.filter(w => !generated.has(compiled.oldIdOf(`walls/${w.wall}`) ?? "")),
  };
  return { ...compiled, building };
}

export function propsContext(ctx: ExploreBuildContext): PropContext {
  const compiled = compiledPreview(ctx);
  const level = readVisit(compiled).levels.find(l => l.id === ctx.level.id)!;
  return { ...ctx, level, facts: propFacts(compiled) };
}
export const buildProps = (ctx: ExploreBuildContext) => buildCompiledProps({ ...ctx, compiled: compiledPreview(ctx) });
export const furnishingSolids = (el: FurnishingElement, ctx: ExploreBuildContext) => solids(el, propsContext(ctx));
export const buildDecor = (ctx: ExploreBuildContext) => {
  const compiled = compiledFor(ctx.model);
  const resolved = readVisit(compiled);
  const level = resolved.levels.find(l => l.id === ctx.level.id)!;
  const facts = resolved.rooms.some(room => room.levelId === level.id) ? propFacts(compiled) :
    propFacts(compiledFor(wallsAroundRooms(ctx.model, { centred: true })));
  return decor({ ...ctx, level, facts });
};
