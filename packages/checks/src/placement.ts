/** Placement findings read measurements shared by electrical and HVAC. */
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import { rectangleFootprint } from "@hearth/engine/src/core/spatial";
import { HVAC_REGISTER_TYPES } from "@hearth/engine/hvac";
import type { CheckContext } from "./context";
export function placementIssues(c: CheckContext, systemId: "electrical" | "hvac"): Issue[] {
  return c.building.placement.placements.filter(p => p.system === systemId && p.supported === false).map(p => {
    const name = c.name("fittings", p.fitting) ?? c.building.fittings.find(f => f.fitting === p.fitting)?.label ?? "Fitting";
    const wall = p.support === 'wall', code = `${systemId}.placement.${p.support}`;
    return { id: `${code}.${p.fitting}`, code, systemId, severity: 'error', title: wall ? 'This fitting has no solid wall behind it' : 'This fitting has no ceiling above it', message: wall ? `“${name}” is unsupported, past a wall end, or overlaps a door or window.` : `“${name}” sits under an opening or outside the finished ceiling.`, suggestion: wall ? 'Place its whole back on a solid wall face at the intended height.' : 'Move it beneath a continuous ceiling, or choose a wall-mounted fitting.', elementIds: [p.fitting], levelId: p.storey };
  });
}

/** Air outlets that crowd each other, and floor grilles that furniture stands over: what only heating asks of where a register is put. */
export function registerPlacementIssues(c: CheckContext): Issue[] {
  const issues: Issue[] = [];
  const kinds = new Set<string>(HVAC_REGISTER_TYPES);
  const registers = c.building.fittings.filter((f) => f.system === "hvac" && kinds.has(f.kind));
  const name = (id: string, fallback: string, of = "fittings") => c.name(of, id) ?? fallback;
  const at = (f: { at: { x: number; y: number } }) => ({ x: f.at.x / 10, y: f.at.y / 10 });
  const size = (f: { width: number; depth: number }) => Math.max(f.width, f.depth) / 10;
  const report = (code: string, level: string, ids: string[], title: string, message: string, suggestion: string, severity: Issue["severity"]) => {
    issues.push({ id: `hvac.placement.${code}.${[...ids].sort().join(".")}`, code: `hvac.placement.${code}`, systemId: "hvac", severity, title, message, suggestion, elementIds: ids, levelId: level });
  };
  for (const reg of registers) {
    for (const other of registers) {
      if (other.storey !== reg.storey || other.fitting <= reg.fitting) continue;
      if (other.kind.split("-")[1] !== reg.kind.split("-")[1] || Math.abs(other.elevation - reg.elevation) / 10 >= 150) continue;
      const a = at(reg), b = at(other);
      const gap = Math.hypot(b.x - a.x, b.y - a.y) - size(reg) / 2 - size(other) / 2;
      if (gap < 500) report("register-spacing", reg.storey, [reg.fitting, other.fitting], "Air outlets are crowded together", "These air outlets sit too close together to distribute air evenly.", "Spread the outlets around the room and keep supply air away from returns.", "warning");
    }
    if (!reg.kind.endsWith("floor")) continue;
    for (const piece of c.building.furniture) {
      if (piece.storey !== reg.storey || piece.elevation / 10 > 100) continue;
      const footprint = rectangleFootprint(at(piece), piece.width / 10 + reg.width / 10, piece.depth / 10 + reg.depth / 10, piece.rotation);
      if (pointInPolygon(at(reg), footprint)) report("register-blocked", reg.storey, [reg.fitting, piece.furniture], "Furniture covers an air outlet", `“${name(piece.furniture, "Furniture", "furnishings")}” covers “${name(reg.fitting, reg.label ?? "Air outlet")}”.`, "Move the outlet clear of furniture so air can flow freely.", "error");
    }
  }
  return issues;
}
