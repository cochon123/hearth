/**
 * The ledger against the one it replaces. `fixtures/ledger-old.json` is the readiness ledger as it was read off the house shape alone, frozen on the 25 houses the repository carries (written by
 * `tools/bench/ledger-freeze.ts`, run on the old ledger). The ledger now is built from the same houses and held to it: the summary, the findings no obligation owns, and every obligation (its full id, the
 * elements, storey and room it is about, its state and class, and what it rests on: the basis kind, the clause, whose rule, the record). A random id is named by what the thing is and where, never collapsed.
 *
 * Every difference between the two is in `fixtures/ledger-differences.json` with the reason it has, and the test checks each reason against the compiler's building of that house
 * (`ledger-reasons.ts`): a row whose reason the building does not bear out fails, and so does a difference nobody wrote down. Nothing is "fewer debts, so better".
 */
import { describe, expect, it } from "vitest";
import { discover } from "../../packages/model/scripts/sources";
import { buildContext } from "../../packages/rules/src/index";
import "../../packages/checks/src/index";
import explained from "../../packages/rules/fixtures/ledger-differences.json";
import frozen from "../../packages/rules/fixtures/ledger-old.json";
import { compareAll, compareHouse } from "./ledger-compare";
import { explain, parse, REASONS } from "./ledger-reasons";
import { DEVICE_SPECS, LIGHTING_TYPES, minGaugeForAmps, continuousLimitVa } from "@hearth/engine/src/systems/electrical/catalog";
import { checkElectrical } from "@hearth/checks";
import type { Obligation } from "@hearth/rules";

const lights: ReadonlySet<string> = LIGHTING_TYPES;

function assertElectricalMeasures(house: ReturnType<typeof compareHouse>): void {
  const { building } = house.ctx.built;
  const { electrical } = building;
  const obligations = new Map(house.ctx.ledger.obligations.map((o) => [o.id, o]));
  const debt = (kind: Obligation["kind"], id: string): Obligation => {
    const key = `${kind}:el:${id}`;
    const obligation = obligations.get(key);
    expect(obligation, `${house.ctx.label} ${key}`).toBeDefined();
    return obligation!;
  };
  for (const circuit of electrical.circuits) {
    expect(debt("electrical.circuit-load", circuit.circuit)).toMatchObject({
      measured: circuit.load,
      required: continuousLimitVa(circuit.amps, circuit.poles),
    });
    expect(debt("electrical.circuit-wire", circuit.circuit)).toMatchObject({
      measured: circuit.highestGauge,
      required: minGaugeForAmps(circuit.amps),
    });
    const panelExists = building.fittings.some((f) => f.fitting === circuit.panel && f.system === "electrical" && f.kind === "panel");
    for (const kind of ["electrical.circuit-connected", "electrical.circuit-protection"] as const) {
      expect(debt(kind, circuit.circuit).measured).toBe(Number(panelExists));
    }
  }
  const fittings = building.fittings.filter((f) => f.system === "electrical");
  const unprotected = new Set(checkElectrical(building).filter((f) => f.id.startsWith("electrical.gfci.")).map((f) => f.elementIds[0]));
  for (const o of obligations.values()) {
    const member = o.elementIds[0];
    if (o.kind === "electrical.gfci") expect(o.measured, o.id).toBe(Number(!unprotected.has(member)));
    if (o.kind !== "electrical.switch") continue;
    const wallSwitch = fittings.find((f) => f.fitting === member)!;
    const controlled = fittings.filter((f) => lights.has(f.kind)
      && (wallSwitch.controls.length > 0 ? wallSwitch.controls.includes(f.fitting) : f.controls.includes(wallSwitch.fitting)));
    expect(o.measured, o.id).toBe(controlled.length);
  }
  for (const f of fittings) {
    if (f.kind === "panel") {
      const poles = electrical.circuits.filter((c) => c.panel === f.fitting).reduce((total, c) => total + c.poles, 0);
      expect(debt("electrical.panel", f.fitting)).toMatchObject({ measured: poles, required: f.numbers["spaces"] ?? 40 });
    } else if (Object.hasOwn(DEVICE_SPECS, f.kind)) {
      const circuit = electrical.circuits.find((c) => c.circuit === f.circuit);
      expect(debt("electrical.circuit-connected", f.fitting).measured).toBe(Number(circuit?.wired.includes(f.fitting) ?? false));
    }
  }
  const wires = building.lines.filter((line) => line.system === "electrical");
  for (const wire of wires) {
    const joined = electrical.circuits.find((c) => c.circuit === wire.circuit)?.connected.includes(wire.line);
    const endsOk = [wire.from, wire.to].every((end) => !end || ("line" in end
      ? wires.some((other) => other.line === end.line && other.circuit === wire.circuit)
      : fittings.some((f) => f.fitting === end.fitting && (f.kind === "panel" || Object.hasOwn(DEVICE_SPECS, f.kind)))));
    expect(debt("electrical.circuit-connected", wire.line).measured).toBe(Number(joined && endsOk || false));
  }
  const placed = new Map(building.placement.placements.map((p) => [p.fitting, p.room]));
  for (const o of obligations.values()) {
    const room = o.roomId;
    if (!room) continue;
    if (o.kind === "electrical.receptacle-coverage") {
      const measure = electrical.coverage.find((row) => row.room === room);
      expect(o.measured, o.id).toBe(measure?.walled ? Math.round(measure.longest / 10) : null);
      if (measure && measure.gaps > 0) expect(o.state, o.id).toBe("failed");
    }
    if (o.kind === "electrical.lighting" || o.kind === "electrical.smoke-alarm") {
      const n = fittings.filter((f) => placed.get(f.fitting) === room
        && (o.kind === "electrical.lighting" ? lights.has(f.kind) : f.kind === "smoke-detector")).length;
      expect(o.measured, o.id).toBe(n);
    }
  }
}


