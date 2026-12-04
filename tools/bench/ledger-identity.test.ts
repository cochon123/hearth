/** The frozen ledger tells obligations apart by what they are about, not by the random ids a sample house made up (review of #180). */
import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "../../packages/engine/src/core/samples/empty";
import type { HouseModel } from "../../packages/engine/src/core/model/types";
import type { Obligation } from "../../packages/rules/src/index";
import { identityOf, rowOf } from "./ledger-identity";

const circuit = (id: string, label: string, panelId: string) => ({ id, kind: "electrical.circuit", systemId: "electrical", levelId: "L", panelId, breakerAmps: 15, poles: 1, wireGauge: 14, label }) as never;
const houseWith = (suffix: [string, string, string]): HouseModel => {
  const house = createEmptyHouse();
  const level = house.levels[0]!.id;
  const els = [
    ["elcirc_" + suffix[0], "Lights"],
    ["elcirc_" + suffix[1], "Plugs"],
    ["elcirc_" + suffix[2], "Range"],
  ] as const;
  for (const [id, label] of els) house.elements[id] = { ...(circuit(id, label, "panel_" + "a1b2c3d4e5") as object), levelId: level } as never;
  house.elements["panel_a1b2c3d4e5"] = { id: "panel_a1b2c3d4e5", kind: "electrical.panel", systemId: "electrical", levelId: level, position: { x: 0, y: 0 }, mainAmps: 200, spaces: 40, name: "Panel" } as never;
  return house;
};
const obligation = (id: string, state: Obligation["state"], over: Partial<Obligation> = {}): Obligation => ({
  id, kind: "electrical.circuit-connected", category: "consistent", elementIds: [], levelId: null, roomId: null, state, measured: null, required: null, unit: null, test: null,
  basis: { kind: "rule-of-thumb", source: null, jurisdiction: null }, provisional: false, detail: { code: "x", params: {} }, satisfy: null, missing: [], trusts: [], findings: [], findingElements: {}, ...over,
}) as Obligation;

describe("the identity a frozen obligation has", () => {
  const rows = (house: HouseModel, failing: string) => {
    const said = identityOf(house);
    return Object.keys(house.elements).filter((id) => id.startsWith("elcirc_")).map((id) => rowOf(obligation(`electrical.circuit-connected:el:${id}`, id === failing ? "failed" : "proven", { elementIds: [id] }), said)).sort();
  };

  it("keeps three circuits with random ids as three rows, however the ids came out", () => {
    const a = houseWith(["1111111111", "2222222222", "3333333333"]);
    const b = houseWith(["aaaaaaaaaa", "bbbbbbbbbb", "cccccccccc"]);
    const named = (h: HouseModel) => [...new Set(rows(h, "").map((r) => r.split("\t")[0]))];
    expect(named(a)).toHaveLength(3);
    // the same house with other random ids is the same rows
    expect(rows(a, "elcirc_1111111111").map((r) => r)).toEqual(rows(b, "elcirc_aaaaaaaaaa"));
  });

  it("tells which circuit fails: swapping the failing one gives other rows", () => {
    const house = houseWith(["1111111111", "2222222222", "3333333333"]);
    expect(rows(house, "elcirc_1111111111")).not.toEqual(rows(house, "elcirc_2222222222"));
  });

  it("changes the row when the host wall or the cited clause changes", () => {
    const house = houseWith(["1111111111", "2222222222", "3333333333"]);
    const said = identityOf(house);
    const base = obligation("structure.lintel:el:win", "proven", { elementIds: ["win", "wall_a"], basis: { kind: "code", source: "NBC 9.23.12", jurisdiction: "canada", record: "nbc/9.23.12" } });
    expect(rowOf(base, said)).not.toEqual(rowOf({ ...base, elementIds: ["win", "wall_b"] }, said));
    expect(rowOf(base, said)).not.toEqual(rowOf({ ...base, basis: { ...base.basis, source: "NBC 9.23.13" } }, said));
    expect(rowOf(base, said)).not.toEqual(rowOf({ ...base, basis: { ...base.basis, record: "nbc/other" } }, said));
  });

  it("records measured and required values even when a structural debt keeps its state", () => {
    const span = obligation("structure.floor-span:el:kitchen", "proven", {
      kind: "structure.floor-span", measured: 4000, required: 4500,
    });
    const row = (o: Obligation) => rowOf(o, (id) => id);
    expect(row(span).split("\t").slice(-2)).toEqual(["4000", "4500"]);
    expect(row({ ...span, measured: 2000 })).not.toBe(row(span));
    expect(row({ ...span, required: 5000 })).not.toBe(row(span));
  });

  it("names things that point at one another the same whichever of their random ids sorts first", () => {
    // a chain: a points at b, b at c. In one house the ids sort a < b < c, in the other c < b < a.
    const chain = (ids: [string, string, string]): Map<string, string> => {
      const house = createEmptyHouse();
      const level = house.levels[0]!.id;
      const [a, b, c] = ids.map((hex) => `elnode_${hex}`) as [string, string, string];
      house.elements[a] = { id: a, kind: "x", levelId: level, label: "a", parentId: b } as never;
      house.elements[b] = { id: b, kind: "x", levelId: level, label: "b", parentId: c } as never;
      house.elements[c] = { id: c, kind: "x", levelId: level, label: "c" } as never;
      const said = identityOf(house);
      return new Map([["a", said(a)], ["b", said(b)], ["c", said(c)]]);
    };
    const up = chain(["1111111111", "2222222222", "3333333333"]);
    const down = chain(["3333333333", "2222222222", "1111111111"]);
    expect(down).toEqual(up);
    expect(new Set(up.values()).size).toBe(3);
  });

  it("refuses a random id that names nothing, instead of collapsing it", () => {
    expect(() => identityOf(houseWith(["1111111111", "2222222222", "3333333333"]))("electrical.circuit-connected:el:elcirc_deadbeef00")).toThrow(/names nothing/);
  });
});
