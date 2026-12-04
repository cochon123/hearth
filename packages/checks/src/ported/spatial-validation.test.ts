import { describe, expect, it } from "vitest";
import type { HouseElement } from "@/core/model/elements";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { importHouse } from "@hearth/model/adapter";
import { commit } from "@hearth/model";
import { compile } from "@hearth/compiler";
import { check } from "../check";
import { validateSpatialCoordination } from "./helpers";

function add(model: HouseModel, element: HouseElement): void {
  model.elements[element.id] = element;
}

const WALL = { systemId: "architecture", heightMm: 2700, isLoadBearing: false } as const;

/**
 * Walls round a room, and the room: the check reads the building the walls make, so a thing stands in a room the walls enclose. `walls` are the corners in order, the first wall `host`
 * where the test names one; `roomId` is the room's id.
 */
function enclose(
  model: HouseModel,
  levelId: string,
  corners: { x: number; y: number }[],
  options: { roomId: string; roomType?: "living" | "garage" | "bedroom" | "stair" | "other"; hostId?: string; thicknessMm?: number; tags?: string[]; wallRole?: "internal" | "external"; skipFirst?: boolean; bearing?: boolean },
): void {
  const t = options.thicknessMm ?? 150;
  corners.forEach((a, i) => {
    if (i === 0 && options.skipFirst) return;
    const id = i === 0 && options.hostId ? options.hostId : `${options.roomId}-wall-${i}`;
    add(model, { id, kind: "wall", levelId, a, b: corners[(i + 1) % corners.length]!, thicknessMm: t, wallRole: options.wallRole ?? "internal", ...WALL, isLoadBearing: options.bearing ?? false } as HouseElement);
  });
  const xs = corners.map((c) => c.x), ys = corners.map((c) => c.y);
  const [x0, x1, y0, y1] = [Math.min(...xs) + t / 2, Math.max(...xs) - t / 2, Math.min(...ys) + t / 2, Math.max(...ys) - t / 2];
  add(model, {
    id: options.roomId, kind: "room", systemId: "architecture", levelId, roomType: options.roomType ?? "living", ...(options.tags ? { tags: options.tags } : {}),
    polygon: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
  } as HouseElement);
}
/** A host wall along the top of a 3 m by 3 m room (the three other walls and the room are added; the host is added by the test). */
const room3 = (model: HouseModel, levelId: string, roomType: "living" | "garage" = "living") =>
  enclose(model, levelId, [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 3000 }, { x: 0, y: 3000 }], { roomId: "room", roomType, skipFirst: true });

