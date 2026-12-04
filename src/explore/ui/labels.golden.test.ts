/**
 * Slice 1 of docs/rebuild/step5-explore-building-only.md: what a pick is called, which room a wall face looks into, what a spot is called and the "Go to" list, read from the building and not from the shape of
 * the house. The answers of the readers while they read the shape are frozen in `__golden__/labels.json` (`houses`: a count and a hash of every answer for each real house, in order; `serviceWords`: the
 * words the old readers used for a service item nobody named), and this test asks the same questions of the readers as they are now.
 *
 * The one change of words, on purpose: a service item (a device, a panel, a cable, a piece of heating equipment, a register, a duct, a fixture, a pipe, a stack) that nobody named used to be called by the
 * old shape's kind ("Device", "Panel", "Wire run", "Equipment"...); it is now called by its catalogue entry's plain label. They are not in the hash: `CHANGED_WORDS` below pins every one, old against new,
 * and the PR lists them. Everything else (a wall, a room, a floor, a door, a window, a roof, furniture, and every item somebody named) says what it said.
 *
 * A golden that is missing fails. To write it again from the code at hand (it should never be needed): `HEARTH_WRITE_GOLDEN=1`.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { realHouses } from "@hearth/compiler/testing";
import { liveOf } from "@hearth/model/live";
import { readVisit, type VisitBuilding } from "@hearth/scene";
import { compileLive } from "@/editor/compile-view";
import { parts } from "@/editor/compile-view.fixtures";
import type { HouseModel } from "@/core/model/types";
import type { ExploreHit } from "../contracts";
import { describePicked, goToGroups, roomAt, visitRoomName, wallFaceOf } from "./labels";

const GOLDEN = new URL("./__golden__/labels.json", import.meta.url).pathname;
const AT_RANDOM = new Set(["sample:sample", "sample:default"]);

/** Every kind of element a person can click on and be told something about (a finish, a circuit and a zone have no body to click). */
const PICKABLE = new Set(["wall", "door", "window", "room", "roof", "beam", "post", "furnishings.object", "plumbing.fixture", "plumbing.run", "plumbing.stack", "electrical.device", "electrical.panel", "electrical.wire-run", "hvac.equipment", "hvac.register", "hvac.duct", "hvac.thermostat"]);

const TYPE_OF: Record<string, string> = { "electrical.device": "deviceType", "hvac.equipment": "equipmentType", "hvac.register": "registerType", "hvac.duct": "ductType", "plumbing.fixture": "fixtureType", "plumbing.run": "runType" };
const SERVICE = new Set(["electrical.device", "electrical.panel", "electrical.wire-run", "hvac.equipment", "hvac.register", "hvac.duct", "hvac.thermostat", "plumbing.fixture", "plumbing.run", "plumbing.stack"]);

/** The key of an item nobody named: its kind and its catalogue type. Null for an item that is named, or is not a service item. */
function unnamedServiceKey(el: { kind: string; name?: string; label?: string } & Record<string, unknown>): string | null {
  if (!SERVICE.has(el.kind) || (el.label as string | undefined)?.trim() || el.name?.trim()) return null;
  const field = TYPE_OF[el.kind];
  return field ? `${el.kind}:${String(el[field])}` : el.kind;
}

/**
 * The words that changed, old against new, for an item nobody named. The old word is the one the shape's kind gave; the new one is the catalogue entry's plain label (a catalogue that had none now has
 * one: `REGISTER_DISPLAY_LABELS`, `DUCT_DISPLAY_LABELS`, `EQUIPMENT_DISPLAY_LABELS`, `RUN_TYPE_DISPLAY_LABELS`, `STACK_DISPLAY_LABEL`, `PANEL_DISPLAY_LABEL`, `CABLE_DISPLAY_LABEL`; they are the
 * `catalogue` table of `@hearth/words` now).
 */