interface Explained { row: string; reason: string }

describe("the ledger against the frozen one", () => {
  it("gives a building to every house of the repository", () => {
    for (const s of discover([], { local: false })) {
      const context = buildContext(s.house);
      expect(context.building, s.label).not.toBeNull();
      expect(context.building!.building.walls.length, s.label).toBeGreaterThanOrEqual(0);
      // an id the building shares with the shape is the same on both sides
      const wall = context.building!.building.walls[0];
      if (wall) expect(typeof context.building!.back(wall.wall), s.label).toBe("string");
    }
  }, 300_000);

  it("accounts for every difference on the repository's houses, and each reason is borne out by the building", () => {
    const sources = discover([], { local: false });
    expect(sources.map((s) => s.label).sort()).toEqual(Object.keys(frozen as object).sort());
    const rows = explained as Explained[];
    const houses = compareAll(sources);
    const actual = houses.flatMap((h) => h.rows);
    expect(actual.sort()).toEqual(rows.map((r) => r.row).sort());
    const reasonOf = new Map(rows.map((r) => [r.row, r.reason]));
    const wrong: string[] = [];
    for (const house of houses) {
      assertElectricalMeasures(house);
      const parsed = house.rows.map(parse);
      const ctx = { ...house.ctx, rows: parsed };
      for (const row of parsed) {
        const reason = reasonOf.get(row.raw)!;
        if (!REASONS[reason]) wrong.push(`${row.raw}\t(no reason named "${reason}")`);
        else if (!REASONS[reason]!.holds(row, ctx)) wrong.push(`${row.raw}\t(${reason} does not hold: ${explain(row, ctx) ?? "no reason does"})`);
      }
    }
    expect(wrong).toEqual([]);
  }, 600_000);
});

