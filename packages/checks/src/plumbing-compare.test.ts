import { describe, expect, it } from "vitest";
import { compile } from "@hearth/compiler";
import { realHouses } from "@hearth/compiler/testing";
import { importHouse } from "@hearth/model/adapter";
import { drainNetwork, supplyNetwork, ventStatus } from "@hearth/engine/src/systems/plumbing/network";
import { trapArmLimitMm } from "@hearth/engine/src/systems/plumbing/catalog";

/**
 * The pipe networks of the compiled building against the old shape's, on every real house. The same algorithms run on both (`packages/engine/src/systems/plumbing/analysis.ts`); what can differ is
 * what they are given. Every difference is listed with its reason; one with no reason fails the test.
 *
 * Not compared: the drainage fixture units. The building takes them from the Canadian record (the National Plumbing Code 2020, Table 2.4.9.3.: a lavatory, a shower and a sink are 1.5 each),
 * the old house typed the engine's own US numbers (1, 2 and 2). That is the model's decision (D5: the checker reads the record, not what was typed), not a difference of the networks.
 */
describe("plumbing networks of the building against the old shape's", () => {
  it("agree on every real house, or the difference has a reason", () => {
    const lines: string[] = [];
    for (const house of realHouses()) {
      const imported = importHouse(house.old);
      if (!imported.ok) continue;
      const building = compile(imported.history.head);
      const product = building.plumbing;
      const fixtureOf = (id: string) => imported.ids.fixtures.get(id) ?? id;
      const pipeOf = (id: string) => imported.ids.runs.get(id) ?? id;
      const left = new Set(imported.history.losses.map((l) => l.at.replace(/^elements\//, "")));
      const old = drainNetwork(house.old);
      const supply = supplyNetwork(house.old);
      // one line for each kind of difference in a house (a house built at run time can have a different number of the same difference from one run to the next)
      const note = (what: string, reason: string) => {
        const line = `${house.label}\t${what.replace(/ prun_\w+| pfix_\w+/g, "")}\t${reason}`;
        if (!lines.includes(line)) lines.push(line);
      };

      for (const [id, trap] of old.fixtures) {
        const now = product.traps.find((t) => t.fixture === fixtureOf(id));
        if (!now) {
          note(`trap ${id} missing`, left.has(id) ? "the importer left the fixture out (it stands in no space)" : "UNEXPLAINED");
          continue;
        }
        const vent = ventStatus(house.old, id, trapArmLimitMm);
        const was = `${trap.reaches?.kind ?? "-"} ${vent.vented}/${vent.via} ${trap.runIds.length}`;
        const is = `${now.reaches?.kind ?? "-"} ${now.vent.vented}/${now.vent.via} ${now.pipes.length}`;
        if (was !== is) note(`trap ${id}`, "UNEXPLAINED");
      }
      for (const [id, run] of old.runs) {
        const now = product.drains.find((d) => d.pipe === pipeOf(id));
        if (!now) {
          note(`drain ${id} missing`, "UNEXPLAINED");
          continue;
        }
        const was = `${run.reaches?.kind ?? "-"} ${run.outlet.kind} ${run.source.kind} ${run.toilets} ${run.building} ${run.reversed}`;
        const is = `${now.reaches?.kind ?? "-"} ${now.outlet.kind} ${now.source_.kind} ${now.toilets} ${now.building} ${now.reversed}`;
        if (was !== is) note(`drain ${id}`, "UNEXPLAINED");
      }
      for (const [id, run] of supply.runs) {
        const now = product.supply.find((s) => s.pipe === pipeOf(id));
        if (!now) {
          note(`supply ${id} missing`, "UNEXPLAINED");
          continue;
        }
        const was = `${run.source.kind} ${run.sourced}`;
        const is = `${now.from.kind} ${now.sourced}`;
        const pipe = building.pipes.find((p) => p.pipe === pipeOf(id))!;
        if (was !== is) {
          note(`supply ${id}`, run.source.kind === "heater" && pipe.from.kind === "open"
            ? "the pipe starts away from the heater's port, so the building leaves its end open (the old house named the heater; the building measures where the pipe starts)"
            : "UNEXPLAINED");
        } else if (Math.round(run.sfu * 1000) !== now.sfuMilli) {
          note(`supply ${id}`, run.sourced === now.sourced
            ? "two lines of the same water reach one fixture: its load goes to the first of them, and the two sides must agree which that is (both order the lines by where they are, not by id)"
            : "UNEXPLAINED");
        }
      }
      // the same number of each thing
      const count = (a: number, b: number, what: string) => a !== b && note(`${what} ${a} -> ${b}`, left.size > 0 ? "what the importer left out" : "UNEXPLAINED");
      count(old.runs.size, product.drains.length, "drains");
      count(old.vents.size, product.vents.length, "vents");
      count(supply.runs.size, product.supply.length, "supply lines");
      count(old.groups.length, product.stacks.length, "stacks");
      for (const group of old.groups) {
        const now = product.stacks.find((s) => s.stack === group.id.split("@")[0] || s.storeys.join() === group.levelIds.join());
        if (now && old.stackToSewer.get(group.id) !== now.toSewer) note(`stack ${group.id} to the sewer`, "UNEXPLAINED");
      }
    }
    expect(lines.filter((l) => l.endsWith("UNEXPLAINED"))).toEqual([]);
    // The explained differences are fixed here, so a new one shows.
    // (the default house is built at run time with random ids; it is checked above to have a reason for any difference, and not fixed here)
    expect(lines.filter((l) => !l.startsWith("sample:default\t"))).toMatchInlineSnapshot(`
      [
        "bench:b02-family	supply	the pipe starts away from the heater's port, so the building leaves its end open (the old house named the heater; the building measures where the pipe starts)",
        "bench:b12-tiny	trap missing	the importer left the fixture out (it stands in no space)",
      ]
    `);
  }, 300_000);
});
