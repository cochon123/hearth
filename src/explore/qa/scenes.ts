import { buildSite, readVisit } from "@hearth/scene";
import { Box3, Vector3 } from "three";
import type { HouseElement, WallElement, DoorElement, RoofElement } from "@/core/model/elements";
import { specFor } from "@/systems/plumbing/catalog";
import { buildSampleHouse } from "@/systems/sample";
import { createFinishResolver } from "@/systems/finishes/resolve";
import { allPreviewObjects, previewContext, furnishingFixture, plumbingFixture } from "../props/fixtures";
import { buildProps } from "../props";
import { buildArchitecture } from "../build/architecture";
import { compiledFor, wallsAroundRooms } from "../build/compiled-sync";
import type { ExploreLight, ExplorePiece, ExploreQuality } from "../contracts";

export const STUDIES = [...allPreviewObjects().map(el => ({ id: el.id, label: el.id.replace("preview:", "").replaceAll("-", " "), element: el })),
  ...["single", "double", "sliding", "opening"].map(type => ({ id: `door:${type}`, label: `${type} door`, element: null })),
  ...[900, 1800, 3000].map(width => ({ id: `window:${width}`, label: `${width} mm window`, element: null })),
  ...["gable", "hip", "shed", "flat"].map(type => ({ id: `roof:${type}`, label: `${type} roof`, element: null })),
  { id: "stairs", label: "Stairs and landing", element: null }, { id: "site", label: "Landscape and entrance", element: null }];