describe("architectural spatial coordination", () => {
  it.each([
    ["single", "left"],
    ["single", "right"],
    ["sliding", "left"],
    ["opening", "left"],
  ] as const)(
    "blocks a wall that enters a %s doorway with a %s swing",
    (doorType, swing) => {
      const model = createEmptyHouse();
      const levelId = model.levels[0]!.id;
      add(model, {
        id: "host", kind: "wall", systemId: "architecture", levelId,
        a: { x: 0, y: 0 }, b: { x: 0, y: 3000 }, thicknessMm: 150,
        heightMm: 2700, isLoadBearing: false, wallRole: "internal",
      });
      add(model, {
        id: "door", kind: "door", systemId: "architecture", levelId,
        wallId: "host", offsetMm: 500, widthMm: 900, heightMm: 2040,
        swing, doorType,
      });
      add(model, {
        id: "cross-wall", kind: "wall", systemId: "architecture", levelId,
        a: { x: 75, y: 700 }, b: { x: 1700, y: 700 }, thicknessMm: 150,
        heightMm: 2700, isLoadBearing: false, wallRole: "internal",
      });

      const issue = validateSpatialCoordination(model).find(
        (found) => found.code === "arch.spatial.door-passage",
      );
      expect(issue?.severity).toBe("error");
      expect(issue?.elementIds).toEqual(["cross-wall", "door"]);
      expect(issue?.message).toContain("opening");
      expect(validateSpatialCoordination(model).filter((found) =>
        found.elementIds.includes("cross-wall") && found.elementIds.includes("door")
      )).toHaveLength(1);
    },
  );

  it("keeps a clear doorway and a wall joined at its jamb free of passage errors", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    add(model, {
      id: "host", kind: "wall", systemId: "architecture", levelId,
      a: { x: 0, y: 0 }, b: { x: 0, y: 3000 }, thicknessMm: 150,
      heightMm: 2700, isLoadBearing: false, wallRole: "internal",
    });
    add(model, {
      id: "door", kind: "door", systemId: "architecture", levelId,
      wallId: "host", offsetMm: 500, widthMm: 900, heightMm: 2040,
      swing: "left", doorType: "single",
    });
    add(model, {
      id: "jamb-wall", kind: "wall", systemId: "architecture", levelId,
      a: { x: 75, y: 500 }, b: { x: 1700, y: 500 }, thicknessMm: 150,
      heightMm: 2700, isLoadBearing: false, wallRole: "internal",
    });

    expect(validateSpatialCoordination(model).some(
      (issue) => issue.code === "arch.spatial.door-passage",
    )).toBe(false);
  });

  describe("the floor in front of a door", () => {
    const hall = (doorType: "sliding" | "opening", widthMm: number, walls: [string, { x: number; y: number }, { x: number; y: number }][]) => {
      const model = createEmptyHouse();
      const levelId = model.levels[0]!.id;
      const wall = (id: string, a: { x: number; y: number }, b: { x: number; y: number }) => add(model, {
        id, kind: "wall", systemId: "architecture", levelId, a, b, thicknessMm: 100,
        heightMm: 2700, isLoadBearing: false, wallRole: "internal",
      });
      wall("host", { x: 0, y: 0 }, { x: 6000, y: 0 });
      add(model, {
        id: "door", kind: "door", systemId: "architecture", levelId,
        wallId: "host", offsetMm: 1000, widthMm, heightMm: 2040, swing: "left", doorType,
      });
      for (const [id, a, b] of walls) wall(id, a, b);
      return validateSpatialCoordination(model).filter((issue) => issue.code === "arch.spatial.door-landing");
    };

    it("blocks a wall built a hand's width in front of a door", () => {
      // A pantry wall 213 mm in front of the laundry's sliding door, as an edit once drew it.
      const found = hall("sliding", 914, [["pantry-n", { x: 900, y: 320 }, { x: 2600, y: 320 }]]);
      expect(found).toHaveLength(1);
      expect(found[0]!.severity).toBe("error");
      expect(found[0]!.elementIds).toEqual(["door", "pantry-n"]);
      expect(found[0]!.title).toBe("A wall stands right in front of this door");
    });

    it("leaves a wall that stands well back alone", () => {
      expect(hall("sliding", 914, [["far", { x: 900, y: 700 }, { x: 2600, y: 700 }]])).toEqual([]);
    });

    it("lets a wide opening pass while a doorway's width in front stays clear", () => {
      const room = [["room-w", { x: 3200, y: 100 }, { x: 3200, y: 1500 }], ["room-s", { x: 3200, y: 100 }, { x: 4600, y: 100 }]] as [string, { x: number; y: number }, { x: number; y: number }][];
      // A 3.6 m opening with a room built in front of its last 1.4 m still has 2.2 m to walk through.
      expect(hall("opening", 3600, room)).toEqual([]);
      // A 1.8 m opening with the same room in front of all but 0.2 m is blocked.
      expect(hall("opening", 1800, [["room-s", { x: 1200, y: 300 }, { x: 4600, y: 300 }]])).toHaveLength(1);
    });
  });

  it("warns when a solid object blocks a door swing", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    add(model, {
      id: "wall",
      kind: "wall",
      systemId: "architecture",
      levelId,
      a: { x: 0, y: 0 },
      b: { x: 3000, y: 0 },
      thicknessMm: 150,
      heightMm: 2700,
      isLoadBearing: false,
      wallRole: "internal",
    });
    add(model, {
      id: "door",
      kind: "door",
      systemId: "architecture",
      levelId,
      wallId: "wall",
      offsetMm: 500,
      widthMm: 900,
      heightMm: 2040,
      swing: "left",
      doorType: "single",
    });
    add(model, {
      id: "chair",
      kind: "furnishings.object",
      systemId: "furnishings",
      levelId,
      objectType: "armchair",
      position: { x: 950, y: 600 },
      rotation: 0,
      widthMm: 850,
      depthMm: 850,
      heightMm: 850,
      elevationMm: 0,
    });

    room3(model, levelId);
    const issue = validateSpatialCoordination(model).find((found) => found.code === "arch.spatial.door-swing");
    expect(issue?.severity).toBe("warning");
    expect(issue?.elementIds).toEqual(["chair", "door"]);
  });

  it("warns when doors opposite each other in a narrow hall have overlapping swing arcs", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    for (const [id, a, b] of [
      ["wall-a", { x: 0, y: 0 }, { x: 3000, y: 0 }],
      ["wall-b", { x: 3000, y: 1500 }, { x: 0, y: 1500 }],
    ] as const) {
      add(model, {
        id,
        kind: "wall",
        systemId: "architecture",
        levelId,
        a,
        b,
        thicknessMm: 150,
        heightMm: 2700,
        isLoadBearing: false,
        wallRole: "internal",
      });
    }
    for (const [id, wallId, offsetMm] of [["door-a", "wall-a", 500], ["door-b", "wall-b", 1600]] as const) {
      add(model, {
        id,
        kind: "door",
        systemId: "architecture",
        levelId,
        wallId,
        offsetMm,
        widthMm: 900,
        heightMm: 2040,
        swing: "left",
        doorType: "single",
      });
    }

    const issue = validateSpatialCoordination(model).find(
      (found) => found.code === "arch.spatial.door-swing-door-swing",
    );
    expect(issue?.severity).toBe("warning");
    expect(issue?.elementIds).toEqual(["door-a", "door-b"]);
    expect(issue?.message).toContain("swing arcs");
  });

  it("keeps opposite door swings clear when the hall is wide enough", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    for (const [id, a, b] of [
      ["wall-a", { x: 0, y: 0 }, { x: 3000, y: 0 }],
      ["wall-b", { x: 3000, y: 2000 }, { x: 0, y: 2000 }],
    ] as const) {
      add(model, {
        id,
        kind: "wall",
        systemId: "architecture",
        levelId,
        a,
        b,
        thicknessMm: 150,
        heightMm: 2700,
        isLoadBearing: false,
        wallRole: "internal",
      });
    }
    for (const [id, wallId, offsetMm] of [["door-a", "wall-a", 500], ["door-b", "wall-b", 1600]] as const) {
      add(model, {
        id,
        kind: "door",
        systemId: "architecture",
        levelId,
        wallId,
        offsetMm,
        widthMm: 900,
        heightMm: 2040,
        swing: "left",
        doorType: "single",
      });
    }

    expect(validateSpatialCoordination(model).some(
      (issue) => issue.code === "arch.spatial.door-swing-door-swing",
    )).toBe(false);
  });

  it("blocks a fixed post in a door swing and warns for a movable furnishing", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    add(model, {
      id: "wall", kind: "wall", systemId: "architecture", levelId,
      a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, thicknessMm: 150,
      heightMm: 2700, isLoadBearing: false, wallRole: "internal",
    });
    add(model, {
      id: "door", kind: "door", systemId: "architecture", levelId,
      wallId: "wall", offsetMm: 500, widthMm: 900, heightMm: 2040,
      swing: "left", doorType: "single",
    });
    add(model, {
      id: "post", kind: "post", systemId: "structure", levelId,
      position: { x: 950, y: 350 }, sizeMm: 100, heightMm: 2700, material: "timber",
    });
    add(model, {
      id: "chair", kind: "furnishings.object", systemId: "furnishings", levelId,
      objectType: "armchair", position: { x: 950, y: 600 }, rotation: 0,
      widthMm: 850, depthMm: 850, heightMm: 850, elevationMm: 0,
    });

    room3(model, levelId);
    const issues = validateSpatialCoordination(model);
    expect(issues.find((issue) => issue.code === "arch.spatial.door-swing-fixed")?.severity).toBe("error");
    expect(issues.find((issue) => issue.code === "arch.spatial.door-swing")?.severity).toBe("warning");
  });

  it("checks wall collisions only where the wall is solid", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    add(model, {
      id: "wall", kind: "wall", systemId: "architecture", levelId,
      a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, thicknessMm: 150,
      heightMm: 2700, isLoadBearing: false, wallRole: "internal",
    });
    add(model, {
      id: "door", kind: "door", systemId: "architecture", levelId,
      wallId: "wall", offsetMm: 1000, widthMm: 900, heightMm: 2040,
      swing: "left", doorType: "single",
    });
    add(model, {
      id: "in-opening", kind: "furnishings.object", systemId: "furnishings", levelId,
      objectType: "armchair", position: { x: 1450, y: 100 }, rotation: 0,
      widthMm: 400, depthMm: 400, heightMm: 700, elevationMm: 0,
    });
    add(model, {
      id: "through-wall", kind: "furnishings.object", systemId: "furnishings", levelId,
      objectType: "armchair", position: { x: 2500, y: 100 }, rotation: 0,
      widthMm: 400, depthMm: 400, heightMm: 700, elevationMm: 0,
    });
    add(model, {
      id: "fixed-through-wall", kind: "plumbing.fixture", systemId: "plumbing", levelId,
      fixtureType: "lavatory", position: { x: 2500, y: 100 }, rotation: 0,
      dfu: 1, sfu: 1, hot: true, cold: true, heightMm: 850, elevationMm: 0,
    });

    room3(model, levelId);
    const issues = validateSpatialCoordination(model);
    const wallHits = issues.filter((issue) => issue.code === "arch.spatial.wall-penetration");
    expect(wallHits).toHaveLength(1);
    expect(wallHits[0]?.elementIds).toEqual(["through-wall", "wall"]);
    expect(issues.find((issue) => issue.code === "arch.spatial.wall-penetration-fixed")?.severity).toBe("error");
  });

  it("requires exposed lower floor area to be covered by an upper floor or a roof", () => {
    const model = createEmptyHouse();
    const lowerId = model.levels[0]!.id;
    const upperId = "level-upper";
    model.levels.push({ id: upperId, name: "Upper floor", elevationMm: 2800, heightMm: 2700, order: 1 });
    enclose(model, lowerId, [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }], { roomId: "lower-room", wallRole: "external" });
    enclose(model, upperId, [{ x: 0, y: 0 }, { x: 2500, y: 0 }, { x: 2500, y: 4000 }, { x: 0, y: 4000 }], { roomId: "upper-room", roomType: "bedroom", wallRole: "external" });

    expect(validateSpatialCoordination(model).some((issue) => issue.code === "arch.envelope.uncovered")).toBe(true);
    // The roof follows the spaces it covers: a roof over the exposed lower room is the lower storey's roof (a roof on the upper storey covers only the upper room).
    add(model, {
      id: "roof", kind: "roof", systemId: "architecture", levelId: lowerId,
      polygon: [
        { x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 },
      ],
      pitchDeg: 20, roofType: "flat",
    });
    expect(validateSpatialCoordination(model).some((issue) => issue.code === "arch.envelope.uncovered" && issue.elementIds.includes("lower-room"))).toBe(false);
  });

