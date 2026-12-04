import { xrayFixture, visitFixture } from "./compiled-fixture.test-support";
import { describe, expect, it } from "vitest";
import { pointInPolygon } from "@/core/geometry/polygons";
import { DEFAULTS } from "@/core/model/defaults";
import type { HouseElement, WallElement } from "@/core/model/elements";
import { DEFAULT_HOUSE_SETTINGS } from "@/core/model/settings";
import type { HouseModel, Level } from "@/core/model/types";
import { buildSampleHouse } from "@/systems/sample";
import { XRAY_LAYERS } from "@/explore/contracts";
import {
  readXray,
  formatFinishedFloor,
  filterXray,
  groundLevelId,
  planYaw,
  roomVisualCentre,
} from "./specs";

function wall(
  id: string,
  levelId: string,
  a: { x: number; y: number },
  b: { x: number; y: number },
  role: WallElement["wallRole"],
  bearing = role === "external",
): WallElement {
  return {
    id,
    kind: "wall",
    systemId: "architecture",
    levelId,
    a,
    b,
    thicknessMm: role === "external" ? 200 : 100,
    heightMm: DEFAULTS.wallHeightMm,
    isLoadBearing: bearing,
    wallRole: role,
  };
}

/**
 * Centreline box 5.00 m × 4.00 m. The room is drawn on the finished faces,
 * 100 mm in, so the clear size is 4.80 m × 3.80 m.
 */
