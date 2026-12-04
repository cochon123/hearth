import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import { defineIssue } from "@/core/validation";
import { createSampleHouse } from "@/core/samples/two-storey";
import { rectangularLot } from "@/core/site";
import { modelBounds } from "@/core/model/queries";
import { reduceCore } from "@/core/commands/reducer";
import { deriveDrainage } from "@/core/drainage";
import type { HouseModel } from "@/core/model/types";
import {
  approvalCheck,
  constructionReadiness,
  engineeringCheck,
  readinessGapPrompt,
  NOT_FOR_CONSTRUCTION,
  readinessLines,
  readinessPrompt,
  readinessStage,
  structureFingerprint,
} from "./readiness";
import { approvedHouse, checkedHouse, placedHouse } from "./test-house";

const blocking = defineIssue({
  code: "struct.beam.span",
  systemId: "structure",
  severity: "error",
  message: "Beam spans too far.",
  elementIds: ["b1"],
});

const review = defineIssue({
  code: "hvac.equipment.oversized",
  systemId: "hvac",
  severity: "warning",
  message: "The cooling plant is much larger than the house load.",
  elementIds: [],
});

describe("construction readiness", () => {
  it("records the reviews but never clears a house for construction", () => {
    const readiness = constructionReadiness(approvedHouse(), []);
    expect(readiness.clear).toBe(true);
    expect(readiness.reasons).toEqual([]);
    expect(readinessStage(readiness)).toBe("reviewed");
    expect(readiness.reviews).toEqual([
      "Reviewed by A. Engineer (structural engineer), 2026-10-01",
      "Reviewed by the building office (approval PC-2026-0001), 2026-10-02",
    ]);
    const lines = readinessLines(readiness);
    expect(lines[0]).toBe(NOT_FOR_CONSTRUCTION.toUpperCase());
    expect(lines).toContain("Reviewed by A. Engineer (structural engineer), 2026-10-01");
    expect(lines.join(" ")).not.toMatch(/ready for construction|issued for construction|ready to build/i);
  });

  it("issues a complete design for building approval, not for construction", () => {
    const readiness = constructionReadiness(checkedHouse(), []);
    expect(readiness.clear).toBe(false);
    expect(readiness.needsAttention).toBe(false);
    expect(readiness.reasons.map((r) => [r.code, r.kind])).toEqual([["approval", "context"]]);
    expect(readinessStage(readiness)).toBe("approval");
    expect(readiness.reviews).toEqual(["Reviewed by A. Engineer (structural engineer), 2026-10-01"]);
    expect(readinessLines(readiness)[0]).toBe("ISSUED FOR BUILDING APPROVAL");
    expect(readinessLines(readiness)[1]).toMatch(/they stay not for construction/);
    const prompt = readinessGapPrompt(readiness.reasons[0]!);
    expect(prompt).toMatch(/Do not mark it as approved/);
  });

  it("asks for approval again once the building changes, but not for a new name", () => {
    const house = approvedHouse();
    const moved = {
      ...house,
      elements: { ...house.elements, w1: { ...house.elements.w1!, b: { x: 4500, y: 0 } } },
    } as HouseModel;
    expect(approvalCheck(moved)).toBe("outdated");
    expect(constructionReadiness(moved, []).reasons.find((r) => r.code === "approval")?.title).toMatch(/changed after the building office approved it/);
    const renamed = { ...house, elements: { ...house.elements, w1: { ...house.elements.w1!, name: "Back wall" } } } as HouseModel;
    expect(approvalCheck(renamed)).toBe("confirmed");
    const withoutNumber = { ...house, settings: { ...house.settings, approval: { ...house.settings!.approval, reference: " " } } };
    expect(approvalCheck(withoutNumber)).toBe("none");
  });

  it("never clears a structure sized by rule of thumb until an engineer has checked it", () => {
    const readiness = constructionReadiness(placedHouse(), []);
    expect(readiness.clear).toBe(false);
    expect(readiness.needsAttention).toBe(false);
    expect(readinessStage(readiness)).toBe("design");
    expect(readiness.reasons.map((r) => [r.code, r.kind])).toEqual([
      ["engineering", "context"],
      ["approval", "context"],
    ]);
    expect(readiness.reasons[0]!.detail).toMatch(/rule of thumb/);
    expect(readiness.reasons[0]!.detail).toMatch(/structural engineer/);
    expect(readinessLines(readiness)[0]).toBe("NOT READY FOR CONSTRUCTION");
  });

  it("asks for the engineer's check again once the structure changes", () => {
    const house = checkedHouse();
    const moved = {
      ...house,
      elements: { ...house.elements, w1: { ...house.elements.w1!, b: { x: 5000, y: 0 } } },
    } as typeof house;
    const readiness = constructionReadiness(moved, []);
    expect(readiness.reasons.map((r) => r.code)).toEqual(["engineering", "approval"]);
    expect(readiness.reasons[0]!.title).toMatch(/changed after the engineer checked it/);
    const renamed = {
      ...house,
      elements: { ...house.elements, w1: { ...house.elements.w1!, name: "Back wall" } },
    } as typeof house;
    expect(structureFingerprint(renamed)).toBe(structureFingerprint(house));
  });

  it("never asks the design partner to mark the structure as checked", () => {
    const readiness = constructionReadiness(placedHouse(), []);
    const prompt = readinessGapPrompt(readiness.reasons[0]!);
    expect(prompt).toMatch(/Do not mark it as checked/);
    expect(prompt).not.toMatch(/set it on the house/);
    expect(readinessPrompt(readiness, [])).not.toMatch(/Ask me for them/);
  });

  it("calls an empty plan a sketch and lists everything it was not told", () => {
    const readiness = constructionReadiness(createEmptyHouse(), []);
    expect(readiness.clear).toBe(false);
    expect(readiness.needsAttention).toBe(true);
    // Nothing to engineer yet, so no engineer's check.
    expect(readiness.reasons.map((r) => r.code)).toEqual(["sketch", "location", "lot", "soil", "services"]);
  });

  it("puts problems first and keeps warnings as something to review", () => {
    const readiness = constructionReadiness(approvedHouse(), [review, blocking]);
    expect(readiness.reasons.map((r) => [r.code, r.kind])).toEqual([
      ["problems", "problem"],
      ["review", "review"],
    ]);
    expect(readiness.reasons[0]!.title).toBe("1 problem still needs a fix");
  });

  it("does not stop an export for warnings alone, but still is not ready", () => {
    const readiness = constructionReadiness(approvedHouse(), [review]);
    expect(readiness.clear).toBe(false);
    expect(readiness.needsAttention).toBe(false);
    expect(readinessStage(readiness)).toBe("design");
  });

  it("writes plain lines for text deliveries", () => {
    const lines = readinessLines(constructionReadiness(createEmptyHouse(), []));
    expect(lines[0]).toBe("NOT READY FOR CONSTRUCTION");
    expect(lines[1]).toMatch(/^Roughly, this is not good to build from/);
    expect(lines.some((l) => l.includes("There is no lot"))).toBe(true);
  });

  it("asks the design partner to fix problems and to ask for what is unknown", () => {
    const house = createEmptyHouse();
    const prompt = readinessPrompt(constructionReadiness(house, [blocking]), [blocking]);
    expect(prompt).toMatch(/Fix these plan problems/);
    expect(prompt).toMatch(/Ask me for them/);
    expect(prompt).toMatch(/There is no lot/);
  });
});