it("does not see a gap between two upper rooms that a wall stands in: the floor runs under the wall", () => {
    // The old check found a 6 mm sliver between two drawn upper polygons. In the building two rooms are faces of the walls, a wall stands between them, and the floor is one plate.
    const model = createEmptyHouse();
    const lowerId = model.levels[0]!.id;
    const upperId = "level-upper";
    model.levels.push({ id: upperId, name: "Upper floor", elevationMm: 2800, heightMm: 2700, order: 1 });
    enclose(model, lowerId, [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }], { roomId: "lower-room", wallRole: "external" });
    enclose(model, upperId, [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 }], { roomId: "upper-left", roomType: "bedroom", wallRole: "external" });
    enclose(model, upperId, [{ x: 2000, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 2000, y: 4000 }], { roomId: "upper-right", roomType: "bedroom", wallRole: "external" });
    expect(validateSpatialCoordination(model).some((issue) => issue.code === "arch.envelope.uncovered" && issue.elementIds.includes("lower-room"))).toBe(false);
  });

it("allows an explicitly open-to-sky outdoor room", () => {
    // Open to the sky is what a space says of itself in the model (`intent`); the importer of an old house does not read the old tag, so the intent is set on the history.
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    enclose(model, levelId, [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 3000 }, { x: 0, y: 3000 }], { roomId: "courtyard", roomType: "other" });
    const imported = importHouse(model);
    if (!imported.ok) throw new Error("courtyard fixture must import");
    const uncovered = (history: typeof imported.history) => check(compile(history.head)).some((issue) => issue.code === "arch.envelope.uncovered");

    expect(uncovered(imported.history)).toBe(true);
    const open = commit(imported.history, { id: "sky", at: "2026-11-12T09:00:00.000Z", author: { person: "test" }, ops: [{ op: "space.set", id: "courtyard", intent: "open-to-sky" }] as never });
    if (!open.ok) throw new Error("the model refused the open-to-sky intent");
    expect(uncovered(open.history)).toBe(false);
  });