export const CHANGED_WORDS: Record<string, [old: string, now: string]> = {
  "electrical.device:receptacle": ["Device", "Outlet"],
  "electrical.device:gfci-receptacle": ["Device", "Wet-area outlet"],
  "electrical.device:receptacle-20a": ["Device", "Heavy-duty outlet"],
  "electrical.device:usb-receptacle": ["Device", "Outlet with USB ports"],
  "electrical.device:switch": ["Device", "Light switch"],
  "electrical.device:three-way-switch": ["Device", "Two-way light switch"],
  "electrical.device:dimmer": ["Device", "Dimmer switch"],
  "electrical.device:ceiling-light": ["Device", "Ceiling light"],
  "electrical.device:recessed-light": ["Device", "Recessed light"],
  "electrical.device:pendant": ["Device", "Hanging light"],
  "electrical.device:wall-sconce": ["Device", "Wall light"],
  "electrical.device:fan": ["Device", "Ceiling fan"],
  "electrical.device:smoke-detector": ["Device", "Smoke alarm"],
  "electrical.device:co-detector": ["Device", "Carbon monoxide alarm"],
  "electrical.device:doorbell": ["Device", "Doorbell"],
  "electrical.device:thermostat": ["Device", "Thermostat"],
  "electrical.device:exterior-light": ["Device", "Outdoor light"],
  "electrical.device:range-outlet": ["Device", "Range outlet"],
  "electrical.device:dryer-outlet": ["Device", "Dryer outlet"],
  "electrical.device:ev-charger": ["Device", "Electric car charger"],
  "electrical.device:disconnect": ["Device", "Main shut-off switch"],
  "plumbing.fixture:toilet": ["Fixture", "Toilet"],
  "plumbing.fixture:lavatory": ["Fixture", "Bathroom sink"],
  "plumbing.fixture:kitchen-sink": ["Fixture", "Kitchen sink"],
  "plumbing.fixture:shower": ["Fixture", "Shower"],
  "plumbing.fixture:bathtub": ["Fixture", "Bathtub"],
  "plumbing.fixture:dishwasher": ["Fixture", "Dishwasher"],
  "plumbing.fixture:washing-machine": ["Fixture", "Washing machine"],
  "plumbing.fixture:water-heater": ["Fixture", "Water heater"],
  "plumbing.fixture:hose-bib": ["Fixture", "Outdoor tap"],
  "plumbing.fixture:utility-sink": ["Fixture", "Utility sink"],
  "plumbing.fixture:floor-drain": ["Fixture", "Floor drain"],
  "plumbing.fixture:water-service": ["Fixture", "Water service"],
  "plumbing.fixture:sewer-connection": ["Fixture", "Sewer connection"],
  "electrical.panel": ["Panel", "Electrical panel"],
  "electrical.wire-run": ["Wire run", "Cable"],
  "plumbing.stack": ["Stack", "Vertical drain pipe"],
  "hvac.thermostat": ["Thermostat", "Thermostat"],
  "hvac.equipment:air-handler": ["Equipment", "Air handler"],
  "hvac.equipment:furnace": ["Equipment", "Furnace"],
  "hvac.equipment:heat-pump-outdoor": ["Equipment", "Outdoor heat pump"],
  "hvac.equipment:mini-split-indoor": ["Equipment", "Indoor heat pump unit"],
  "hvac.equipment:mini-split-outdoor": ["Equipment", "Outdoor heat pump unit"],
  "hvac.equipment:erv": ["Equipment", "Fresh-air ventilator"],
  "hvac.equipment:exhaust-fan": ["Equipment", "Exhaust fan"],
  "hvac.equipment:range-hood": ["Equipment", "Range hood"],
  "hvac.register:supply-floor": ["Register", "Floor supply vent"],
  "hvac.register:supply-ceiling": ["Register", "Ceiling supply vent"],
  "hvac.register:supply-wall": ["Register", "Wall supply vent"],
  "hvac.register:return-wall": ["Register", "Wall return vent"],
  "hvac.register:return-ceiling": ["Register", "Ceiling return vent"],
  "hvac.duct:supply-trunk": ["Duct", "Main supply duct"],
  "hvac.duct:supply-branch": ["Duct", "Supply duct"],
  "hvac.duct:return": ["Duct", "Return duct"],
  "plumbing.run:supply-hot": ["Pipe run", "Hot water pipe"],
  "plumbing.run:supply-cold": ["Pipe run", "Cold water pipe"],
  "plumbing.run:drain": ["Pipe run", "Drain pipe"],
  "plumbing.run:vent": ["Pipe run", "Vent pipe"],
};