describe("what the engineer's check was given for", () => {
  const confirmed = (house: HouseModel) => engineeringCheck(house) === "confirmed";
  const withSettings = (house: HouseModel, settings: HouseModel["settings"]) => ({ ...house, settings: { ...house.settings, ...settings } });
  const withDoor = (house: HouseModel, patch: Record<string, unknown> = {}): HouseModel => ({
    ...house,
    elements: {
      ...house.elements,
      d1: {
        id: "d1",
        kind: "door",
        systemId: "architecture",
        levelId: house.levels[0]!.id,
        wallId: "w1",
        hostId: "w1",
        offsetMm: 1000,
        widthMm: 900,
        heightMm: 2100,
        swing: "left",
        doorType: "single",
        ...patch,
      } as never,
    },
  });
  /** `checkedHouse` with a door, the check recorded for the house as it stands. */
  const checkedWithDoor = (): HouseModel => {
    const house = withDoor(placedHouse());
    return withSettings(house, { engineering: { engineer: "A. Engineer", confirmedFor: structureFingerprint(house) } });
  };

  it("asks again when the climate changes how deep the footings go", () => {
    const house = checkedWithDoor();
    expect(confirmed(house)).toBe(true);
    expect(confirmed(withSettings(house, { climate: "cold" }))).toBe(false);
  });

  it("asks again when the roof or floor build-up changes the weight carried", () => {
    const house = checkedWithDoor();
    const heavy = [{ material: "concrete", thicknessMm: 200 }] as never;
    expect(confirmed(withSettings(house, { envelope: { roof: { layers: heavy } } }))).toBe(false);
    expect(confirmed(withSettings(house, { envelope: { floor: { layers: heavy } } }))).toBe(false);
    // Glazing weighs nothing the structure is sized for.
    expect(confirmed(withSettings(house, { envelope: { glazing: "triple" } }))).toBe(true);
  });

  it("asks again when the ground, the foundation or the rules change", () => {
    const house = checkedWithDoor();
    expect(confirmed(withSettings(house, { site: { ...house.settings!.site, soil: "clay" } }))).toBe(false);
    expect(confirmed(withSettings(house, { site: { ...house.settings!.site, foundation: "basement" } }))).toBe(false);
    expect(confirmed(withSettings(house, { buildingCode: "irc" }))).toBe(false);
  });

  it("asks again when a room opens to the sky, or an opening changes size", () => {
    const house = checkedWithDoor();
    const room = {
      id: "r1",
      kind: "room",
      systemId: "architecture",
      levelId: house.levels[0]!.id,
      polygon: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }],
      roomType: "other",
    };
    const roofed = { ...house, elements: { ...house.elements, r1: room } } as HouseModel;
    const recheck = withSettings(roofed, { engineering: { engineer: "A. Engineer", confirmedFor: structureFingerprint(roofed) } });
    const open = { ...recheck, elements: { ...recheck.elements, r1: { ...room, tags: ["envelope:open-to-sky"] } } } as HouseModel;
    expect(confirmed(recheck)).toBe(true);
    expect(confirmed(open)).toBe(false);
    expect(confirmed({ ...open, elements: { ...open.elements, r1: { ...room, tags: ["style:cosy"] } } } as HouseModel)).toBe(true);
    expect(confirmed(withDoor(house, { widthMm: 1800 }))).toBe(false);
  });

  it("keeps the check for changes the structure does not carry", () => {
    const house = checkedWithDoor();
    expect(confirmed(withDoor(house, { swing: "right" }))).toBe(true);
    expect(confirmed(withDoor(house, { doorType: "sliding" }))).toBe(true);
    expect(confirmed(withDoor(house, { name: "Front door" }))).toBe(true);
    expect(confirmed(withSettings(house, { units: "imperial", currency: "EUR" }))).toBe(true);
    const sofa = { id: "f1", kind: "furnishings.object", systemId: "furnishings", levelId: house.levels[0]!.id } as never;
    expect(confirmed({ ...house, elements: { ...house.elements, f1: sofa } } as HouseModel)).toBe(true);
  });

  it("does not count a check without the engineer's name", () => {
    const house = checkedWithDoor();
    expect(engineeringCheck(withSettings(house, { engineering: { confirmedFor: structureFingerprint(house) } }))).toBe("none");
  });
});