it("blocks an obstruction in an unambiguous electrical-panel working area", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    room3(model, levelId, "garage");
    add(model, {
      id: "wall",
      kind: "wall",
      systemId: "architecture",
      levelId,
      a: { x: 0, y: 0 },
      b: { x: 3000, y: 0 },
      thicknessMm: 150,
      heightMm: 2700,
      isLoadBearing: false,
      wallRole: "external",
    });
    add(model, {
      id: "panel",
      kind: "electrical.panel",
      systemId: "electrical",
      levelId,
      name: "Main panel",
      position: { x: 1500, y: 0 },
      wallId: "wall",
      offsetMm: 1500,
      mainAmps: 200,
      spaces: 40,
    });
    add(model, {
      id: "cabinet",
      kind: "furnishings.object",
      systemId: "furnishings",
      levelId,
      objectType: "base-cabinet",
      position: { x: 1500, y: 450 },
      rotation: 0,
      widthMm: 800,
      depthMm: 600,
      heightMm: 900,
      elevationMm: 0,
    });

    const issue = validateSpatialCoordination(model).find((found) => found.code === "arch.spatial.panel-clearance");
    expect(issue?.severity).toBe("error");
    expect(issue?.elementIds).toEqual(["cabinet", "panel"]);
  });

  it("blocks a beam below the residential stair headroom baseline", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    enclose(model, levelId, [{ x: 0, y: 0 }, { x: 1200, y: 0 }, { x: 1200, y: 3000 }, { x: 0, y: 3000 }], { roomId: "stair", roomType: "stair", bearing: true });
    add(model, {
      id: "beam",
      kind: "beam",
      systemId: "structure",
      levelId,
      a: { x: 0, y: 1500 },
      b: { x: 1200, y: 1500 },
      widthMm: 200,
      depthMm: 800,
      material: "lvl",
    });

    const issue = validateSpatialCoordination(model).find((found) => found.code === "arch.spatial.stair-headroom");
    expect(issue?.severity).toBe("error");
    expect(issue?.message).toContain("1900 mm");
  });
});
