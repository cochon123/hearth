import { resolvedEnvelope } from "../envelope/resolve";
import type { HouseElement } from "../model/elements";
import { houseBuildingCode, houseClimate } from "../model/settings";
import type { HouseModel } from "../model/types";
import { siteFoundation, siteSoil } from "../site/site";

/**
 * Short, stable marks of what a sign-off was given for. The engineer's check
 * holds the structure's mark and the building approval the design's, so a
 * change that matters asks for the check, or the approval, again.
 */

/** Tags that change what the structure carries, e.g. a room open to the sky has no floor or roof over it. */
const STRUCTURAL_TAGS = new Set(["envelope:open-to-sky"]);

/**
 * The fields beams, joists, headers and footings are sized from, per kind
 * (core/structure). Door swing and style, names and finishes do not count.
 */
const STRUCTURAL_FIELDS: Record<string, readonly string[]> = {
  wall: ["levelId", "a", "b", "thicknessMm", "heightMm", "isLoadBearing", "wallRole"],
  door: ["levelId", "wallId", "offsetMm", "widthMm", "heightMm", "lintel"],
  window: ["levelId", "wallId", "offsetMm", "widthMm", "heightMm", "sillHeightMm", "lintel"],
  room: ["levelId", "polygon", "roomType"],
  roof: ["levelId", "polygon", "pitchDeg", "roofType"],
  beam: ["levelId", "a", "b", "widthMm", "depthMm", "material"],
  post: ["levelId", "position", "sizeMm", "heightMm", "material"],
};

/** Everything the building office approves: the building itself, not its furniture or finishes. */
const DESIGN_KINDS = new Set(Object.keys(STRUCTURAL_FIELDS));

function byId<T extends { id: string }>(list: T[]): T[] {
  return list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function structuralTags(element: HouseElement): string[] | undefined {
  const tags = (element.tags ?? []).filter((tag) => STRUCTURAL_TAGS.has(tag)).sort();
  return tags.length ? tags : undefined;
}

function structuralPart(element: HouseElement): Record<string, unknown> {
  const rec = element as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = { id: element.id, kind: element.kind, tags: structuralTags(element) };
  for (const field of STRUCTURAL_FIELDS[element.kind] ?? []) out[field] = rec[field];
  return out;
}

function levelsOf(model: HouseModel) {
  return byId(model.levels.map(({ id, elevationMm, heightMm }) => ({ id, elevationMm, heightMm })));
}

/**
 * Everything the structure was sized from: the storeys, the walls and
 * openings, the floors and roofs, the beams and posts, what the roof and
 * floors are built of (their weight), the climate (how deep the footings
 * go), the ground, and where the house stands and under which rules.
 */
export function structureFingerprint(model: HouseModel): string {
  const elements = byId(
    Object.values(model.elements)
      .filter((element) => element.kind in STRUCTURAL_FIELDS)
      .map(structuralPart) as { id: string }[],
  );
  const settings = model.settings;
  const envelope = resolvedEnvelope(model);
  return hash(
    stableJson({
      levels: levelsOf(model),
      elements,
      climate: houseClimate(settings),
      // Layers only: a preset's name does not weigh anything.
      buildUps: { wall: envelope.wall.layers, roof: envelope.roof.layers, floor: envelope.floor.layers },
      soil: siteSoil(settings?.site),
      foundation: siteFoundation(settings?.site),
      location: settings?.location ?? null,
      code: houseBuildingCode(settings) ?? null,
    }),
  );
}

/**
 * Everything the building office looks at: the whole building as drawn
 * (names aside), the lot and the services, the build-ups and where it
 * stands. Furniture, finishes and how the studio shows it do not count.
 */
export function approvalFingerprint(model: HouseModel): string {
  const elements = byId(
    Object.values(model.elements)
      .filter((element) => DESIGN_KINDS.has(element.kind))
      .map((element) => ({ ...element, name: undefined })),
  );
  const { site, envelope, location, buildingCode, climate } = model.settings ?? {};
  return hash(stableJson({ levels: levelsOf(model), elements, site, envelope, location, buildingCode, climate }));
}

function hash(text: string): string {
  // FNV-1a, 32-bit, twice with different seeds: short, and collisions are not a concern here.
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export type SignOffState = "confirmed" | "outdated" | "none";

/** Whether a named structural engineer has confirmed the structure as it stands now, or an earlier one. */
export function engineeringCheck(model: HouseModel): SignOffState {
  const check = model.settings?.engineering;
  if (!check?.confirmedFor || !check.engineer?.trim()) return "none";
  return check.confirmedFor === structureFingerprint(model) ? "confirmed" : "outdated";
}

/** Whether the building office approved the house as it stands now, or an earlier version. */
export function approvalCheck(model: HouseModel): SignOffState {
  const approval = model.settings?.approval;
  if (!approval?.approvedFor || !approval.reference?.trim()) return "none";
  return approval.approvedFor === approvalFingerprint(model) ? "confirmed" : "outdated";
}