describe("the inventory rejects the review's three mutations", () => {
  const originalGainedFootings = new Set([
    "g_bath_access", "g_hall_w", "g_living_e", "g_stair_w", "g_hall_sep",
    "g_part2", "g_w_bath", "g_w_common", "wall_bed1_bed2",
  ]);

  it("rejects all nine gained footings promoted without soil and location evidence", () => {
    let changed = 0;
    for (const house of compareAll(discover([], { local: false }).filter((s) => ["bench:4de97fc7", "bench:66482b89", "bench:c720b97f", "bench:f64713f5"].includes(s.label)))) {
      const rows = house.rows.map(parse);
      const target = rows.filter((r) => r.dir === "GAINED" && r.fields[4] === "needs-input" &&
        r.fields[0]!.startsWith("structure.footing:el:") && originalGainedFootings.has(r.fields[0]!.split(":").at(-1)!));
      for (const row of target) {
        const raw = row.raw.replace("\tneeds-input\tneeds-input\t", "\tproven\tproven\t");
        const mutation = parse(raw);
        const ctx = { ...house.ctx, rows: rows.map((r) => r === row ? mutation : r) };
        expect(explain(mutation, ctx), row.raw).toBeNull();
        changed++;
      }
    }
    expect(changed).toBe(9);
  }, 300_000);

  it("leaves rows unexplained when 72 passing spans are halved or 137 carrying entries are cleared", () => {
    let spans = 0, carrying = 0, unexplainedSpans = 0, unexplainedCarrying = 0;
    for (const source of discover([], { local: false })) {
      const context = buildContext(source.house);
      const built = context.building!;
      const structure = built.facts.structure;
      const withStructure = (changes: Partial<typeof structure>) =>
        compareHouse(source, { ...context, building: { ...built, facts: { ...built.facts, structure: { ...structure, ...changes } } } });
      if (spans < 72 && structure.spans.some((span) => span.ok)) {
        const half = withStructure({ spans: structure.spans.map((span) => {
          if (!span.ok || spans >= 72) return span;
          spans++;
          return { ...span, spanMm: span.spanMm / 2 };
        }) });
        const rows = half.rows.map(parse);
        unexplainedSpans += rows.filter((row) => row.dir === "GAINED" &&
          /^structure\.(floor|roof)-span:/.test(row.fields[0]!) && !explain(row, { ...half.ctx, rows })).length;
      }
      if (carrying < 137 && structure.carrying.length > 0) {
        const count = Math.min(137 - carrying, structure.carrying.length);
        carrying += count;
        const cleared = withStructure({ carrying: structure.carrying.slice(count) });
        const rows = cleared.rows.map(parse);
        unexplainedCarrying += rows.filter((row) => row.kind === "carrying" && !explain(row, { ...cleared.ctx, rows })).length;
      }
    }
    expect({ spans, carrying }).toEqual({ spans: 72, carrying: 137 });
    expect.soft(unexplainedSpans, "halved passing spans").toBeGreaterThan(0);
    expect.soft(unexplainedCarrying, "cleared carrying classifications").toBeGreaterThan(0);
  }, 600_000);
});

describe("the inventory rejects false room-supply and plumbing explanations (slice 5)", () => {
  const houses = () => compareAll(discover([], { local: false })).map((house) => ({ house, rows: house.rows.map(parse) }));

  it("leaves a room-supply row unexplained when its state is not what the building's fittings give the room", () => {
    let flipped = 0, kept = 0;
    for (const { house, rows } of houses()) {
      for (const row of rows.filter((r) => r.kind === "obligation" && r.dir === "GAINED" && r.fields[0]!.startsWith("hvac.room-supply:el:"))) {
        // the row as it stands is explained; with its state turned over, it is not
        expect(explain(row, { ...house.ctx, rows }), row.raw).not.toBeNull();
        const state = row.fields[4] === "failed" ? "proven" : "failed";
        const raw = row.raw.replace(`\t${row.fields[4]}\t${row.fields[5]}\t`, `\t${state}\t${state === "failed" ? "failed" : "provisional"}\t`);
        const mutation = parse(raw);
        if (explain(mutation, { ...house.ctx, rows: rows.map((r) => (r === row ? mutation : r)) }) === null) flipped++;
        else kept++;
      }
    }
    expect(flipped).toBeGreaterThan(0);
    // a row explained by another reason (the room the importer left out, an id moved) does not rest on the supply: only the enclosed-face ones are held to it
    expect(kept).toBeLessThanOrEqual(flipped);
  }, 600_000);

  it("leaves the rows of a fixture the importer left out unexplained once the ledger no longer owes it", () => {
    let left = 0, unexplained = 0;
    for (const { house, rows } of houses()) {
      const targets = rows.filter((r) => r.kind === "obligation" && explain(r, { ...house.ctx, rows }) === "fixture-left-out");
      const unowed = { ...house.ctx, ledger: { ...house.ctx.ledger, obligations: house.ctx.ledger.obligations.filter((o) => o.kind !== "house.element-kept") }, rows };
      for (const row of targets) { left++; if (explain(row, unowed) !== "fixture-left-out") unexplained++; }
    }
    expect(left).toBe(12);
    expect(unexplained).toBe(left);
  }, 600_000);

  it("leaves a stack's rows unexplained when the building has no stack where the drawn one stood, or when their state moved", () => {
    let total = 0, noStack = 0, moved = 0;
    for (const { house, rows } of houses()) {
      const targets = rows.filter((r) => r.kind === "obligation" && explain(r, { ...house.ctx, rows }) === "stack-of-the-building");
      const bare = { ...house.ctx, built: { ...house.ctx.built, building: { ...house.ctx.built.building, stacks: [] } }, rows };
      for (const row of targets) {
        total++;
        if (explain(row, bare) !== "stack-of-the-building") noStack++;
        const raw = row.raw.replace(`\t${row.fields[4]}\t`, `\t${row.fields[4] === "failed" ? "proven" : "failed"}\t`);
        const mutation = parse(raw);
        if (explain(mutation, { ...house.ctx, rows: rows.map((r) => (r === row ? mutation : r)) }) !== "stack-of-the-building") moved++;
      }
    }
    expect(total).toBe(100);
    expect(noStack).toBe(total);
    expect(moved).toBe(total);
  }, 600_000);
});

