/** The old placement check's tests for fittings (electrical and heating), asked of the building's: where a fitting hangs and whether solid wall or ceiling supports its whole back. */
import { describe, expect, it } from "vitest";
import { buildDefaultHouse } from "@/systems/sample";
import { isHvacRegister, isHvacThermostat } from "@/systems/hvac/elements";
import { electricalFindings, hvacFindings } from "../index";

const house = buildDefaultHouse("2026-10-23T00:00:00Z");
const copy = () => structuredClone(house);
const placement = (issues: { code?: string }[], system: string) => issues.filter((i) => i.code?.startsWith(`${system}.placement.`));

describe("physical placement checks of the building", () => {
  it("keeps the default house clean with every fitting checked", () => {
    expect(placement(electricalFindings(house), "electrical")).toEqual([]);
    expect(placement(hvacFindings(house), "hvac")).toEqual([]);
  });

  it("catches loose electrical plates and thermostats even without a declared wall", () => {
    const model = copy();
    model.elements.loose = { id: "loose", kind: "electrical.device", systemId: "electrical", levelId: "lvl_upper", deviceType: "switch", position: { x: 4000, y: 6000 }, mountHeightMm: 300, wattsOrVa: 0 };
    const stat = Object.values(model.elements).find(isHvacThermostat)!;
    stat.position = { x: 7000, y: 4000 };
    stat.wallId = undefined;
    stat.offsetMm = undefined;
    expect(electricalFindings(model)).toContainEqual(expect.objectContaining({ code: "electrical.placement.wall", elementIds: ["loose"] }));
    expect(hvacFindings(model)).toContainEqual(expect.objectContaining({ code: "hvac.placement.wall", elementIds: [stat.id] }));
  });

  it("catches the old floating stair light over the stairwell opening", () => {
    const model = copy();
    model.elements.floatingLight = { id: "floatingLight", kind: "electrical.device", systemId: "electrical", levelId: "lvl_ground", deviceType: "ceiling-light", position: { x: 1332.5, y: 3132.5 }, mountHeightMm: 2800, wattsOrVa: 60 };
    expect(electricalFindings(model)).toContainEqual(expect.objectContaining({ code: "electrical.placement.ceiling", elementIds: ["floatingLight"] }));
  });

  it("catches crowded floor grilles, furniture over an outlet and a return floating in the hall", () => {
    const model = copy(), registers = Object.values(model.elements).filter(isHvacRegister);
    const floor = registers.find((el) => el.registerType.endsWith("floor"))!;
    model.elements.crowded = { ...floor, id: "crowded", position: { x: floor.position.x + 380, y: floor.position.y } };
    model.elements.blocker = { id: "blocker", kind: "furnishings.object", systemId: "furnishings", levelId: floor.levelId, objectType: "wardrobe", position: floor.position, rotation: 0, widthMm: 1200, depthMm: 600, heightMm: 2100, elevationMm: 0 };
    const wallReturn = registers.find((el) => el.registerType === "return-wall")!;
    wallReturn.position = { x: 7000, y: 6000 };
    const issues = hvacFindings(model);
    for (const code of ["register-spacing", "register-blocked", "wall"]) expect(issues.some((issue) => issue.code === `hvac.placement.${code}`), code).toBe(true);
  });
});
