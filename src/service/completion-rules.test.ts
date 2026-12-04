import "@/editor/studio-ready.fixtures";
import { describe, expect, it } from "vitest";
import { defineIssue } from "@/core/validation";
import { createEmptyHouse } from "@/core/samples/empty";
import { buildSampleHouse } from "@/systems/sample";
import { approvedHouse, checkedHouse, placedHouse } from "@/core/readiness/test-house";
import { visibleUserParts } from "@/agent/prompt";
import { runAllValidation } from "@/core/registry";
import type { HouseModel } from "@/core/model/types";
import { ANALYSIS_SYSTEMS } from "@/systems/analysis-registry";
import {
  buildRepairContinuationContext,
  baselineOf,
  designCompletionNote,
  introducedFindings,
  layoutRegressions,
  referenceImagesForAudit,
  shouldContinueRepair,
  wholeHouseBrief,
} from "@/service/completion-rules";

// The sample house is built once for the file and checked once, not once for each test that reads it: no test here changes it (an edit is a copy with one element changed), and building it and checking it
// took most of a second each time.
let built: HouseModel | undefined;
const sampleHouse = () => (built ??= buildSampleHouse());
const checked = new WeakMap<HouseModel, ReturnType<typeof runAllValidation>>();
const issuesOf = (model: HouseModel) => {
  let issues = checked.get(model);
  if (!issues) checked.set(model, (issues = runAllValidation(model, ANALYSIS_SYSTEMS)));
  return issues;
};