describe("the inventory rejects electrical explanations after the building changes", () => {
  it("requires the actual spaces, loads, coverage, protection and alarm placements", () => {
    const checked = new Set<string>();
    const reasonOf = new Map(explained.map((entry) => [entry.row, entry.reason]));
    for (const house of compareAll(discover([], { local: false }))) {
      const rows = house.rows.map(parse);
      const ctx = { ...house.ctx, rows };
      const built = ctx.built;
      const b = built.building;
      for (const row of rows) {
        const reason = reasonOf.get(row.raw);
        if (!reason || checked.has(reason)) continue;
        let changed: typeof b;
        switch (reason) {
          case "compiled-room-electrical-duty":
          case "enclosed-electrical-finding-owned":
          case "electrical-alarm-of-storey":
            changed = { ...b, rooms: [] };
            break;
          case "electrical-room-left-out":
            // Restore the very space the reason says was left out.
            if (!b.rooms.some((r) => r.part === "own")) continue;
            changed = { ...b, rooms: [...b.rooms, {
              ...b.rooms.find((r) => r.part === "own")!,
              space: built.forward(ctx.idOf(row.fields[1]!)),
            }] };
            break;
          case "electrical-coverage-from-building":
            changed = { ...b, electrical: { ...b.electrical, coverage: [] } };
            break;
          case "served-side-gfci":
            changed = { ...b, placement: { ...b.placement, placements: [] } };
            break;
          case "unwired-house-owes":
          case "unwired-finding-owned":
            // one panel anywhere and the house is no longer one with no wiring at all
            changed = { ...b, fittings: [...b.fittings, { fitting: "probe-panel", system: "electrical", kind: "panel", storey: b.storeys[0]!.id } as never] };
            break;
          default:
            continue;
        }
        expect(REASONS[reason]!.holds(row, ctx), row.raw).toBe(true);
        expect(REASONS[reason]!.holds(row, { ...ctx, built: { ...built, building: changed } }), row.raw).toBe(false);
        checked.add(reason);
      }
    }
    expect([...checked].sort()).toEqual([
      "compiled-room-electrical-duty", "electrical-alarm-of-storey",
      "electrical-coverage-from-building", "electrical-room-left-out", "enclosed-electrical-finding-owned", "served-side-gfci",
      "unwired-finding-owned", "unwired-house-owes",
    ]);
  }, 600_000);

  it("leaves an unwired house's debt unexplained when its state is turned over, and its finding unexplained when it lands nowhere", () => {
    let debts = 0, turned = 0, findings = 0, stranded = 0;
    for (const house of compareAll(discover([], { local: false }))) {
      const rows = house.rows.map(parse);
      const ctx = { ...house.ctx, rows };
      const unlanded = { ...ctx, ledger: { ...ctx.ledger, obligations: ctx.ledger.obligations.map((o) => ({ ...o, findings: [] })) } };
      for (const row of rows) {
        const reason = explain(row, ctx);
        if (reason === "unwired-house-owes") {
          debts++;
          const state = row.fields[4] === "failed" ? "proven" : "failed";
          const mutation = parse(row.raw.replace(`\t${row.fields[4]}\t${row.fields[5]}\t`, `\t${state}\t${state === "failed" ? "failed" : "provisional"}\t`));
          if (explain(mutation, { ...ctx, rows: rows.map((r) => (r === row ? mutation : r)) }) === null) turned++;
        } else if (reason === "unwired-finding-owned") {
          findings++;
          if (!REASONS[reason]!.holds(row, unlanded)) stranded++;
        }
      }
    }
    expect({ debts, findings }).toEqual({ debts: 110, findings: 43 });
    expect(turned).toBe(debts);
    expect(stranded).toBe(findings);
  }, 600_000);
});