function rectangleHouse(units: "metric" | "imperial" = "metric", upper = false): HouseModel {
  const levels: Level[] = [
    { id: "ground", name: "Ground", elevationMm: 0, heightMm: DEFAULTS.wallHeightMm, order: 0 },
  ];
  if (upper) {
    levels.push({
      id: "upper",
      name: "Upper",
      elevationMm: 2900,
      heightMm: DEFAULTS.wallHeightMm,
      order: 1,
    });
  }
  const levelId = "ground";
  const elements: HouseElement[] = [
    wall("w-s", levelId, { x: 0, y: 0 }, { x: 5000, y: 0 }, "external"),
    wall("w-e", levelId, { x: 5000, y: 0 }, { x: 5000, y: 4000 }, "external"),
    wall("w-n", levelId, { x: 5000, y: 4000 }, { x: 0, y: 4000 }, "external"),
    wall("w-w", levelId, { x: 0, y: 4000 }, { x: 0, y: 0 }, "external"),
    {
      id: "room-1",
      kind: "room",
      systemId: "architecture",
      levelId,
      name: "Living",
      roomType: "living",
      polygon: [
        { x: 100, y: 100 },
        { x: 4900, y: 100 },
        { x: 4900, y: 3900 },
        { x: 100, y: 3900 },
      ],
    },
    {
      id: "door-1",
      kind: "door",
      systemId: "architecture",
      levelId,
      wallId: "w-s",
      hostId: "w-s",
      offsetMm: 800,
      widthMm: 910,
      heightMm: 2100,
      swing: "left",
      doorType: "single",
    },
    {
      id: "win-1",
      kind: "window",
      systemId: "architecture",
      levelId,
      wallId: "w-n",
      hostId: "w-n",
      offsetMm: 1000,
      widthMm: 1200,
      heightMm: 1400,
      sillHeightMm: 800,
    },
    {
      id: "beam-1",
      kind: "beam",
      systemId: "structure",
      levelId,
      name: "Living beam",
      a: { x: 500, y: 2000 },
      b: { x: 4500, y: 2000 },
      widthMm: 100,
      depthMm: 240,
      material: "steel",
    },
    {
      id: "post-1",
      kind: "post",
      systemId: "structure",
      levelId,
      position: { x: 2500, y: 2000 },
      sizeMm: 150,
      heightMm: 2700,
      material: "timber",
    },
  ];
  const record: Record<string, HouseElement> = {};
  for (const el of elements) record[el.id] = el;
  return {
    schemaVersion: 1,
    id: "rect",
    name: "Rectangle",
    levels,
    elements: record,
    settings: { ...DEFAULT_HOUSE_SETTINGS, units },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function lengths(model: HouseModel, kind: "interior" | "exterior" | "span"): number[] {
  return xrayFixture(model, { levelIds: ["ground"], layers: ["dimensions"] })
    .lines.filter((line) => line.kind === kind)
    .map((line) => line.lengthMm)
    .sort((a, b) => a - b);
}

describe("x-ray specs", () => {
  const house = rectangleHouse();

  it("measures finished interior faces and the outside of the ground storey", () => {
    const interior = lengths(house, "interior");
    const exterior = lengths(house, "exterior");
    expect(interior.map((n) => Math.round(n))).toEqual([3800, 3800, 4800, 4800]);
    expect(exterior.map((n) => Math.round(n))).toEqual([4200, 4200, 5200, 5200]);

    const south = xrayFixture(house, { levelIds: ["ground"], layers: ["dimensions"] }).lines.find((line) =>
      line.id.startsWith("w-s:room-1"),
    );
    expect(south).toBeTruthy();
    expect(south!.a[1]).toBeCloseTo(2.34, 2);
    expect(south!.a[2]).toBeCloseTo(0.104, 3);
    expect(south!.label).toBe("4.80 m");
  });

  it("names the room, its area and its clear height, and spans the clear floor", () => {
    const built = xrayFixture(house, { levelIds: ["ground"], layers: ["dimensions", "rooms"] });
    const label = built.texts.find((text) => text.kind === "room");
    expect(label?.text).toBe("Living\n18.2 m² · 2.70 m ceiling");
    expect(label?.position[1]).toBeCloseTo(0.03, 3);
    const spans = lengths(house, "span").map((n) => Math.round(n));
    expect(spans).toEqual([3800, 4800]);
  });

  it("labels a door and a window, including the sill, on the room side", () => {
    const texts = xrayFixture(house, { levelIds: ["ground"], layers: ["openings"] }).texts;
    const door = texts.find((text) => text.id === "door-1:opening:room-1");
    const window = texts.find((text) => text.id === "win-1:opening:room-1");
    expect(door?.text).toBe("0.91 m × 2.10 m");
    expect(door!.position[2]).toBeCloseTo(0.104, 3);
    expect(window?.text).toBe("1.20 m × 1.40 m");
    expect(window!.position[2]).toBeCloseTo(3.896, 3);
    expect(window!.position[1]).toBeCloseTo(2.35);
    expect(texts.find(t => t.id === "win-1:opening:room-1:sill")?.text).toBe("sill 0.80 m");
  });

  it("marks storeys in the house units", () => {
    const imperial = rectangleHouse("imperial", true);
    expect(formatFinishedFloor("imperial", 0)).toBe("FFL +0'-0\"");
    expect(formatFinishedFloor("imperial", 2900)).toBe("FFL +9'-6\"");
    expect(formatFinishedFloor("metric", 2700)).toBe("FFL +2.700");
    const markers = xrayFixture(imperial, { levelIds: ["ground", "upper"], layers: ["levels"] }).texts.map(
      (text) => text.text,
    );
    expect(markers).toEqual(["FFL +0'-0\"", "FFL +9'-6\""]);
  });

  it("keeps only the marks that touch the focused elements", () => {
    const built = xrayFixture(house, {
      levelIds: ["ground"],
      layers: ["dimensions", "rooms", "openings", "levels"],
      focusIds: ["w-s"],
    });
    const wallIds = built.lines.filter((line) => line.kind === "interior").map((line) => line.elementIds[0]);
    expect(wallIds).toEqual(["w-s"]);
    expect(built.texts.some((text) => text.id === "door-1:opening:room-1")).toBe(true);
    expect(built.texts.some((text) => text.id === "win-1:opening:room-1")).toBe(false);
    expect(built.texts.some((text) => text.kind === "room")).toBe(false);
    expect(built.texts.some((text) => text.kind === "level")).toBe(false);
  });

  it("reads every physical member once, retaining product identity and mapped provenance", () => {
    const visit = visitFixture(house);
    const built = readXray(visit, { levelIds: ["ground"], layers: ["structure"] });
    const members = visit.source.building.physicalStructure.members.filter(m => (visit.source.levelOfStorey.get(m.storey) ?? m.storey) === "ground");
    expect(built.bands).toHaveLength(members.length);
    for (const m of members) {
      const band = built.bands.find(v => v.id === m.id)!;
      expect(band.position[0]).toBeCloseTo((m.a.x + m.b.x) / 20000);
      expect(band.position[1]).toBeCloseTo((m.a.z + m.b.z) / 20000);
      expect(band.position[2]).toBeCloseTo((m.a.y + m.b.y) / 20000);
      expect(band.elementIds).toEqual(expect.arrayContaining(m.source.flatMap(id => [id, visit.idOf(id)])));
      expect(band.size.reduce((a, b) => a * b, 1)).toBeCloseTo(Math.hypot(m.b.x-m.a.x,m.b.y-m.a.y,m.b.z-m.a.z)*m.width*m.depth/1e12, 8);
    }
    expect(built.bands.some(b => b.swatch === "footing")).toBe(true);
    const beam = built.bands.find(b => b.elementIds.includes("beam-1"))!;
    const physicalBeam = visit.source.building.physicalStructure.members.find(m => m.id === beam.id)!;
    expect(beam.size).toEqual([Math.hypot(physicalBeam.b.x-physicalBeam.a.x, physicalBeam.b.y-physicalBeam.a.y) / 10000, .24, .1]);
    expect(filterXray(built, ["structure"], ["beam-1"]).bands).toContain(beam);
    expect(planYaw({x:0,y:0},{x:5000,y:0})).toBeCloseTo(0);
  });

  it("reads tilted members without flattening them to the plan", () => {
    const visit = visitFixture(house);
    const member = { ...visit.source.building.physicalStructure.members[0]!, id: "test-rafter", kind: "rafter" as const, a: {x:0,y:0,z:0}, b: {x:30000,y:40000,z:50000}, width: 380, depth: 1840 };
    visit.source.building.physicalStructure = { ...visit.source.building.physicalStructure, members: [member] };
    const band = readXray(visit, {levelIds:["ground"],layers:["structure"]}).bands[0]!;
    expect(band.size[0]).toBeCloseTo(Math.sqrt(50));
    expect(band.rotation).toEqual([0, Math.atan2(-4,3), Math.PI/4]);
  });

  it("puts an L-shaped room's name inside the room", () => {
    const polygon = [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 1500 },
      { x: 1500, y: 1500 },
      { x: 1500, y: 4000 },
      { x: 0, y: 4000 },
    ];
    const centre = roomVisualCentre(polygon);
    expect(pointInPolygon(centre, polygon)).toBe(true);
  });


  it("uses actual finished faces when the room is drawn inset or on wall centrelines", () => {
    for (const inset of [0, 200]) {
      const model = rectangleHouse();
      const room = model.elements["room-1"]!;
      if (room.kind !== "room") throw new Error("Missing room");
      model.elements[room.id] = { ...room, polygon: [
        { x: inset, y: inset }, { x: 5000 - inset, y: inset },
        { x: 5000 - inset, y: 4000 - inset }, { x: inset, y: 4000 - inset },
      ] };
      expect(lengths(model, "interior").map(Math.round)).toEqual([3800, 3800, 4800, 4800]);
      expect(lengths(model, "span").map(Math.round)).toEqual([3800, 4800]);
    }
  });

  it("filters prebuilt marks by both layer and focus without rebuilding geometry", () => {
    const all = xrayFixture(house, { levelIds: ["ground"], layers: XRAY_LAYERS });
    const filtered = filterXray(all, ["dimensions", "openings"], ["w-s"]);
    expect(filtered.bands).toHaveLength(0);
    expect(filtered.texts.every((text) => ["dimension", "opening"].includes(text.kind))).toBe(true);
    expect(filtered.lines.every((line) => line.elementIds.includes("w-s"))).toBe(true);
    expect(all.lines).toContain(filtered.lines[0]);
  });

  it("builds the sample house without dropping the ground storey", () => {
    const sample = buildSampleHouse("2026-01-01T00:00:00.000Z");
    const ground = groundLevelId(visitFixture(sample));
    expect(ground).toBeTruthy();
    const built = xrayFixture(sample, {
      levelIds: sample.levels.map((level) => level.id),
      layers: XRAY_LAYERS,
    });
    expect(built.lines.filter((line) => line.kind === "interior").length).toBeGreaterThan(8);
    expect(built.texts.some((text) => text.kind === "room" && text.text.includes("m²"))).toBe(true);
    expect(built.bands.some((band) => band.swatch === "timber")).toBe(true);
  });
});
