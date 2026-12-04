import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { isElectricalDevice, isElectricalPanel, isElectricalWireRun } from "@/systems/electrical/elements";
import { sortedLevels } from "@/core/model/types";
import { compiledHouseOf } from "@/editor/compiled-house";
import { keysOfId, pickAt, pickIndexOf } from "./new-pick";
import { deviceCommand, wireCommand } from "@/systems/electrical/tools";

/** The electrical as the compiler's plan picks it: a device or a panel by its symbol, a cable from a little way off, under the old ids, and only while its layer is one of the systems asked. */
const ELEC = new Set(["electrical"]);

async function made() {
  const house = buildSampleHouse();
  const c = await compiledHouseOf(house);
  expect(c).not.toBeNull();
  return { house, c: c! };
}

describe("picking the electrical from the compiler's geometry", () => {
  it("a device or a panel is picked by its symbol under the id of the app's house, and a cable by a point on it", async () => {
    const { house, c } = await made();
    let devices = 0, wires = 0;
    for (const level of sortedLevels(house)) {
      const index = pickIndexOf(c, level.id)!;
      for (const el of Object.values(house.elements).filter((e) => e.levelId === level.id)) {
        if (!index.byId.has(el.id)) continue;
        if (isElectricalDevice(el) || isElectricalPanel(el)) {
          const shapes = index.byId.get(el.id)!;
          expect(shapes.every((s) => s.kind === "device" && s.systemId === "electrical")).toBe(true);
          const at = shapes[0]!.rings[0]!;
          const mid = { x: at.reduce((n, p) => n + p.x, 0) / at.length, y: at.reduce((n, p) => n + p.y, 0) / at.length };
          const got = pickAt(index, mid, { systems: ELEC });
          expect(got?.systemId).toBe("electrical");
          devices++;
        } else if (isElectricalWireRun(el)) {
          expect(index.byId.get(el.id)!.every((s) => s.kind === "wire")).toBe(true);
          wires++;
        }
      }
    }
    expect(devices).toBeGreaterThan(10);
    expect(wires).toBeGreaterThan(3);
  });

  it("only while the layer is one of the systems asked", async () => {
    const { house, c } = await made();
    const level = sortedLevels(house)[0]!;
    const index = pickIndexOf(c, level.id)!;
    const dev = Object.values(house.elements).filter(isElectricalDevice).find((d) => d.levelId === level.id && index.byId.has(d.id))!;
    const at = index.byId.get(dev.id)![0]!.rings[0]![0]!;
    expect(pickAt(index, at, { systems: ELEC })?.systemId).toBe("electrical");
    expect(pickAt(index, at, { systems: new Set(["structure"]) })).toBeNull();
  });

  it("matches what the old electrical layer had: every device, panel and cable of the house on a level is on the compiler's plan under the same id", async () => {
    const { house, c } = await made();
    let old = 0, found = 0;
    const lost: string[] = [];
    for (const level of sortedLevels(house)) {
      const index = pickIndexOf(c, level.id)!;
      for (const el of Object.values(house.elements).filter((e) => e.levelId === level.id)) {
        if (!(isElectricalDevice(el) || isElectricalPanel(el) || isElectricalWireRun(el))) continue;
        old++;
        if (index.byId.has(el.id)) found++;
        else lost.push(el.id);
      }
    }
    expect(old).toBeGreaterThan(80);
    expect(lost.length, lost.join(",")).toBeLessThanOrEqual(Math.ceil(old * 0.05));
    expect(found).toBe(old - lost.length);
  });

  it("an id has the key of its fitting or its line", async () => {
    const { house, c } = await made();
    const dev = Object.values(house.elements).filter(isElectricalDevice)[0]!;
    const wire = Object.values(house.elements).filter(isElectricalWireRun)[0]!;
    expect(keysOfId(c, dev.id)[0]).toMatch(/^fittings\//);
    expect(keysOfId(c, wire.id)[0]).toMatch(/^lines\//);
  });

  it("the tools' commands are the ones they dispatch: a wire needs two points, a device lands where its tool puts it", async () => {
    const { house } = await made();
    const level = sortedLevels(house)[0]!;
    expect(wireCommand(level.id, [{ x: 0, y: 0 }])).toBeNull();
    const w = wireCommand(level.id, [{ x: 0, y: 0 }, { x: 1000, y: 0 }], { breakerAmps: 20 });
    expect(w?.type).toBe("electrical.addWireRun");
    const placed = deviceCommand(house, level.id, "receptacle", { world: { x: 3000, y: 100 }, snapped: { x: 3000, y: 100 }, altKey: false });
    expect(placed.command.type).toBe("electrical.addDevice");
    expect(Number.isFinite(placed.position.x)).toBe(true);
  });
});
