/**
 * The material list against the one it replaces, on every house of the repository (review of #190). `packages/quantities/fixtures/lines-old.json` is the list as the engine counted it off the house shape,
 * system by system, and `old-quantities/` is the code that counted it: the file is held to the code (`quantities-freeze.ts` writes it), and a reason recomputes the old figure with the code, not from the file.
 *
 * Every line of every house that moves more than 2% (or goes, or is new) is in `fixtures/lines-differences.json` with its figures and a reason that holds (`quantities-reasons.ts`): the figure before is
 * what the old code counts, the figure after is the list now, and what the importer did (left a piece out, redefined a room or a roof, made a room of a space, found a wall the other way) is owed in the
 * ledger as a failed debt. A line that shrinks because the importer left something out is never "measured better", and a "before" of 10,000 m² is not a reason.
 */
import { describe, expect, it } from "vitest";
import "../../packages/checks/src/index";
import { MaterialListUnavailable, quantityLines } from "../../packages/checks/src/index";
import { rememberShapeDocument } from "@hearth/engine/src/core/building-source";
import { oldHouses } from "../../packages/compiler/scripts/real-houses";
import explained from "../../packages/quantities/fixtures/lines-differences.json";
import frozen from "../../packages/quantities/fixtures/lines-old.json";
import { freezeAll } from "./quantities-freeze";
import { citesOf, explain, houseOf, rowsOf, type House, type OldLine, type Row } from "./quantities-reasons";

const was = frozen as unknown as Record<string, { lines: OldLine[]; rollup: { subtotal: number } }>;
const houses = new Map<string, House>();
const house = (label: string): House => {
  let h = houses.get(label);
  if (!h) {
    const old = oldHouses().find((x) => x.label === label)!;
    h = houseOf(label, old.house, was[label]!.lines)!;
    houses.set(label, h);
  }
  return h;
};
const labels = oldHouses().map((h) => h.label);
const key = (r: Omit<Row, "reason" | "cites">) => [r.house, r.id, r.change, r.before, r.asBuilt, r.after, r.priceBefore, r.priceAfter].join("|");

describe("the material list against the frozen one", () => {
  it("holds the file to the old code, on all 25 houses", () => {
    expect(labels).toHaveLength(25);
    expect(Object.keys(was).sort()).toEqual([...labels].sort());
    expect(JSON.parse(JSON.stringify(freezeAll()))).toEqual(frozen);
  }, 300_000);

  it("opens every house, makes its list the same every time, and names only elements the shape has", () => {
    for (const label of labels) {
      const h = house(label);
      expect(h, `${label} is opened by the studio`).not.toBeNull();
      const shape = h.live.model;
      const lines = quantityLines(shape);
      expect(new Set(lines.map((l) => l.id)).size === lines.length || lines.some((l) => /lvl_[0-9a-f]{8,12}/.test(l.id)), label).toBe(true);
      for (const l of lines) {
        expect(Number.isFinite(l.quantity), `${label} ${l.id}`).toBe(true);
        for (const id of l.elementIds) expect(shape.elements[id], `${label} ${l.id} ${id}`).toBeDefined();
      }
      // the same shape, copied and told its document, is the same list (the order and the figures)
      const copy = structuredClone(shape);
      rememberShapeDocument(copy, h.live.history.head);
      expect(quantityLines(copy).map((l) => [l.id, l.quantity]), label).toEqual(lines.map((l) => [l.id, l.quantity]));
    }
  }, 300_000);

  it("never gives an empty list for a house that cannot be read: it says why, in the importer's words", () => {
    // the shape the studio derived, without its document (as a reader that is sent only the shape has it): importing it again is refused for b03-ranch
    const bare = JSON.parse(JSON.stringify(house("bench:b03-ranch").live.model));
    let said: unknown;
    try {
      quantityLines(bare);
    } catch (error) {
      said = error;
    }
    expect(said).toBeInstanceOf(MaterialListUnavailable);
    expect((said as MaterialListUnavailable).message).toMatch(/could not be made/);
    expect((said as MaterialListUnavailable).reason.length).toBeGreaterThan(0);
  });

  it("accounts for every line that moves more than 2% on any of the 25 houses, and each reason is borne out", () => {
    const rows = explained as unknown as Row[];
    const wrong: string[] = [];
    const actual: Omit<Row, "reason" | "cites">[] = [];
    for (const label of labels) {
      const h = house(label);
      for (const row of rowsOf(h)) {
        actual.push(row);
        const named = rows.find((r) => key(r) === key(row));
        if (!named) wrong.push(`${key(row)}: not in the inventory (${explain(row, h) ?? "no reason holds"})`);
        else if (explain(row, h) !== named.reason) wrong.push(`${key(row)}: ${named.reason} does not hold (${explain(row, h) ?? "no reason does"})`);
        else if (JSON.stringify(citesOf(row, h)) !== JSON.stringify(named.cites)) wrong.push(`${key(row)}: the debts it cites are not the ledger's`);
      }
    }
    expect(wrong).toEqual([]);
    expect(actual.map(key).sort()).toEqual(rows.map(key).sort());
  }, 600_000);

  it("rejects a reason that is not true: a 'before' of 10,000 m², an 'after' that is not the list, and a change the ledger does not owe", () => {
    const h = house("bench:b02-family");
    const rows = rowsOf(h);
    const walls = rows.find((r) => r.id === "arch.qty.walls.int.area")!;
    expect(explain(walls, h)).not.toBeNull();
    // the reviewer's mutation: the figure before is not what the old code counted
    expect(explain({ ...walls, before: 10_000 }, h)).toBeNull();
    expect(explain({ ...walls, after: (walls.after ?? 0) * 1.6 }, h)).toBeNull();
    // the importer's part rests on the ledger: with its debts gone, nothing about the house's lists is explained by it
    const unowed = { ...h, ledger: { ...h.ledger, obligations: h.ledger.obligations.filter((o) => o.kind !== "house.element-kept") } };
    const moved = rows.filter((r) => r.before !== r.asBuilt);
    expect(moved.length).toBeGreaterThan(0);
    for (const row of moved) expect(explain(row, rebacked(unowed)), key(row)).toBeNull();
  }, 300_000);
});

/** The house with its changes owed against its own (now emptier) ledger: the debts are looked up again. */
function rebacked(h: House): House {
  return { ...h, changes: h.changes.map((c) => ({ ...c, debt: c.owed === false ? c.debt : (h.ledger.obligations.find((o) => o.kind === "house.element-kept" && (c.what === "space" ? o.id.includes(c.code) : o.elementIds[0] === c.id)) ?? null)?.id ?? null })) };
}