describe("agent turn completion gate", () => {

  it("recognizes broad house-design briefs without matching a small edit", () => {
    expect(wholeHouseBrief([{ type: "text", text: "Design a cabin for weekends" }])).toBe(true);
    expect(wholeHouseBrief([{ type: "text", text: "I'd like a home for my family with room to grow" }])).toBe(true);
    expect(wholeHouseBrief([{ type: "text", text: "Please finish the whole house" }])).toBe(true);
    expect(wholeHouseBrief([{ type: "text", text: "Widen the kitchen window" }])).toBe(false);
  });

  it("never treats an empty model as a complete whole-house design", () => {
    const note = designCompletionNote(createEmptyHouse(), [], { wholeHouse: true });
    expect(note).toContain("early sketch");
    expect(note).toContain("enclosed residential room");
    expect(note).toContain("walls");
    expect(note).toContain("doorway");
  });

  it("names unresolved validation findings in a visible note", () => {
    const issue = defineIssue({
      id: "arch.egress.test",
      systemId: "architecture",
      code: "arch.egress.test",
      severity: "error",
      title: "Bedroom needs an exit",
      message: "No exterior exit was found.",
      elementIds: ["room_bedroom"],
    });
    const note = designCompletionNote(sampleHouse(), [issue], { wholeHouse: false });
    expect(note).toBe("Still open: 1 needs a fix. Most common: Bedroom needs an exit.");
  });

  it("counts what needs a fix and what is worth a look, never errors and warnings", () => {
    const finding = (n: number, severity: "error" | "warning") => defineIssue({
      id: `arch.mixed.${n}`,
      systemId: "architecture",
      code: `arch.mixed.${severity}`,
      severity,
      title: severity === "error" ? "Bedroom needs an exit" : "Dark room",
      message: "",
      elementIds: [`el_${n}`],
    });
    const note = designCompletionNote(sampleHouse(), [finding(1, "error"), finding(2, "error"), finding(3, "warning")], { wholeHouse: false }) ?? "";
    expect(note).toMatch(/^Still open: 2 need a fix and 1 is worth a look\./);
    expect(note).not.toMatch(/errors?|warnings?/i);
  });

  it("summarises hundreds of repeated findings by kind without doubled punctuation", () => {
    const finding = (n: number, title: string) => defineIssue({
      id: `mep.clash.${n}`,
      systemId: "mep",
      code: `mep.clash.${title.length}`,
      severity: "warning",
      title,
      suggestion: "Separate the runs by at least 25 mm so they can be installed and maintained.",
      message: title,
      elementIds: [`el_${n}`],
    });
    const issues = [
      ...Array.from({ length: 5 }, (_, n) => finding(n, "Pipe and duct need separation")),
      ...Array.from({ length: 2 }, (_, n) => finding(10 + n, "Switch is not by the door.")),
      finding(20, "Duct crosses a beam"),
      finding(21, "Long duct run"),
    ];
    const note = designCompletionNote(sampleHouse(), issues, { wholeHouse: false });
    expect(note).toBe(
      "Still open: 9 are worth a look. Most common: Pipe and duct need separation (5), Switch is not by the door (2), Duct crosses a beam, and 1 other kind.",
    );
  });

  it("does not describe an unchecked structure as construction-ready", () => {
    const note = designCompletionNote(sampleHouse(), [], { wholeHouse: true });
    expect(note).toContain("Not for construction: some of the design is still open.");
    expect(note).toContain("Gutters and downpipes are sized from each roof's area");
    expect(note).not.toContain("does not check roof drainage");
    expect(note).toContain("The building office still has to approve the house");
    expect(note).toContain("an engineer still has to confirm them");
    expect(note).toContain("There is no lot.");
    // The note is for the person, never directions to the AI.
    expect(note).not.toMatch(/ask the person|rather than guess/);
  });

  it("drops the engineer's caveat only once the person records an engineer's check", () => {
    const house = checkedHouse();
    const note = designCompletionNote(house, [], { wholeHouse: true }) ?? "";
    expect(note).not.toContain("an engineer still has to confirm them");
    // Complete, so it goes to the building office for approval, and stays not for construction.
    expect(note).toContain("can go to the building office for approval");
    expect(note).toContain("They stay not for construction.");
    expect(note).toMatch(/Reviewed by .+ \(structural engineer\), \d{4}-\d{2}-\d{2}\./);
    expect(note).not.toContain("still open");
    const approved = designCompletionNote(approvedHouse(), [], { wholeHouse: true }) ?? "";
    // Recorded sign-offs never turn into a construction claim.
    expect(approved).not.toMatch(/ready for construction|issued for construction|ready to build/i);
    expect(approved).toContain("The drawings stay not for construction");
    expect(approved).toMatch(/Reviewed by the building office \(approval .+\), \d{4}-\d{2}-\d{2}/);
    expect(approved).not.toContain("building office still has to approve");
    const unchecked = designCompletionNote(placedHouse(), [], { wholeHouse: true }) ?? "";
    expect(unchecked).toContain("Not for construction: some of the design is still open.");
    expect(unchecked).toContain("an engineer still has to confirm them");
    // Said once, in the gate's own words, not repeated from the readiness list.
    expect(unchecked).not.toContain("No structural engineer has checked it yet");
  });

  it("does not accept a patio-only shell as a residential house", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    model.elements.patio = {
      id: "patio", kind: "room", systemId: "architecture", levelId, name: "Private patio", roomType: "other",
      tags: ["envelope:open-to-sky"], polygon: [],
    };
    model.elements.wall = {
      id: "wall", kind: "wall", systemId: "architecture", levelId, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 },
      thicknessMm: 200, heightMm: 2700, isLoadBearing: true, wallRole: "external",
    };
    model.elements.door = {
      id: "door", kind: "door", systemId: "architecture", levelId, wallId: "wall", offsetMm: 0,
      widthMm: 900, heightMm: 2100, swing: "left", doorType: "single",
    };
    expect(designCompletionNote(model, [], { wholeHouse: true })).toContain("enclosed residential room");
  });

  it("continues after partial model progress even when blocker identities stay the same", () => {
    const issue = defineIssue({
      id: "arch.egress.test",
      code: "arch.egress.test",
      systemId: "architecture",
      severity: "error",
      title: "Bedroom needs an exit",
      message: "No exterior exit was found.",
      suggestion: "Add an exterior rescue opening.",
      elementIds: ["room_bedroom"],
    });
    expect(shouldContinueRepair([issue], 0)).toBe(true);
    expect(shouldContinueRepair([issue], 1, true)).toBe(true);
    expect(shouldContinueRepair([issue], 1, false)).toBe(false);
    expect(shouldContinueRepair([issue], 2, true)).toBe(false);
    expect(shouldContinueRepair([], 0)).toBe(false);
  });

  it("leaves warnings, even physical clashes, to the design partner", () => {
    const clash = defineIssue({
      id: "arch.spatial.solid-clash.element_a.element_b",
      code: "arch.spatial.solid-clash",
      systemId: "architecture",
      severity: "warning",
      title: "Two objects occupy the same space",
      message: "Their physical volumes overlap.",
      suggestion: "Move one object until their physical volumes no longer overlap.",
      elementIds: ["element_a", "element_b"],
    });
    const daylight = defineIssue({
      id: "arch.life.daylight.room_a",
      code: "arch.life.daylight",
      systemId: "architecture",
      severity: "warning",
      title: "Room is dark",
      message: "The room needs more daylight.",
      elementIds: ["room_a"],
    });
    expect(shouldContinueRepair([clash, daylight], 0, true)).toBe(false);
  });

  it("keeps exact repair findings and the original brief in hidden house context", () => {
    const issue = defineIssue({
      id: "arch.egress.test",
      code: "arch.egress.test",
      systemId: "architecture",
      severity: "error",
      title: "Bedroom needs an exit",
      message: "No exterior exit was found.",
      suggestion: "Add an exterior rescue opening.",
      elementIds: ["room_bedroom"],
    });
    const context = buildRepairContinuationContext(sampleHouse(), [issue], [
      { type: "text", text: "Design a compact courtyard home" },
    ]);
    expect(context).toContain('"originalBrief":"Design a compact courtyard home"');
    expect(context).toContain('"programAudit":true');
    expect(context).toContain("Compare the requested spaces");
    expect(context).toContain('"id":"arch.egress.test"');
    expect(context).toContain("Add an exterior rescue opening.");
    expect(visibleUserParts([{ type: "text", text: context }])).toEqual([]);
  });

  it("reattaches original images to completion audits", () => {
    const image = { type: "image" as const, dataUrl: "data:image/png;base64,AA==", name: "site.png", mime: "image/png" as const, bytes: 1 };
    expect(referenceImagesForAudit([{ type: "text", text: "Design a home from this image" }, image])).toEqual([image]);
    const context = buildRepairContinuationContext(sampleHouse(), [], [image]);
    expect(context).toContain("Attached image: site.png");
  });

  it("follows up only on blocking findings the request introduced, and stops when they stop falling", () => {
    const finding = (code: string, ids: string[]) => defineIssue({
      id: `${code}.${ids.join(".")}`,
      systemId: "architecture",
      code,
      severity: "error",
      title: code,
      message: code,
      elementIds: ids,
    });
    const old = finding("arch.room.unreachable", ["room_a"]);
    const mine = finding("arch.door.overlap", ["door_new"]);
    const introduced = introducedFindings([old, mine], baselineOf([old]));
    expect(introduced).toEqual([mine]);
    expect(introducedFindings([old], undefined)).toEqual([old]);
    expect(shouldContinueRepair(introducedFindings([old], baselineOf([old])), 0)).toBe(false);
    expect(shouldContinueRepair(introduced, 0)).toBe(true);
    expect(shouldContinueRepair(introduced, 1, true, 1)).toBe(false);
    expect(shouldContinueRepair(introduced, 1, true, 2)).toBe(true);
  });

  it("counts a finding the request made blocking or more severe as the request's", () => {
    const lift = (severity: "warning" | "error", blocking: boolean) => defineIssue({
      id: "arch.lift.missing",
      systemId: "architecture",
      code: "arch.lift.missing",
      severity,
      title: "Lift",
      message: "A lift is needed.",
      elementIds: [],
      blocking,
    });
    expect(introducedFindings([lift("error", true)], baselineOf([lift("warning", false)]))).toHaveLength(1);
    expect(introducedFindings([lift("warning", false)], baselineOf([lift("warning", false)]))).toHaveLength(0);
    expect(introducedFindings([lift("warning", false)], baselineOf([lift("error", true)]))).toHaveLength(0);
  });
});


