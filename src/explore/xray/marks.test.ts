import { xrayFixture } from "./compiled-fixture.test-support";
import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { XRAY_LAYERS, type ExploreHit } from "../contracts";
import { filterXray } from "./specs";
import { EMPTY_GAZE, floorRotation, markTextCost, sampleGaze, selectMarks, type MarkContext } from "./marks";

const model = buildSampleHouse("2026-01-01T00:00:00Z");
const built = xrayFixture(model, { levelIds: model.levels.map(l => l.id), layers: XRAY_LAYERS });
const room = built.texts.find(t => t.kind === "room")!;
const wall = built.lines.find(l => l.kind === "interior" && l.roomId === room.roomId)!;
const context: MarkContext = { roomId: room.roomId!, levelId: room.levelId!, lookingAt: null, cameraOutside: false, camera: [room.position[0], room.position[1] + 1.6, room.position[2]] };
const hit = (id: string): ExploreHit => ({ elementId: id, point: [0, 0, 0], distanceM: 2 });

describe("calm surface marks", () => {
  it("keeps the current room stamp and two floor tapes within budget", () => {
    const result = selectMarks(built, context);
    expect(result.texts.filter(t => t.kind === "room")).toHaveLength(1);
    expect(result.lines).toHaveLength(2);
    expect(result.lines.every(l => l.kind === "span")).toBe(true);
    expect(result.texts.every(t => t.roomId === room.roomId)).toBe(true);
    expect(result.texts.reduce((sum, text) => sum + markTextCost(text), 0)).toBeLessThanOrEqual(8);
  });
  it("shows the gazed wall and suppresses its parallel tape", () => {
    const result = selectMarks(built, { ...context, lookingAt: hit(wall.wallId!) });
    expect(result.lines.some(l => l.id === wall.id)).toBe(true);
    expect(result.lines.filter(l => l.kind === "span")).toHaveLength(1);
    expect(result.texts.every(t => t.roomId === room.roomId)).toBe(true);
  });
  it("shows only the targeted opening on the room side", () => {
    const opening = built.texts.find(t => t.kind === "opening")!;
    const roomText = built.texts.find(t => t.kind === "room" && t.roomId === opening.roomId)!;
    const result = selectMarks(built, { ...context, roomId: opening.roomId!, camera: [roomText.position[0], 1.6, roomText.position[2]], lookingAt: hit(opening.openingId!) });
    const openings = result.texts.filter(t => t.kind === "opening");
    expect(openings.length).toBeGreaterThan(0);
    expect(openings.every(t => t.openingId === opening.openingId)).toBe(true);
  });
  it("keeps wall gaze through a 0.6 second gap and clears it on room change", () => {
    const sticky = sampleGaze(built, { ...context, lookingAt: hit(wall.wallId!) }, EMPTY_GAZE, 10);
    expect(sampleGaze(built, context, sticky, 10.59).wallId).toBe(wall.wallId);
    expect(sampleGaze(built, context, sticky, 10.61).wallId).toBeNull();
    expect(sampleGaze(built, { ...context, roomId: "other" }, sticky, 10.1).wallId).toBeNull();
    expect(selectMarks(built, context, sticky).lines.some(l => l.id === wall.id)).toBe(true);
  });
  it("AI focus replaces gaze and still respects the cap", () => {
    const other = built.lines.find(l => l.kind === "interior" && l.roomId === room.roomId && l.wallId !== wall.wallId)!;
    const result = selectMarks(built, { ...context, lookingAt: hit(other.wallId!), focusIds: [wall.wallId!] });
    expect(result.lines.some(l => l.id === wall.id)).toBe(true);
    expect(result.lines.some(l => l.id === other.id)).toBe(false);
    expect(selectMarks(built, { ...context, focusIds: Object.keys(model.elements) }).texts.length).toBeLessThanOrEqual(8);
  });
  it("outside shows at most four facing facades and scoped room stamps; fly shows stamps only", () => {
    const outside = { ...context, roomId: null, cameraOutside: true, camera: [0, 1.6, -2] as const };
    const result = selectMarks(built, outside);
    expect(result.lines.length).toBeGreaterThan(0);
    expect(result.lines.length).toBeLessThanOrEqual(4);
    expect(result.lines.every(l => l.kind === "exterior" && l.normal && (outside.camera[0] - l.a[0]) * l.normal[0] + (outside.camera[2] - l.a[2]) * l.normal[2] > 0)).toBe(true);
    expect(result.texts.every(t => t.levelId === room.levelId)).toBe(true);
    expect(result.texts.filter(t => t.kind === "room").every(t => !t.text.includes("ceiling"))).toBe(true);
    const fly = selectMarks(built, { ...outside, cameraOutside: false });
    expect(fly.lines).toHaveLength(0);
    expect(fly.texts.filter(t => t.kind === "room").length).toBeLessThanOrEqual(6);
  });
  it("layer gates reuse the prebuilt marks", () => {
    const result = selectMarks(filterXray(built, ["rooms"]), { ...context, lookingAt: hit(wall.wallId!) });
    expect(result.lines).toHaveLength(0);
    expect(result.texts.every(t => t.kind === "room")).toBe(true);
  });
  it("keeps the six nearest overview stamps beyond 14 m within the mesh budget", () => {
    const overview = { ...context, roomId: null, camera: [22, 20, 25] as const };
    const result = selectMarks(built, overview);
    const stamps = result.texts.filter(text => text.kind === "room");
    const distance = (text: typeof room) => Math.hypot(...text.position.map((value, index) => value - overview.camera[index]!));
    const nearest = built.texts.filter(text => text.kind === "room" && text.levelId === overview.levelId)
      .sort((a, b) => distance(a) - distance(b)).slice(0, 6);
    expect(stamps.map(text => text.id)).toEqual(nearest.map(text => text.id));
    expect(stamps.length).toBeGreaterThan(4);
    expect(stamps.every(text => text.overview && text.text === text.overviewText && distance(text) > 14)).toBe(true);
    expect(result.texts.reduce((sum, text) => sum + markTextCost(text), 0)).toBeLessThanOrEqual(8);
    expect(result.lines).toHaveLength(0);
  });
  it("puts the facade number on the face near the entrance without changing its span", () => {
    const outside = { ...context, roomId: null, cameraOutside: true, camera: [1.6, 1.6, 11.6] as const };
    const result = selectMarks(built, outside);
    const line = result.lines.find(line => line.kind === "exterior" && line.normal?.[2] === 1)!;
    const label = result.texts.find(text => text.id === `${line.id}:label`)!;
    expect(label.position[0]).toBeGreaterThanOrEqual(Math.min(line.a[0], line.b[0]));
    expect(label.position[0]).toBeLessThanOrEqual(Math.max(line.a[0], line.b[0]));
    expect(label.position[2]).toBeCloseTo(line.a[2]);
    expect(label.position[1]).toBeGreaterThan(0.5);
    expect(line).toEqual(built.lines.find(original => original.id === line.id));
  });
  it("imperial stamps and openings retain house units", () => {
    const imperial = xrayFixture({ ...model, settings: { ...model.settings, units: "imperial" } }, { levelIds: [room.levelId!], layers: XRAY_LAYERS });
    const result = selectMarks(imperial, { ...context, lookingAt: hit(imperial.texts.find(t => t.kind === "opening" && t.roomId === context.roomId)!.wallId!) });
    expect(result.texts.find(t => t.kind === "room")?.text).toContain("ft²");
    expect(result.texts.filter(t => t.kind === "dimension").every(t => t.text.includes("'"))).toBe(true);
    expect(result.texts.filter(t => t.kind === "opening").length).toBeGreaterThan(0);
    expect(result.texts.filter(t => t.kind === "opening").every(t => t.text.includes("'"))).toBe(true);
  });
  it("flips floor text 180 degrees on opposite sides without billboard rotation", () => {
    expect(floorRotation([-Math.PI / 2, 0, 0], [0, 0.024, 0], [0, 1.6, 3])).toEqual([-Math.PI / 2, 0, 0]);
    expect(floorRotation([-Math.PI / 2, 0, 0], [0, 0.024, 0], [0, 1.6, -3])).toEqual([-Math.PI / 2, 0, Math.PI]);
    expect(room.position[1]).toBeCloseTo(0.03);
  });
});
