import { describe, expect, it } from "vitest";
import { Box3, Euler, Matrix4, Vector3, Raycaster } from "three";
import { ELECTRICAL_DEVICE_TYPES, type ElectricalDeviceElement } from "@/systems/electrical/elements";
import { HVAC_EQUIPMENT_TYPES, HVAC_REGISTER_TYPES, type HvacEquipmentElement, type HvacRegisterElement } from "@/systems/hvac/elements";
import { FURNISHING_TYPES } from "@/systems/furnishings/catalog";
import { FIXTURE_TYPES } from "@/systems/plumbing/types";
import { specFor } from "@/systems/plumbing/catalog";
import type { ExplorePiece } from "../contracts";
import { buildProps, furnishingSolids } from "./fixtures";
import { furnishingFixture, plumbingFixture, previewContext } from "./fixtures";
import { fixtureMatrix, furnishingMatrix } from "@hearth/look/props/place";
import { buildDefaultHouse, buildSampleHouse } from "@/systems/sample";
import { createFinishResolver } from "@/systems/finishes/resolve";

function bounds(pieces: ExplorePiece[], transform = new Matrix4()): Box3 {
  const bounds = new Box3();
  const point = new Vector3();
  for (const piece of pieces) {
    const p = piece.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i += 1) bounds.expandByPoint(point.fromBufferAttribute(p, i).applyMatrix4(transform));
  }
  return bounds;
}
function triangles(pieces: ExplorePiece[]): number {
  return pieces.reduce((n, p) => n + (p.geometry.index?.count ?? p.geometry.getAttribute("position").count) / 3, 0);
}
function validate(pieces: ExplorePiece[]): void {
  for (const piece of pieces) {
    expect(Object.keys(piece.geometry.attributes).sort()).toEqual(["normal", "position", "uv"]);
    for (const attribute of Object.values(piece.geometry.attributes)) for (const value of attribute.array) expect(Number.isFinite(value)).toBe(true);
  }
}
function dispose(pieces: ExplorePiece[]): void { pieces.forEach((p) => p.geometry.dispose()); }