describe("roof drainage in readiness", () => {
  /** The seeded two-storey sample with everything about where it stands set. */
  function placedSample(): HouseModel {
    const house = createSampleHouse();
    return {
      ...house,
      settings: {
        ...house.settings,
        location: { country: "FR" },
        site: { ...rectangularLot(modelBounds(house)!, 30000, 40000), soil: "clay", water: "mains", waste: "sewer" },
      },
    };
  }

  it("designs gutters and downpipes for the seeded sample, and still waits for the building office", () => {
    const signed = reduceCore(placedSample(), { type: "house.recordSignOff", payload: { engineering: { engineer: "A. Engineer" } } });
    const plan = deriveDrainage(signed);
    expect(plan.roofs.length).toBeGreaterThan(0);
    for (const roof of plan.roofs) {
      expect(roof.problem).toBeUndefined();
      expect(roof.downpipes.length).toBeGreaterThan(0);
      expect(roof.downpipeMm).toBeGreaterThan(0);
    }
    const readiness = constructionReadiness(signed, []);
    expect(readiness.clear).toBe(false);
    expect(readiness.reasons.map((r) => r.code)).toEqual(["approval"]);
    const approved = reduceCore(signed, { type: "house.recordSignOff", payload: { approval: { reference: "PC 069 123 26" } } });
    expect(constructionReadiness(approved, []).clear).toBe(true);
  });

  it("stops a roof that has nowhere to drain", () => {
    const house = placedHouse();
    const [ground] = house.levels;
    const upper = { id: "lvl_up", name: "Upper", elevationMm: 3000, heightMm: 2700, order: 1 };
    const square = (s: number) => [{ x: -s, y: -s }, { x: s, y: -s }, { x: s, y: s }, { x: -s, y: s }];
    const boxed = {
      ...house,
      levels: [ground!, upper],
      elements: {
        ...house.elements,
        low: { id: "low", kind: "roof", systemId: "architecture", levelId: ground!.id, polygon: square(2000), pitchDeg: 0, roofType: "flat" },
        high: { id: "high", kind: "roof", systemId: "architecture", levelId: upper.id, polygon: square(6000), pitchDeg: 30, roofType: "hip" },
      },
    } as HouseModel;
    const readiness = constructionReadiness(boxed, []);
    const drainage = readiness.reasons.find((r) => r.code === "drainage");
    expect(drainage?.kind).toBe("problem");
    expect(drainage?.detail).toMatch(/no edge for its outlets/);
    expect(readiness.needsAttention).toBe(true);
  });
});
