/**
 * The ledger's plumbing is the building's: the networks it measures on the facts of the compiled building (`plumbingOf`) say what the compiler's own `plumbing` product says, for every drain, vent,
 * trap, stack and supply of the houses (one measure, not two that agree by being written alike), and a debt's subject is a thing of the building, in its id.
 */
import "@hearth/checks";
import { trapArmLimitMm } from "@hearth/engine/plumbing";
import { describe, expect, it, vi } from "vitest";
import { oldHouses } from "@hearth/compiler/testing";
import { openOld } from "@hearth/model/adapter";
import { buildContext } from "./context";
import { buildLedger } from "./ledger";
import { plumbingOf } from "./measures";

vi.setConfig({ testTimeout: 120_000 });

const stackName = (id: string) => id.split("@")[0]!;
const houses = oldHouses().filter((h) => h.label.startsWith("bench:") || h.label.startsWith("sample:"));

describe("the ledger's plumbing agrees with the compiler's product", () => {
  it("measures every drain, vent, trap, stack and supply as the building's plumbing product does", () => {
    let drains = 0, traps = 0, stacks = 0, supplies = 0;
    for (const { label, house } of houses) {
      const opened = openOld(house);
      if (!opened.ok) continue;
      const built = buildContext(opened.live.model).building;
      if (!built) continue;
      const product = built.building.plumbing;
      const net = plumbingOf(built.facts.plumbing);
      for (const d of product.drains) {
        const info = net.drain.runs.get(d.pipe)!;
        expect([info.reversed, info.toilets, info.building, info.reaches ? [info.reaches.kind, info.reaches.kind === "stack" ? stackName(info.reaches.id) : info.reaches.id] : null], `${label} drain ${d.pipe}`)
          .toEqual([d.reversed, d.toilets, d.building, d.reaches ? [d.reaches.kind, d.reaches.id] : null]);
        expect(Math.round(info.dfu * 1000), `${label} drain ${d.pipe} load`).toBe(d.dfuMilli);
        drains++;
      }
      for (const t of product.traps) {
        const vent = net.vent(t.fixture, trapArmLimitMm);
        expect([vent.vented, vent.via], `${label} trap ${t.fixture}`).toEqual([t.vent.vented, t.vent.via]);
        traps++;
      }
      for (const st of product.stacks) {
        const group = net.drain.groups.find((g) => stackName(g.id) === st.stack)!;
        const load = net.drain.stackLoad.get(group.id)!;
        expect([Math.round(load.dfu * 1000), load.toilets], `${label} stack ${st.stack}`).toEqual([st.load.dfuMilli, st.load.toilets]);
        stacks++;
      }
      for (const s of product.supply) {
        const info = net.supply.runs.get(s.pipe)!;
        expect([info.sourced, Math.round(info.sfu * 1000)], `${label} supply ${s.pipe}`).toEqual([s.sourced, s.sfuMilli]);
        supplies++;
      }
      for (const f of product.feeds) {
        const feed = (f.side === "hot" ? net.supply.hot : net.supply.cold).get(f.fixture);
        expect([feed?.sourced, feed?.runId], `${label} ${f.side} feed of ${f.fixture}`).toEqual([f.sourced, f.pipe]);
      }
    }
    // the check is of something: the houses of the repository have pipes of every kind
    expect(drains).toBeGreaterThan(30);
    expect(traps).toBeGreaterThan(20);
    expect(stacks).toBeGreaterThan(5);
    expect(supplies).toBeGreaterThan(30);
  });

  it("names a debt for a stack by the stack of the building, once, and a debt for a fixture or a pipe by its id in the building", () => {
    for (const { label, house } of houses) {
      const opened = openOld(house);
      if (!opened.ok) continue;
      const context = buildContext(opened.live.model);
      if (!context.building) continue;
      const ledger = buildLedger(opened.live.model, context);
      const { fixtures, runs } = context.building.facts.plumbing.context;
      const stacks = new Set(context.building.building.plumbing.stacks.map((s) => s.stack));
      for (const o of ledger.obligations.filter((x) => /^plumbing\.stack-(base|continuity|placement|roof|size)$/.test(x.kind))) {
        expect(o.elementIds.length, `${label} ${o.id}`).toBe(1);
        expect(stacks.has(o.elementIds[0]!), `${label} ${o.id}`).toBe(true);
      }
      for (const stack of stacks) expect(ledger.obligations.filter((o) => o.kind === "plumbing.stack-size" && o.elementIds[0] === stack), `${label} ${stack}`).toHaveLength(1);
      const known = new Set([...fixtures.map((f) => f.id), ...runs.map((r) => r.id)]);
      for (const o of ledger.obligations.filter((x) => /^plumbing\.(drain-path|vent|supply-cold|supply-hot|drain-fall|drain-size|supply-size|vent-path)$/.test(x.kind))) {
        expect(known.has(o.elementIds[0]!), `${label} ${o.id}`).toBe(true);
      }
    }
  });
});
