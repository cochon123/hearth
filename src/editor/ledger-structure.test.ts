import "./studio-ready.fixtures";
import { describe, expect, it } from "vitest";
import { beam, doorOn, GROUND, houseOf, post, rectPoly, roof, room, shell, UPPER, windowOn } from "@hearth/engine/src/core/structure/test-fixtures";
import { buildLedger, diffLedgers } from "@hearth/rules";
import { describeObligation, harmlessLossWords, lossWords } from "@hearth/words/ledger";
import { IMPORT_LOSS_CODES } from "../../packages/model/src/adapter/import-losses";
import { HARMLESS_LOSSES, isOwedLoss, LOSSES } from "../../packages/rules/src/left-out";
import { buildingOfDoc, sourceOf } from "@hearth/checks";

const walls = shell(GROUND, "g", 10000, 6000);
const north = walls[0]!;
const living = room("living", GROUND, "living", 100, 100, 9900, 5900);
const header = { material: "lvl", depthMm: 300, bearingMm: 150 } as const;

it("explicitly accounts for every importer loss code and owes unfamiliar losses by default", () => {
  for (const code of IMPORT_LOSS_CODES) {
    const described = Object.hasOwn(LOSSES, code);
    const harmless = HARMLESS_LOSSES.has(code);
    expect(described, code).toBe(!harmless);
    // every code has its words: why it is harmless, or what was held back
    expect(harmless ? harmlessLossWords(code) : lossWords(code, ""), code).not.toMatch(/^The house could not keep something here/);
    if (harmless) expect(harmlessLossWords(code), code).toBeTruthy();
    expect(isOwedLoss(code), code).toBe(described);
  }
  expect(isOwedLoss("future.repair")).toBe(true);
});

describe("structural readiness uses what the house actually builds", () => {
  it("fails a 1,500 mm opening 155 mm from the end of the wall on its built 135 mm header seat", () => {
    const house = houseOf([...walls, living, windowOn("near_end", north, 155, 1500, header), roof("roof", GROUND, rectPoly(0, 0, 10000, 6000))], 1);
    const building = buildingOfDoc(sourceOf(house)!.doc);
    const member = building.physicalStructure.members.find((m) => m.kind === "header" && m.source.includes("openings/near_end"));
    expect(member?.assumed.find((a) => a.code === "bearing.short")?.reason).toContain("135 mm");
    const debt = buildLedger(house).obligations.find((o) => o.id === "structure.lintel-bearing:el:near_end");
    expect(debt).toMatchObject({ state: "failed", measured: 135, required: 150 });
  });

  it("owes a beam end moved 200 mm, a door head lowered from 3,000 to 2,700 mm, and a discarded header", () => {
    const house = houseOf([
      ...walls, living,
      { ...doorOn("tall_door", north, 4000, 1000), heightMm: 3000 },
      windowOn("bad_header", north, 6500, 1000, { ...header, material: "unknown" as never }),
      beam("moved_beam", GROUND, { x: 2000, y: 300 }, { x: 2000, y: 3000 }, 300, 90, "steel"),
      post("support_post", GROUND, { x: 2000, y: 3000 }, 300),
    ]);
    const source = sourceOf(house)!;
    const ledger = buildLedger(house);
    for (const [id, code, message] of [
      ["moved_beam", "beam.end-moved", /200 mm.*moved/i],
      ["tall_door", "opening.clamped", /3\s?000 mm.*2\s?700 mm.*lowered/i],
      ["bad_header", "opening.lintel-unread", /header.*left out/i],
    ] as const) {
      expect(source.losses).toContainEqual(expect.objectContaining({ at: `elements/${id}`, code }));
      const debt = ledger.obligations.find((o) => o.id === `house.element-kept:el:${id}`);
      expect(debt, id).toMatchObject({ state: "failed", elementIds: [id], detail: { params: { loss: code } } });
      expect(describeObligation(debt!).join(" ")).toMatch(message);
    }
  });

  it("owns the over-span finding on the second region of 000_Roof and guards that debt from disappearing", () => {
    const second = shell(GROUND, "a", 10000, 9000).map((w) => ({ ...w, a: { ...w.a, x: w.a.x + 15000 }, b: { ...w.b, x: w.b.x + 15000 } }));
    const house = houseOf([
      ...shell(GROUND, "b", 10000, 9000), ...second,
      room("first_room", GROUND, "living", 100, 100, 9900, 8900),
      room("second_room", GROUND, "living", 15100, 100, 24900, 8900),
      roof("000_Roof", GROUND, rectPoly(0, 0, 25000, 9000), "flat"),
    ], 1);
    const before = buildLedger(house);
    const id = "structure.roof-span:el:r000_roof/1";
    const debt = before.obligations.find((o) => o.id === id);
    expect(debt).toBeDefined();
    const diff = diffLedgers(before, { ...before, ready: true, obligations: before.obligations.filter((o) => o.id !== id) });
    expect(diff.removed.find((r) => r.obligation.id === id)?.code).toBe("dropped-without-proof");
    expect(diff.readyAfter).toBe(false);
    expect(debt?.state).toBe("failed");
    expect(debt?.findings).toContain("struct.roof.support.r000_roof.1");
    expect(before.unowned.map((u) => u.issueId)).not.toContain("struct.roof.support.r000_roof.1");
  });
});