/** What the readers are asked. Written for the readers as they are: the one place to change when they take another form of the house. */
function readersOf(visit: VisitBuilding) {
  return {
    describe: (hit: ExploreHit) => describePicked(visit, hit),
    face: (hit: ExploreHit) => wallFaceOf(visit, hit),
    roomAt: (levelId: string, at: { x: number; y: number }) => roomAt(visit, levelId, at),
    groups: () => goToGroups(visit),
    roomName: visitRoomName,
  };
}

/** Every question the readers are asked of a house: a hit on each piece of each pickable element, and a grid of spots on each storey. */
export function questionsOf(model: HouseModel): { hits: { hit: ExploreHit; key: string | null }[]; spots: { levelId: string; x: number; y: number }[] } {
  const hits: { hit: ExploreHit; key: string | null }[] = [];
  const levelFloor = new Map(model.levels.map((l) => [l.id, l.elevationMm]));
  const at = (x: number, y: number, levelId: string, upMm: number): [number, number, number] => [x / 1000, ((levelFloor.get(levelId) ?? 0) + upMm) / 1000, y / 1000];
  for (const el of Object.values(model.elements).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!PICKABLE.has(el.kind)) continue;
    const key = unnamedServiceKey(el as never);
    const levelId = (el as { levelId?: string }).levelId ?? model.levels[0]!.id;
    const base = { elementId: el.id, distanceM: 1 };
    const add = (hit: ExploreHit) => hits.push({ hit, key });
    if (el.kind === "wall") {
      const mid = { x: (el.a.x + el.b.x) / 2, y: (el.a.y + el.b.y) / 2 };
      for (const surface of ["left", "right"] as const) add({ ...base, surface, layer: "wall", point: at(mid.x, mid.y, levelId, 1200) } as ExploreHit);
      add({ ...base, layer: "wall", point: at(mid.x + 1, mid.y + 1, levelId, 1200), normal: [0, 0, 1] } as ExploreHit);
    } else if (el.kind === "room") {
      const c = el.polygon.reduce((s, p) => ({ x: s.x + p.x / el.polygon.length, y: s.y + p.y / el.polygon.length }), { x: 0, y: 0 });
      for (const surface of ["floor", "ceiling", "walls"] as const) add({ ...base, surface, point: at(c.x, c.y, levelId, 0) } as ExploreHit);
    } else {
      const p = (el as { position?: { x: number; y: number } }).position ?? (el as { a?: { x: number; y: number } }).a ?? { x: 0, y: 0 };
      add({ ...base, point: at(p.x, p.y, levelId, 900) } as ExploreHit);
      for (const surface of ["leaf", "frame", "covering", "body"] as const) add({ ...base, surface, point: at(p.x, p.y, levelId, 900) } as ExploreHit);
    }
  }
  hits.push({ hit: { elementId: "site:ground", point: [0, 0, 0], distanceM: 1 }, key: null }, { hit: { elementId: "stair-a", layer: "stair", point: [0, 0, 0], distanceM: 1 }, key: null }, { hit: { elementId: "nothing", point: [0, 0, 0], distanceM: 1 }, key: null });
  const spots: { levelId: string; x: number; y: number }[] = [];
  for (const level of model.levels) {
    for (const el of Object.values(model.elements)) {
      if (el.kind !== "room" || el.levelId !== level.id) continue;
      const xs = el.polygon.map((p) => p.x), ys = el.polygon.map((p) => p.y);
      for (const f of [0.1, 0.5, 0.9]) for (const g of [0.1, 0.5, 0.9]) spots.push({ levelId: level.id, x: Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) * f, y: Math.min(...ys) + (Math.max(...ys) - Math.min(...ys)) * g });
    }
    spots.push({ levelId: level.id, x: -90000, y: -90000 });
  }
  return { hits, spots };
}

interface Answers { lines: string[]; words: Map<string, string> }

