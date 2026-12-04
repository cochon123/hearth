import { findingWords } from "@hearth/words/findings";
import type { DiagnosticMeta, IssueScope } from "./types";

/**
 * The plan check's catalogue of finding codes: which system each belongs to, how widely its findings group, and whether it blocks. What a finding is called and what to do about it are words, in
 * `@hearth/words` (the `findings` table), by the same code.
 */
interface CatalogEntry<C extends string> {
  code: C;
  systemId: string;
  scope?: IssueScope;
  /** Override default (errors block, warnings/notes do not). */
  blocking?: boolean;
}

function d<C extends string>(code: C, systemId: string, extra: Omit<CatalogEntry<C>, "code" | "systemId"> = {}): CatalogEntry<C> {
  return { code, systemId, ...extra };
}

const ENTRIES = [
  d("arch.wall.short", "architecture", { scope: "level" }),
  d("arch.host.missing", "architecture", { scope: "level" }),
  d("arch.opening.wider", "architecture", { scope: "level" }),
  d("arch.opening.outside", "architecture", { scope: "level" }),
  d("arch.door.overlap", "architecture", { scope: "level" }),
  d("arch.window.overlap", "architecture", { scope: "level" }),
  d("arch.opening.overlap", "architecture", { scope: "level" }),
  d("arch.window.corner", "architecture", { scope: "level" }),
  d("arch.wall.openings", "architecture", { scope: "level" }),
  d("arch.spatial.solid-clash", "architecture", { scope: "level" }),
  d("arch.spatial.post-clash", "architecture", { scope: "level" }),
  d("arch.spatial.door-swing", "architecture", { scope: "level" }),
  d("arch.spatial.door-passage", "architecture", { scope: "level" }),
  d("arch.spatial.panel-clearance", "architecture", { scope: "level" }),
  d("arch.spatial.stair-headroom", "architecture", { scope: "level" }),
  d("arch.spatial.mep-structure", "architecture", { scope: "level" }),
  d("arch.spatial.mep-clearance", "architecture", { scope: "level" }),
  d("arch.norms.room.small", "architecture", { scope: "level" }),
  d("arch.norms.room.narrow", "architecture", { scope: "level" }),
  d("arch.norms.room.elongated", "architecture", { scope: "level" }),
  d("arch.norms.kitchen.missing", "architecture", { scope: "house" }),
  d("arch.norms.bath.missing", "architecture", { scope: "house" }),
  d("arch.envelope.wall.u", "architecture", { scope: "house" }),
  d("arch.envelope.roof.u", "architecture", { scope: "house" }),
  d("arch.envelope.floor.u", "architecture", { scope: "house" }),
  d("arch.envelope.window.u", "architecture", { scope: "house" }),
  d("arch.envelope.vapour", "architecture", { scope: "house" }),
  d("arch.envelope.wall.thin", "architecture", { scope: "level" }),
  d("arch.site.outside", "architecture", { scope: "house" }),
  d("arch.site.setback", "architecture", { scope: "house" }),
  d("arch.site.soil.fill", "architecture", { scope: "house" }),
  d("struct.beam.span", "structure", { scope: "level" }),
  d("struct.wall.opening", "structure", { scope: "level" }),
  d("struct.wall.lintel", "structure", { scope: "level" }),
  d("struct.wall.bearing.missing", "structure", { scope: "level" }),
  d("struct.floor.span", "structure", { scope: "level" }),
  d("struct.beam.size", "structure", { scope: "level" }),
  d("struct.post.size", "structure", { scope: "level" }),
  d("struct.post.height", "structure", { scope: "level" }),
  d("struct.roof.support", "structure", { scope: "level" }),
  d("struct.stair.opening", "structure", { scope: "level" }),
  d("struct.lateral.bracing", "structure", { scope: "level" }),
  d("struct.wall.zero", "structure", { scope: "level" }),
  d("plumbing.run.slope.missing", "plumbing", { scope: "level" }),
  d("plumbing.run.slope.range", "plumbing", { scope: "level" }),
  d("plumbing.run.dia.toilet", "plumbing", { scope: "level" }),
  d("plumbing.run.dia.dfu", "plumbing", { scope: "level" }),
  d("plumbing.run.dia.min", "plumbing", { scope: "level" }),
  d("plumbing.run.short", "plumbing", { scope: "level" }),
  d("plumbing.fixture.unvented", "plumbing", { scope: "level" }),
  d("plumbing.fixture.nohot", "plumbing", { scope: "level" }),
  d("plumbing.fixture.roomtype", "plumbing", { scope: "level" }),
  d("plumbing.fixture.nowall", "plumbing", { scope: "level" }),
  d("plumbing.fixture.hosebib", "plumbing", { scope: "level" }),
  d("plumbing.fixture.nocold", "plumbing", { scope: "level" }),
  d("plumbing.fixture.nodrain", "plumbing", { scope: "level" }),
  d("plumbing.fixture.drain.duplicate", "plumbing", { scope: "level" }),
  d("plumbing.fixture.dishwasher.sink", "plumbing", { scope: "level" }),
  d("plumbing.fixture.dishwasher.direct", "plumbing", { scope: "level" }),
  d("plumbing.fixture.hotwait", "plumbing", { scope: "level" }),
  d("plumbing.drain.backwards", "plumbing", { scope: "level" }),
  d("plumbing.drain.orphan", "plumbing", { scope: "level" }),
  d("plumbing.drain.deadend", "plumbing", { scope: "level" }),
  d("plumbing.vent.orphan", "plumbing", { scope: "level" }),
  d("plumbing.stack.base", "plumbing", { scope: "house" }),
  d("plumbing.stack.sewer", "plumbing", { scope: "house" }),
  d("plumbing.stack.roof", "plumbing", { scope: "house" }),
  d("plumbing.stack.size", "plumbing", { scope: "house" }),
  d("plumbing.stack.place.outside", "plumbing", { scope: "level" }),
  d("plumbing.stack.place.opening", "plumbing", { scope: "level" }),
  d("plumbing.stack.place.exposed", "plumbing", { scope: "level" }),
  d("plumbing.sewer.missing", "plumbing", { scope: "house" }),
  d("plumbing.sewer.level", "plumbing", { scope: "house" }),
  d("plumbing.sewer.wall", "plumbing", { scope: "house" }),
  d("plumbing.service.missing", "plumbing", { scope: "house" }),
  d("plumbing.service.wall", "plumbing", { scope: "house" }),
  d("plumbing.heater.feed", "plumbing", { scope: "house" }),
  d("plumbing.heater.place", "plumbing", { scope: "house" }),
  d("plumbing.heater.sealed", "plumbing", { scope: "house" }),
  d("plumbing.heater.flue", "plumbing", { scope: "house" }),
  d("plumbing.heater.air", "plumbing", { scope: "house" }),
  d("plumbing.heater.relief", "plumbing", { scope: "house" }),
  d("plumbing.supply.floating", "plumbing", { scope: "level" }),
  d("plumbing.supply.size", "plumbing", { scope: "level" }),
  d("plumbing.plant.noheater", "plumbing", { scope: "house" }),
  d("plumbing.stack.continue", "plumbing", { scope: "house" }),
  d("plumbing.run.route.outside", "plumbing", { scope: "level" }),
  d("plumbing.run.route.opening", "plumbing", { scope: "level" }),
  d("plumbing.run.freeze", "plumbing", { scope: "level" }),
  d("plumbing.drain.fall", "plumbing", { scope: "level" }),
  d("electrical.panel.absent", "electrical", { scope: "house" }),
  d("electrical.panel.spaces", "electrical", { scope: "house" }),
  d("electrical.receptacle.spacing", "electrical", { scope: "level" }),
  d("electrical.gfci.missing", "electrical", { scope: "level" }),
  d("electrical.circuit.overload", "electrical", { scope: "house" }),
  d("electrical.circuit.gauge", "electrical", { scope: "house" }),
  d("electrical.wire.gauge", "electrical", { scope: "level" }),
  d("electrical.device.uncircuited", "electrical", { scope: "level" }),
  d("electrical.room.nolight", "electrical", { scope: "level" }),
  d("electrical.room.noswitch", "electrical", { scope: "level" }),
  d("electrical.smoke.bedroom", "electrical", { scope: "level" }),
  d("electrical.co.level", "electrical", { scope: "level" }),
  d("electrical.kitchen.sa", "electrical", { scope: "room" }),
  d("electrical.gfci.wet", "electrical", { scope: "level" }),
  d("electrical.wire.route.outside", "electrical", { scope: "level" }),
  d("electrical.wire.route.opening", "electrical", { scope: "level" }),
  d("hvac.room.no-supply", "hvac", { scope: "level" }),
  d("hvac.room.low-cfm", "hvac", { scope: "level" }),
  d("hvac.level.no-return", "hvac", { scope: "level" }),
  d("hvac.duct.undersized", "hvac", { scope: "level" }),
  d("hvac.duct.long", "hvac", { scope: "level" }),
  d("hvac.duct.flex-long", "hvac", { scope: "level" }),
  d("hvac.equipment.undersized", "hvac", { scope: "house" }),
  d("hvac.equipment.oversized", "hvac", { scope: "house" }),
  d("hvac.zone.no-stat", "hvac", { scope: "level" }),
  d("hvac.stat.exterior", "hvac", { scope: "level" }),
  d("hvac.stat.near-supply", "hvac", { scope: "level" }),
  d("hvac.bath.no-fan", "hvac", { scope: "level" }),
  d("hvac.kitchen.no-hood", "hvac", { scope: "room" }),
  d("hvac.minisplit.no-outdoor", "hvac", { scope: "house" }),
  d("hvac.duct.route.outside", "hvac", { scope: "level" }),
  d("hvac.duct.route.opening", "hvac", { scope: "level" }),
  d("hvac.duct.envelope", "hvac", { scope: "level" }),
  d("hvac.duct.unheated", "hvac", { scope: "level" }),
  d("hvac.duct.unfed", "hvac", { scope: "level" }),
  d("hvac.duct.bulkhead", "hvac", { scope: "level" }),
  d("furnishings.unknown", "furnishings", { scope: "level" }),
  d("furnishings.outside-room", "furnishings", { scope: "level" }),
];

/** Every finding code the catalogue knows. */
export type DiagnosticCode = (typeof ENTRIES)[number]["code"];
export const DIAGNOSTIC_CODES: readonly DiagnosticCode[] = ENTRIES.map((entry) => entry.code);

const BY_CODE = new Map<string, CatalogEntry<DiagnosticCode>>(ENTRIES.map((entry) => [entry.code, entry]));
const CODES_LONGEST_FIRST = [...BY_CODE.keys()].sort((a, b) => b.length - a.length);

/** A code's catalogue entry with its words, in English: the engine's findings are read by the AI, which always reads English. */
export function diagnosticMeta(code: string | undefined): DiagnosticMeta | undefined {
  if (!code) return undefined;
  const entry = BY_CODE.get(code);
  return entry ? { ...entry, ...findingWords(code, "en")! } : undefined;
}

/** Longest registered code that equals `id` or is a dotted prefix of it. */
export function diagnosticCodeFromId(id: string): string | undefined {
  for (const code of CODES_LONGEST_FIRST) {
    if (id === code || id.startsWith(`${code}.`)) return code;
  }
  return undefined;
}