describe("a stack the drawing put on some floors only is owed on the others", () => {
  const stack = (id: string, levelId: string) => ({ id, kind: "plumbing.stack" as const, systemId: "plumbing" as const, levelId, name: id, position: { x: 5000, y: 3000 }, diameterMm: 100, servesLevelIds: [levelId], heightMm: 2700 });
  const body = [...shell(GROUND, "g", 10000, 6000), ...shell(UPPER, "u", 10000, 6000), room("ground_room", GROUND, "living", 100, 100, 9900, 5900), room("upper_room", UPPER, "bedroom", 100, 100, 9900, 5900), roof("roof", UPPER, rectPoly(0, 0, 10000, 6000))];

  it("owes the ground floor of a stack drawn from the first floor up, and the house is not ready", () => {
    const house = houseOf([...body, stack("upper_stack", UPPER)]);
    const source = sourceOf(house)!;
    const extended = (source.losses ?? []).filter((l) => l.code === "stack.extended");
    // the stack is kept whole (the network needs it), and the importer says which floor it added it to, once
    expect(extended).toHaveLength(1);
    const storey = extended[0]!.at.slice("storeys/".length);
    expect(buildingOfDoc(source.doc).plumbing.stacks.some((s) => s.storeys.length === 2)).toBe(true);
    const ledger = buildLedger(house);
    const debt = ledger.obligations.find((o) => o.id === `house.element-kept:stack.extended:${storey}`);
    expect(debt, "the ground floor owes the stack").toMatchObject({ state: "failed", detail: { params: { loss: "stack.extended" } } });
    expect(describeObligation(debt!).join(" ")).toMatch(/drain stack was drawn on other floors but not on this one/);
    expect(ledger.ready).toBe(false);
  });

  it("owes nothing of a stack drawn on every floor, and draws the debt away when the missing stack is drawn", () => {
    const partial = houseOf([...body, stack("upper_stack", UPPER)]);
    const whole = houseOf([...body, stack("upper_stack", UPPER), stack("ground_stack", GROUND)]);
    expect((sourceOf(whole)!.losses ?? []).filter((l) => l.code === "stack.extended")).toEqual([]);
    expect(buildLedger(whole).obligations.filter((o) => o.id.startsWith("house.element-kept:stack.extended"))).toEqual([]);
    const diff = diffLedgers(buildLedger(partial), buildLedger(whole));
    expect(diff.removed.filter((r) => r.obligation.id.startsWith("house.element-kept:stack.extended")).map((r) => r.code)).toEqual(["now-kept"]);
  });
});