function answersOf(model: HouseModel, visit: VisitBuilding): Answers {
  const { hits, spots } = questionsOf(model);
  const read = readersOf(visit);
  const lines: string[] = [];
  const words = new Map<string, string>();
  for (const { hit, key } of hits) {
    const d = read.describe(hit);
    const face = read.face(hit);
    // an item nobody named: its word goes to the table, the rest of the line (what it is, what can go on it) stays in the hash
    if (key !== null) {
      const earlier = words.get(key);
      if (earlier !== undefined && earlier !== d.title) words.set(key, `${earlier} | ${d.title}`);
      else words.set(key, d.title);
    }
    lines.push(`pick\t${hit.elementId}\t${hit.surface ?? "-"}\t${d.kind}\t${key !== null ? "*" : d.title}\t${d.detail ?? "-"}\t${d.placement ?? "-"}\t${d.surface ?? "-"}\t${d.faceRoomId ?? "-"}\t${face ? `${face.room?.id ?? "-"}/${face.outside}` : "none"}`);
  }
  for (const s of spots) {
    const room = read.roomAt(s.levelId, { x: s.x, y: s.y });
    lines.push(`spot\t${s.levelId}\t${Math.round(s.x)}\t${Math.round(s.y)}\t${room ? `${room.id}\t${read.roomName(room)}` : "-"}`);
  }
  for (const g of read.groups()) lines.push(`group\t${g.levelId}\t${g.name}\t${g.rooms.map((r) => `${r.id}=${r.name}`).join(",")}`);
  return { lines, words };
}

describe("what a pick is called and where a spot is, on every real house", () => {
  it("are what the readers always said, but for the words of an item nobody named", async () => {
    const p = await parts();
    const houses: Record<string, { answers: number; hash: string }> = {};
    const serviceWords: Record<string, string> = {};
    for (const h of realHouses()) {
      if (AT_RANDOM.has(h.label)) continue;
      const live = liveOf(h.history, { id: h.old.id, createdAt: h.old.createdAt });
      const { lines, words } = answersOf(live.model, readVisit(compileLive(p, live.model, live, null)));
      houses[h.label] = { answers: lines.length, hash: createHash("sha1").update(lines.join("\n")).digest("hex") };
      for (const [key, word] of words) {
        const earlier = serviceWords[key];
        serviceWords[key] = earlier !== undefined && earlier !== word ? `${earlier} | ${word}` : word;
      }
    }
    if (process.env.HEARTH_WRITE_GOLDEN === "1") {
      mkdirSync(dirname(GOLDEN), { recursive: true });
      writeFileSync(GOLDEN, `${JSON.stringify({ houses, serviceWords: Object.fromEntries(Object.entries(serviceWords).sort()) }, null, 2)}\n`);
      return;
    }
    expect(existsSync(GOLDEN), "the golden is missing: it is written only with HEARTH_WRITE_GOLDEN=1").toBe(true);
    const frozen = JSON.parse(readFileSync(GOLDEN, "utf8")) as { houses: typeof houses; serviceWords: Record<string, string> };
    expect(Object.keys(houses).sort()).toEqual(Object.keys(frozen.houses).sort());
    const differ = Object.keys(frozen.houses).filter((label) => JSON.stringify(houses[label]) !== JSON.stringify(frozen.houses[label]));
    expect(differ, `houses whose words changed: ${differ.join(", ")}`).toEqual([]);
    // the words of an item nobody named: each is the one pinned in CHANGED_WORDS, or the one it always had where CHANGED_WORDS has none
    const wrong: string[] = [];
    for (const [key, now] of Object.entries(serviceWords)) {
      const was = frozen.serviceWords[key]!;
      const expected = CHANGED_WORDS[key]?.[1] ?? was;
      if (now !== expected) wrong.push(`${key}: said "${was}", now "${now}", pinned "${expected}"`);
      if (CHANGED_WORDS[key] && CHANGED_WORDS[key]![0] !== was) wrong.push(`${key}: pinned old word "${CHANGED_WORDS[key]![0]}" is not what it said ("${was}")`);
    }
    expect(wrong).toEqual([]);
    expect(Object.keys(frozen.serviceWords).filter((k) => !(k in serviceWords))).toEqual([]);
  }, 300_000);

  it("never show a catalogue id: a hyphenated kind is not a word a person reads", () => {
    for (const [, now] of Object.values(CHANGED_WORDS)) expect(now).not.toMatch(/[a-z]-[a-z]{2,}$|^[a-z]+-[a-z]+$/);
  });
});