describe("detailed props", () => {
  it("mounts the default basin mirror against the wet wall and furnishes the closet", () => {
    const model = buildDefaultHouse("2026-10-23T00:00:00Z"), level = model.levels[1]!;
    const ctx = { model, level, finishes: createFinishResolver(model), quality: "beautiful" as const };
    const result = buildProps(ctx);
    try {
      const mirror = result.pieces.filter(piece => piece.elementId === "nas_up_lav" && piece.material.look === "mirror");
      expect(mirror.length).toBeGreaterThan(0);
      // West face of the wet wall is at 6.520 m. A basin-centre mount floats
      // 225 mm from this surface and used to face the wrong way at the corner.
      const b = bounds(mirror);
      expect(b.max.x).toBeCloseTo(6.52, 4);
      expect(b.max.x - b.min.x).toBeCloseTo(.014, 4);
      expect(b.max.z - b.min.z).toBeGreaterThan(.35);
      for (const id of ["nas_f_wic_w", "nas_f_wic_e"]) {
        const el = model.elements[id];
        expect(el.tags).toContain("open-storage");
        expect(result.pieces.some(piece => piece.elementId === id && piece.material.look === "fabric-linen")).toBe(true);
      }
    } finally { dispose(result.pieces); }
  });
  it("rests the sample television and desk lamp on their supporting furniture", () => {
    const model = buildSampleHouse("2026-10-11T00:00:00Z"), level = model.levels[0]!;
    const result = buildProps({ model, level, finishes: createFinishResolver(model), quality: "beautiful" });
    try {
      for (const [child, host] of [["furn_gf_tv", "furn_gf_tvstand"], ["furn_gf_desklamp", "furn_gf_desk"]]) {
        const object = bounds(result.pieces.filter(p => p.elementId === child)), support = bounds(result.pieces.filter(p => p.elementId === host));
        expect(object.min.y).toBeCloseTo(support.max.y, 5);
        expect(object.min.x).toBeGreaterThan(support.min.x); expect(object.max.x).toBeLessThan(support.max.x);
        expect(object.min.z).toBeGreaterThan(support.min.z); expect(object.max.z).toBeLessThan(support.max.z);
      }
    } finally { dispose(result.pieces); }
  });
  // Beautiful carries the most detail, so it is the tier most likely to overflow the box or budget.
  for (const type of FURNISHING_TYPES) it(`${type} fits its stored box and budget`, () => {
    const ctx = previewContext("beautiful");
    const el = furnishingFixture(type);
    el.position = { x: 2400, y: -1300 }; el.rotation = 37; el.elevationMm = 310;
    ctx.level.elevationMm = 2800; ctx.model.elements[el.id] = el;
    const result = buildProps(ctx);
    expect(result.pieces.length).toBeGreaterThan(0); validate(result.pieces);
    const inverse = new Matrix4().makeRotationY(-el.rotation * Math.PI / 180).setPosition(2.4, 3.11, -1.3).invert();
    const b = bounds(result.pieces, inverse);
    const size = b.getSize(new Vector3());
    expect(Math.abs(size.x - el.widthMm / 1000)).toBeLessThan(0.01);
    expect(Math.abs(size.z - el.depthMm / 1000)).toBeLessThan(0.01);
    expect(Math.abs(size.y - el.heightMm / 1000)).toBeLessThan(0.01);
    expect(Math.abs(b.min.y)).toBeLessThan(0.001);
    expect(Math.abs((b.min.x + b.max.x) / 2)).toBeLessThan(0.01);
    expect(Math.abs((b.min.z + b.max.z) / 2)).toBeLessThan(0.01);
    expect(triangles(result.pieces)).toBeLessThanOrEqual(type.includes("chair") && type !== "armchair" ? 1800 : 6000);
    if (type.endsWith("-lamp")) { expect(result.lights).toHaveLength(1); expect(result.lights[0]!.position[1]).toBeGreaterThan(3.11); }
    dispose(result.pieces);
  });
  for (const type of FIXTURE_TYPES) it(`${type}: fixture shell is valid and placed above its floor`, () => {
    const ctx = previewContext();
    const el = plumbingFixture(type); ctx.model.elements[el.id] = el;
    const result = buildProps(ctx);
    if (type === "water-service" || type === "sewer-connection") { expect(result.pieces).toHaveLength(0); return; }
    validate(result.pieces);
    const b = bounds(result.pieces); const spec = specFor(type);
    expect(b.min.y).toBeGreaterThanOrEqual(-0.001);
    // Mixer taps rise above the catalogue rim height and a toilet's flush plate sits on the wall above its pan; the bowls stay at that height.
    const tapHeight = type === "lavatory" ? 0.14 : type === "kitchen-sink" || type === "utility-sink" ? 0.16 : type === "toilet" ? 0.4 : 0;
    expect(b.max.y).toBeLessThanOrEqual(spec.heightMm / 1000 + tapHeight + 0.01);
    expect(b.min.x).toBeGreaterThanOrEqual(-spec.widthMm / 2000 - 0.01);
    expect(b.max.x).toBeLessThanOrEqual(spec.widthMm / 2000 + 0.01);
    expect(b.min.z).toBeGreaterThanOrEqual(-spec.depthMm / 2000 - 0.01);
    expect(b.max.z).toBeLessThanOrEqual(spec.depthMm / 2000 + 0.01);
    dispose(result.pieces);
  });
  for (const type of ELECTRICAL_DEVICE_TYPES) it(`${type}: visible electrical device`, () => {
    const ctx = previewContext();
    const el: ElectricalDeviceElement = { id: type, kind: "electrical.device", systemId: "electrical", levelId: ctx.level.id, deviceType: type, position: { x: 0, y: 0 }, mountHeightMm: 1200, wattsOrVa: 10 };
    ctx.model.elements[el.id] = el;
    const result = buildProps(ctx); validate(result.pieces);
    expect(triangles(result.pieces)).toBeLessThanOrEqual(type === "pendant" ? 500 : 400);
    if (["ceiling-light", "recessed-light", "pendant", "wall-sconce", "exterior-light"].includes(type)) expect(result.lights).toHaveLength(1);
    dispose(result.pieces);
  });
  for (const type of HVAC_EQUIPMENT_TYPES) it(`${type}: detailed HVAC cabinet`, () => {
    const ctx = previewContext();
    const el: HvacEquipmentElement = { id: type, kind: "hvac.equipment", systemId: "hvac", levelId: ctx.level.id, equipmentType: type, position: { x: 0, y: 0 }, elevationMm: 0, rotation: 30 };
    ctx.model.elements[el.id] = el;
    const result = buildProps(ctx); validate(result.pieces); expect(result.pieces.length).toBeGreaterThan(0); dispose(result.pieces);
  });
  for (const type of HVAC_REGISTER_TYPES) it(`${type}: grille uses the mounting plane`, () => {
    const ctx = previewContext();
    const el: HvacRegisterElement = { id: type, kind: "hvac.register", systemId: "hvac", levelId: ctx.level.id, registerType: type, position: { x: 0, y: 0 }, sizeMm: [300, 150], elevationMm: type.includes("ceiling") ? 2700 : 0, cfmDesign: 100 };
    ctx.model.elements[el.id] = el;
    const result = buildProps(ctx); validate(result.pieces);
    const b = bounds(result.pieces);
    if (type.includes("ceiling")) expect(b.max.y).toBeLessThan(2.701);
    if (type.includes("floor")) expect(b.min.y).toBeGreaterThanOrEqual(-1e-6);
    expect(triangles(result.pieces)).toBeLessThanOrEqual(200); dispose(result.pieces);
  });
  it("decor and geometries are deterministic and returned buffers are independent", () => {
    const ctx = previewContext(); const el = furnishingFixture("sofa-3"); ctx.model.elements[el.id] = el;
    const a = buildProps(ctx), b = buildProps(ctx);
    expect(a.pieces.map((p) => Array.from(p.geometry.getAttribute("position").array))).toEqual(b.pieces.map((p) => Array.from(p.geometry.getAttribute("position").array)));
    expect(a.pieces[0]!.geometry).not.toBe(b.pieces[0]!.geometry);
    dispose(a.pieces); dispose(b.pieces);
  });
  it("chosen finishes carry pickable roles, while bedding remains fixed by default", () => {
    const ctx = previewContext(); const el = furnishingFixture("bed-queen"); ctx.model.elements[el.id] = el;
    let result = buildProps(ctx); expect(result.pieces.some((p) => p.material.look === "bedding")).toBe(true); dispose(result.pieces);
    ctx.finishes = { surface: (_id, surface) => [{ materialId: "fabric-velvet", color: surface === "body" ? "#334455" : "#aa6677", source: "chosen" }] };
    result = buildProps(ctx);
    expect(result.pieces.filter((p) => p.surface === "accent").every((p) => p.material.color === "#aa6677")).toBe(true);
    dispose(result.pieces);
  });
  it("wall devices sit flush to either real wall face and use their stored mounting height", () => {
    for (const side of [-1, 1]) {
      const ctx = previewContext();
      ctx.model.elements.wall = { id: "wall", kind: "wall", systemId: "architecture", levelId: ctx.level.id, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "internal" };
      ctx.model.elements.socket = { id: "socket", kind: "electrical.device", systemId: "electrical", levelId: ctx.level.id, deviceType: "receptacle", position: { x: 1700, y: side * 120 }, wallId: "wall", offsetMm: 1700, mountHeightMm: 450, wattsOrVa: 0 };
      const result = buildProps(ctx); const b = bounds(result.pieces);
      expect(b.getCenter(new Vector3()).y).toBeCloseTo(0.45, 3);
      expect(side === 1 ? b.min.z : -b.max.z).toBeCloseTo(0.1, 5); dispose(result.pieces);
    }
  });
  it("joins every furnishing part to a supported assembly in every quality tier", () => {
    for (const quality of ["smooth", "beautiful"] as const) for (const type of FURNISHING_TYPES) {
      const ctx = previewContext(quality), el = furnishingFixture(type);
      ctx.model.elements[el.id] = el;
      const solids = furnishingSolids(el, ctx);
      const boxes = solids.map(solid => {
        const matrix = new Matrix4().makeRotationFromEuler(new Euler(solid.rotX ?? 0, solid.rotY ?? 0, solid.rotZ ?? 0, "YXZ")).setPosition(...solid.at);
        solid.geo.computeBoundingBox();
        return solid.geo.boundingBox!.clone().applyMatrix4(matrix);
      });
      const connected = new Set([0]);
      for (let pass = 0; pass < boxes.length; pass++) for (let i = 0; i < boxes.length; i++) {
        if ([...connected].some(j => boxes[i]!.clone().expandByScalar(.001).intersectsBox(boxes[j]!))) connected.add(i);
      }
      expect(connected.size, `${quality}: ${type}`).toBe(solids.length);
    }
  });
  it("every tagged furnishing surface actually follows its chosen finish", () => {
    for (const type of FURNISHING_TYPES) {
      const ctx = previewContext(); const el = furnishingFixture(type); ctx.model.elements[el.id] = el;
      ctx.finishes = { surface: (_id, surface) => [{ materialId: "paint-matte", color: surface === "body" ? "#335577" : "#cc8844", source: "chosen" }] };
      const result = buildProps(ctx);
      for (const piece of result.pieces) {
        if (piece.surface === "body" || piece.surface === "accent") expect(piece.material.color, `${type}: ${piece.surface}`).toBe(piece.surface === "body" ? "#335577" : "#cc8844");
      }
      dispose(result.pieces);
    }
  });
  it("fixtures preserve their distinct yaw convention, upper storey and elevation", () => {
    for (const type of FIXTURE_TYPES) {
      if (type === "water-service" || type === "sewer-connection") continue;
      const ctx = previewContext(); const el = plumbingFixture(type); ctx.model.elements[el.id] = el;
      const before = buildProps(ctx);
      el.position = { x: 1200, y: 2300 }; el.rotation = 27; el.elevationMm = 230; ctx.level.elevationMm = 2800;
      const after = buildProps(ctx);
      const local = fixtureMatrix(el.position, el.rotation, 3030).invert();
      expect(bounds(after.pieces, local).min.distanceTo(bounds(before.pieces).min)).toBeLessThan(0.001);
      expect(bounds(after.pieces, local).max.distanceTo(bounds(before.pieces).max)).toBeLessThan(0.001);
      dispose(before.pieces); dispose(after.pieces);
    }
  });
  it("sink bowls remain open through an overlapping, rotated kitchen worktop", () => {
    const ctx = previewContext(); const cabinet = furnishingFixture("base-cabinet");
    cabinet.widthMm = 1200; cabinet.rotation = 90; cabinet.position = { x: 2000, y: 1500 };
    const sink = plumbingFixture("kitchen-sink"); sink.rotation = 180; sink.position = cabinet.position;
    ctx.model.elements = { [cabinet.id]: cabinet, [sink.id]: sink };
    const result = buildProps(ctx);
    const top = result.pieces.find((p) => p.elementId === cabinet.id && p.surface === "accent")!;
    const local = furnishingMatrix(cabinet.position, cabinet.rotation, 0);
    const ray = new Raycaster(new Vector3(-0.2, 1.2, 0.022).applyMatrix4(local), new Vector3(0, -1, 0));
    // Inspect triangles directly so this remains independent of the view's renderer.
    const p = top.geometry.getAttribute("position"); const a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3();
    for (let i = 0; i < p.count; i += 3) expect(ray.ray.intersectTriangle(a.fromBufferAttribute(p, i), b.fromBufferAttribute(p, i + 1), c.fromBufferAttribute(p, i + 2), false, hit)).toBeNull();
    const bowls = bounds(result.pieces.filter((p) => p.elementId === sink.id && p.surface === "body"));
    expect(bowls.max.y).toBeCloseTo(0.903, 3); dispose(result.pieces);
  });
  it("a standalone sink has a worktop section and an implicit wall-hosted basin gets a mirror", () => {
    const ctx = previewContext(); const sink = plumbingFixture("kitchen-sink"); ctx.model.elements[sink.id] = sink;
    const standalone = buildProps(ctx); expect(standalone.pieces.some((p) => p.material.look === "stone-quartz")).toBe(true);
    const support = standalone.pieces.filter(p => p.material.look === "lacquer");
    expect(support.length).toBeGreaterThan(0); expect(bounds(support).min.y).toBeCloseTo(.06); expect(bounds(support).max.y).toBeGreaterThan(.85);
    dispose(standalone.pieces);
    const basin = plumbingFixture("lavatory");
    ctx.model.elements = { [basin.id]: basin, wall: { id: "wall", kind: "wall", systemId: "architecture", levelId: ctx.level.id, a: { x: -1000, y: -325 }, b: { x: 1000, y: -325 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "internal" } };
    const hosted = buildProps(ctx); const mirror = hosted.pieces.find((p) => p.material.look === "mirror"); expect(mirror).toBeDefined();
    expect(bounds([mirror!]).min.y).toBeGreaterThan(0.85); dispose(hosted.pieces);
  });
  it("lamps emit at their bulb and ceiling lights meet the finished ceiling", () => {
    const ctx = previewContext(); ctx.level.elevationMm = 3000;
    const lamp = furnishingFixture("floor-lamp"); lamp.rotation = 55; lamp.position = { x: 1500, y: 1200 }; ctx.model.elements[lamp.id] = lamp;
    ctx.model.elements.ceiling = { id: "ceiling", kind: "electrical.device", systemId: "electrical", levelId: ctx.level.id, deviceType: "ceiling-light", position: { x: 2000, y: 1500 }, mountHeightMm: 2700, wattsOrVa: 10 };
    const result = buildProps(ctx); const light = result.lights.find((l) => l.elementId === lamp.id)!;
    const bulb = result.pieces.filter((p) => p.elementId === lamp.id && p.material.look === "emissive-warm");
    expect(bounds(bulb).getCenter(new Vector3()).distanceTo(new Vector3(...light.position))).toBeLessThan(0.006);
    const ceilingBody = result.pieces.filter((p) => p.elementId === "ceiling" && p.surface === "body");
    expect(bounds(ceilingBody).max.y).toBeCloseTo(5.692, 3); dispose(result.pieces);
  });
  it("ceiling lights follow a ceiling lowered by the slab above", () => {
    const ctx = previewContext();
    ctx.model.levels.push({ id: "above", name: "Above", elevationMm: 2700, heightMm: 2700, order: 1 });
    ctx.model.elements.ceiling = { id: "ceiling", kind: "electrical.device", systemId: "electrical", levelId: ctx.level.id, deviceType: "ceiling-light", position: { x: 2000, y: 1500 }, mountHeightMm: 2700, wattsOrVa: 10 };
    const result = buildProps(ctx);
    const body = bounds(result.pieces.filter((p) => p.elementId === "ceiling" && p.surface === "body"));
    expect(body.max.y).toBeCloseTo(2.7 - 0.25 - 0.012, 3);
    dispose(result.pieces);
  });
  it("places a rug on the finished room floor and preserves its grain when moved", () => {
    const ctx = previewContext(); const rug = furnishingFixture("rug");
    ctx.model.elements[rug.id] = rug;
    const alone = buildProps(ctx);
    ctx.model.elements.room = { id: "room", kind: "room", systemId: "architecture", levelId: ctx.level.id, roomType: "living", polygon: [{ x: -5000, y: -5000 }, { x: 5000, y: -5000 }, { x: 5000, y: 5000 }, { x: -5000, y: 5000 }] };
    ctx.model.elements[rug.id] = { ...rug, position: { x: 1200, y: 1500 }, rotation: 37 };
    const installed = buildProps(ctx);
    expect(bounds(installed.pieces).min.y).toBeCloseTo(.02);
    for (let i = 0; i < alone.pieces.length; i++) expect(Array.from(installed.pieces[i]!.geometry.getAttribute("uv").array)).toEqual(Array.from(alone.pieces[i]!.geometry.getAttribute("uv").array));
    dispose(alone.pieces); dispose(installed.pieces);
  });
  it("clamps an upper-floor ceiling register below the actual ceiling", () => {
    const ctx = previewContext();
    ctx.model.levels.push({ id: "above", name: "Above", elevationMm: 2700, heightMm: 2700, order: 1 });
    const register: HvacRegisterElement = { id: "register", kind: "hvac.register", systemId: "hvac", levelId: ctx.level.id, registerType: "supply-ceiling", position: { x: 0, y: 0 }, sizeMm: [300, 150], elevationMm: 2700, cfmDesign: 100 };
    ctx.model.elements[register.id] = register;
    const result = buildProps(ctx);
    expect(bounds(result.pieces).max.y).toBeLessThan(2.439);
    expect(bounds(result.pieces).min.y).toBeGreaterThan(2.42);
    dispose(result.pieces);
  });
});