export function studyScene(id: string, context: boolean, quality: ExploreQuality) {
  const ctx = previewContext(quality);
  let pieces: ExplorePiece[];
  if (id === "stairs" || id === "site") {
    const model = buildSampleHouse();
    const finishes = createFinishResolver(model);
    pieces = model.levels.flatMap(level => buildArchitecture({ model, level, finishes, quality, compiled: compiledFor(model) }));
    if (id === "stairs") {
      const retained = pieces.filter(p => p.layer === "stair" || context && p.layer !== "roof" && p.layer !== "ceiling");
      for (const p of pieces) if (!retained.includes(p)) p.geometry.dispose();
      pieces = retained;
    }
    else {
      if (!context) { pieces.forEach(p => p.geometry.dispose()); pieces = []; }
      pieces.push(...buildSite(readVisit(compiledFor(model)), { quality }));
    }
    const background = new Set(["site:ground", "site:pavement", "site:street", "site:street-kerb"]);
    return result(pieces, pieces.filter(p => id === "site" ? !background.has(p.elementId) : p.layer === "stair"));
  }
  const selected = STUDIES.find(s => s.id === id)?.element;
  const wall: WallElement = { id: "study-wall", kind: "wall", systemId: "architecture", levelId: "preview", a: { x: -2200, y: -100 }, b: { x: 2200, y: -100 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "internal" };
  const elements: HouseElement[] = [];
  if (selected) {
    const el = structuredClone(selected);
    const overhead = el.kind === "electrical.device" && ["ceiling-light", "recessed-light", "pendant", "fan", "smoke-detector", "co-detector"].includes(el.deviceType) || el.kind === "hvac.register" && el.registerType.endsWith("ceiling");
    if (overhead) wall.a.y = wall.b.y = -1500;
    if (el.kind === "furnishings.object") wall.a.y = wall.b.y = -el.depthMm / 2 - 100;
    else if (el.kind === "plumbing.fixture") {
      const spec = specFor(el.fixtureType);
      wall.a.y = wall.b.y = -spec.depthMm / 2 - 100;
    }
    if (el.kind === "hvac.equipment" && ["mini-split-indoor", "range-hood"].includes(el.equipmentType)) { el.wallId = wall.id; el.elevationMm = 1900; }
    elements.push(el);
    if (context && (el.kind === "furnishings.object" && el.objectType === "floor-mirror" || el.kind === "plumbing.fixture" && el.fixtureType === "lavatory")) {
      const console = furnishingFixture("console-table"); console.position = { x: -500, y: 1800 };
      const plant = furnishingFixture("floor-plant"); plant.position = { x: 900, y: 1600 };
      elements.push(console, plant);
    }
    if (context && el.kind === "furnishings.object" && ["wall-cabinet", "microwave"].includes(el.objectType)) {
      const counter = furnishingFixture("base-cabinet");
      counter.widthMm = 1200; counter.depthMm = 700;
      counter.position.y = wall.a.y + 450;
      elements.push(counter);
    }
    // The kitchen review exercises the real bowl/worktop cut and adjacent units.
    if (context && el.kind === "plumbing.fixture" && el.fixtureType === "kitchen-sink") {
      const counter = furnishingFixture("base-cabinet");
      counter.widthMm = 1200; counter.depthMm = 700;
      elements.push(counter);
    }
    if (context && el.kind === "furnishings.object" && ["base-cabinet", "kitchen-island"].includes(el.objectType)) {
      const sink = plumbingFixture("kitchen-sink");
      elements.push(sink);
    }
  } else if (id.startsWith("door:")) {
    wall.a.y = wall.b.y = 0;
    const doorType = id.split(":")[1] as DoorElement["doorType"];
    const widthMm = doorType === "double" || doorType === "sliding" ? 1800 : 900;
    elements.push({ id, kind: "door", systemId: "architecture", levelId: "preview", wallId: wall.id, offsetMm: 2200 - widthMm / 2, widthMm, heightMm: 2100, swing: "left", doorType });
  } else if (id.startsWith("window:")) {
    wall.a.y = wall.b.y = 0; wall.wallRole = "external";
    const widthMm = Number(id.split(":")[1]);
    elements.push({ id, kind: "window", systemId: "architecture", levelId: "preview", wallId: wall.id, offsetMm: 2200 - widthMm / 2, widthMm, heightMm: 1400, sillHeightMm: 800 });
  } else if (id.startsWith("roof:")) {
    const polygon = [{ x: -2200, y: -1000 }, { x: 2200, y: -1000 }, { x: 2200, y: 2200 }, { x: -2200, y: 2200 }];
    elements.push({ id, kind: "roof", systemId: "architecture", levelId: "preview", polygon, pitchDeg: 22, roofType: id.split(":")[1] as RoofElement["roofType"] });
    if (context) for (let i = 0; i < polygon.length; i++) elements.push({ ...wall, id: `roof-wall-${i}`, a: polygon[i]!, b: polygon[(i + 1) % polygon.length]!, wallRole: "external" });
  }
  elements.push(wall, { id: "study-room", kind: "room", systemId: "architecture", levelId: "preview", roomType: "living", polygon: [{ x: -2200, y: wall.a.y }, { x: 2200, y: wall.a.y }, { x: 2200, y: 3500 }, { x: -2200, y: 3500 }] });
  ctx.model = wallsAroundRooms({ ...ctx.model, elements: Object.fromEntries(elements.map(e => [e.id, e])) }, { centred: true });
  ctx.finishes = createFinishResolver(ctx.model);
  const compiled = compiledFor(ctx.model);
  const architecture = buildArchitecture({ ...ctx, compiled });
  const props = buildProps({ ...ctx, compiled });
  const focus = [...architecture, ...props.pieces].filter(p => p.elementId === id);
  const overhead = selected?.kind === "electrical.device" && ["ceiling-light", "recessed-light", "pendant", "fan", "smoke-detector", "co-detector"].includes(selected.deviceType) || selected?.kind === "hvac.register" && selected.registerType.endsWith("ceiling");
  pieces = [...architecture.filter(p => context ? p.layer !== "ceiling" || overhead : p.elementId === id), ...props.pieces];
  for (const p of architecture) if (!pieces.includes(p)) p.geometry.dispose();
  return result(pieces, focus, props.lights);
}

function result(pieces: ExplorePiece[], focus: ExplorePiece[], lights: ExploreLight[] = []) {
  const bounds = new Box3();
  for (const p of focus.length ? focus : pieces) { p.geometry.computeBoundingBox(); bounds.union(p.geometry.boundingBox!); }
  if (bounds.isEmpty()) bounds.set(new Vector3(-.5, 0, -.5), new Vector3(.5, 1, .5));
  return { pieces, bounds, lights };
}