describe("layout regressions", () => {
  const check = (before: HouseModel, after: HouseModel) => layoutRegressions({
    before,
    after,
    issuesBefore: issuesOf(before),
    issuesAfter: issuesOf(after),
  });
  const withElement = (model: HouseModel, element: HouseModel["elements"][string]): HouseModel => ({
    ...model,
    elements: { ...model.elements, [element.id]: element },
  });

  it("reports nothing for an untouched house, whatever it already had", () => {
    const sample = sampleHouse();
    expect(check(sample, sample)).toEqual([]);
  });

  it("names a fridge moved into a doorway", () => {
    const sample = sampleHouse();
    const fridge = sample.elements.furn_gf_fridge;
    if (!fridge || fridge.kind !== "furnishings.object") throw new Error("sample fridge missing");
    // In front of the laundry door, on the kitchen side.
    const after = withElement(sample, { ...fridge, position: { x: 9010, y: 5100 } });
    const found = check(sample, after);
    expect(found.some((item) => item.text.startsWith("The doorway is blocked.") &&
      item.elementIds.includes("furn_gf_fridge") && item.elementIds.includes("gf_door_laundry"))).toBe(true);
  });

  it("names a fridge moved out of the kitchen", () => {
    const sample = sampleHouse();
    const fridge = sample.elements.furn_gf_fridge;
    if (!fridge || fridge.kind !== "furnishings.object") throw new Error("sample fridge missing");
    // Out in the living room, clear of every wall and door.
    const found = check(sample, withElement(sample, { ...fridge, position: { x: 3500, y: 3300 } }));
    expect(found.map((item) => item.text)).toContain(
      "Refrigerator stands outside the kitchen. “Refrigerator” is not in a kitchen, so cooking means crossing the house between it and the counters. Move it back into the kitchen, along its counters.",
    );
  });

  it("says the fridge is out of the kitchen when it stands in another room", () => {
    const sample = sampleHouse();
    const fridge = sample.elements.furn_gf_fridge;
    const living = sample.elements.gf_room_living;
    if (!fridge || fridge.kind !== "furnishings.object" || !living || living.kind !== "room") throw new Error("sample fridge or living room missing");
    // Rooms are what the walls close, so a kitchen's drawn outline pulled back does not take the fridge out of it, and the importer carries no piece standing outside the walls: out of the kitchen means in another room.
    const xs = living.polygon.map((p) => p.x), ys = living.polygon.map((p) => p.y);
    const moved = { ...fridge, position: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 } };
    const found = check(sample, withElement(sample, moved)).find((item) => item.text.startsWith("Refrigerator stands outside the kitchen."));
    expect(found?.text).toContain("is not in a kitchen");
    expect(found?.elementIds).toEqual(["furn_gf_fridge"]);
  });

  it("names a fridge moved to the far end of the kitchen", () => {
    const sample = sampleHouse();
    const fridge = sample.elements.furn_gf_fridge;
    if (!fridge || fridge.kind !== "furnishings.object") throw new Error("sample fridge missing");
    const sink = Object.values(sample.elements).find((el) => el.kind === "plumbing.fixture" && el.fixtureType === "kitchen-sink");
    if (!sink || sink.kind !== "plumbing.fixture") throw new Error("sample kitchen sink missing");
    const far = { x: sink.position.x + (sink.position.x > 6000 ? -4500 : 4500), y: sink.position.y };
    const kitchen = sample.elements.gf_room_kitchen;
    // Keep it in the kitchen, so only the distance speaks.
    const after = kitchen && kitchen.kind === "room"
      ? withElement(withElement(sample, { ...fridge, position: far }), { ...kitchen, polygon: [{ x: -20000, y: -20000 }, { x: 20000, y: -20000 }, { x: 20000, y: 20000 }, { x: -20000, y: 20000 }] })
      : sample;
    expect(check(sample, after).some((item) => item.text.startsWith("Refrigerator is far from the sink."))).toBe(true);
  });

  it("names a door that a new room now captures", () => {
    const sample = sampleHouse();
    const pantry = {
      id: "gf_room_pantry",
      kind: "room",
      name: "Pantry",
      roomType: "pantry",
      levelId: "lvl_ground",
      systemId: "architecture",
      polygon: [{ x: 8500, y: 4000 }, { x: 9800, y: 4000 }, { x: 9800, y: 5400 }, { x: 8500, y: 5400 }],
    } as HouseModel["elements"][string];
    const found = check(sample, withElement(sample, pantry));
    const door = found.find((item) => item.elementIds[0] === "gf_door_laundry");
    expect(door?.text).toMatch(/now opens between .*“Pantry”/);
    expect(door?.elementIds).toContain("gf_room_pantry");
  });

  it("lets a door stop opening into a room, as long as it gains none", () => {
    const sample = sampleHouse();
    const elements = { ...sample.elements };
    delete elements.gf_room_laundry;
    expect(check(sample, { ...sample, elements }).filter((item) => item.elementIds[0] === "gf_door_laundry")).toEqual([]);
  });

  it("leaves a door the edit moved on purpose alone, and services to their own trades", () => {
    const sample = sampleHouse();
    const door = sample.elements.gf_door_laundry;
    if (!door || door.kind !== "door") throw new Error("sample laundry door missing");
    const found = check(sample, withElement(sample, { ...door, offsetMm: door.offsetMm + 400 }));
    expect(found.filter((item) => item.elementIds[0] === "gf_door_laundry")).toEqual([]);
    expect(found.every((item) => !/cable|circuit|pipe|duct/i.test(item.text))).toBe(true);
  });
});
