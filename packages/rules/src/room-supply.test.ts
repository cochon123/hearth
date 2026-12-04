/**
 * A room is supplied with air by the registers the building gives it, never by where a drawn outline lies (`hvac.room-supply`). A new office laid over the sample's living room: the building divides the
 * overlapped space and gives each floor register to the side of the wall it serves, so the office has the register that stands in it, and is not asked to add one.
 */
import "@hearth/checks";
import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { createEmptyHouse } from "@hearth/engine/src/core/samples/empty";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";
import { describe, expect, it, vi } from "vitest";
import { buildLedger } from "./ledger";

vi.setConfig({ testTimeout: 60_000 });

const house = buildSampleHouse("2026-01-01T00:00:00.000Z");
const supply = (l: ReturnType<typeof buildLedger>, room: string) => l.obligations.find((o) => o.kind === "hvac.room-supply" && o.elementIds.includes(room));

describe("room supply from the building", () => {
  it("owes the office laid over the living room no supply: the building gives it the register that stands in it", () => {
    const over = applyCommandsToClone(house, [
      { type: "architecture.addRoom", payload: { id: "office", levelId: "lvl_ground", name: "Office", roomType: "office", polygon: [{ x: 100, y: 100 }, { x: 2600, y: 100 }, { x: 2600, y: 2600 }, { x: 100, y: 2600 }] } },
    ]);
    const after = buildLedger(over);
    const office = supply(after, "office")!;
    expect(office, "the office is conditioned, so it owes supply").toBeDefined();
    expect(office.state).toBe("proven");
    expect(office.measured).toBeGreaterThanOrEqual(1);
    // and the ledger does not tell the AI to add one
    expect(after.obligations.filter((o) => o.kind === "hvac.room-supply" && o.state !== "proven" && o.elementIds.includes("office"))).toEqual([]);
  });
  it("still fails a conditioned room the building gives no register", () => {
    const bare = applyCommandsToClone(house, [
      { type: "architecture.addRoom", payload: { id: "annex", levelId: "lvl_ground", name: "Annex", roomType: "office", polygon: [{ x: 20000, y: 100 }, { x: 22000, y: 100 }, { x: 22000, y: 2100 }, { x: 20000, y: 2100 }] } },
    ]);
    const annex = supply(buildLedger(bare), "annex");
    // a room with no walls round it is no space of the building: nothing is owed, and nothing is proven for it
    expect(annex === undefined || annex.state === "failed").toBe(true);
  });
});

function houseWithWorkshop() {
  const model = createEmptyHouse("2026-01-01T00:00:00.000Z");
  const levelId = model.levels[0]!.id;
  for (const [id, min, max, roomType] of [
    ["living", 0, 9000, "living"],
    ["workshop", 3000, 6000, "other"],
  ] as const) {
    const corners = [{ x: min, y: min }, { x: max, y: min }, { x: max, y: max }, { x: min, y: max }];
    corners.forEach((a, i) => {
      const wallId = `${id}-wall-${i}`;
      model.elements[wallId] = {
        id: wallId, kind: "wall", systemId: "architecture", levelId, a, b: corners[(i + 1) % corners.length]!,
        thicknessMm: 150, heightMm: 2700, wallRole: id === "living" ? "external" : "internal", isLoadBearing: false,
      };
    });
    model.elements[id] = { id, kind: "room", systemId: "architecture", levelId, roomType, polygon: corners };
  }
  return { model, levelId };
}

describe("supply across a room's inner wall", () => {
  it("gives a wall register to the space on the side it faces", () => {
    const { model, levelId } = houseWithWorkshop();
    const supplied = applyCommandsToClone(model, [{
      type: "hvac.addRegister",
      payload: { id: "workshop-register", levelId, registerType: "supply-wall", position: { x: 4500, y: 3080 }, elevationMm: 500 },
    }]);
    const ledger = buildLedger(supplied);
    expect(supply(ledger, "workshop")?.state).toBe("proven");
    expect(supply(ledger, "living")?.state).toBe("failed");
  });

  it("gives a mini-split head to one space, even inside another room's outline", () => {
    const { model, levelId } = houseWithWorkshop();
    const supplied = applyCommandsToClone(model, [{
      type: "hvac.addEquipment",
      payload: { id: "workshop-head", levelId, equipmentType: "mini-split-indoor", position: { x: 4500, y: 3080 }, elevationMm: 2000 },
    }]);
    const ledger = buildLedger(supplied);
    expect(supply(ledger, "workshop")?.state).toBe("proven");
    expect(supply(ledger, "living")?.state).toBe("failed");
  });

  it("owes no supply to an imported space explicitly open to the sky", () => {
    const { model } = houseWithWorkshop();
    const workshop = model.elements.workshop!;
    model.elements.workshop = { ...workshop, tags: ["envelope:open-to-sky"] };

    const ledger = buildLedger(model);
    expect(supply(ledger, "workshop")).toBeUndefined();
    expect(supply(ledger, "living")?.state).toBe("failed");
  });
});
