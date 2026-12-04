/** Each old/new difference is replayed by changing one measured input domain at a time. */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { analyzeFraming } from "@hearth/engine/src/core/structure/framing";
import { postSupportBelow, analyzeStructure, structureFloorSpans, structureRoofSpans, structureStairOpenings, structureRoofEdgeSupport, structureLateralBracing, beamSupportGaps, minBeamDepthMm, minPostSizeMm, minLintelDepthMm, LINTEL_REQUIRED_OVER_MM, LINTEL_MIN_BEARING_MM, storeysAboveCtx, type StructureContext } from "@hearth/engine/structure";
import { canonicalText, compile, structureFacts } from "../src/index";
import { importHouse } from "@hearth/model/adapter";
import { realHouses, oldHouses } from "./real-houses";

function summary(ctx: StructureContext): Record<string, unknown> {
  const a = analyzeStructure(ctx);
  const spans = [...ctx.levels.flatMap((s) => structureFloorSpans(a, s.id).map((v) => ({ ...v, id: `floor/${v.roomId}` }))), ...structureRoofSpans(a).map((v) => ({ ...v, id: `roof/${v.roofId}` }))];
  return {
    bearing: Object.fromEntries([...a.bearingWallIds].sort().map((id) => [id, a.requirementById.get(id)?.reason ?? "support"])),
    spans: Object.fromEntries(spans.map((s) => [s.id, { axis: s.axis, span: s.spanMm, limit: s.limitMm, from: s.from, to: s.to, ok: s.ok }])),
    beams: Object.fromEntries([...ctx.beams.values()].flat().map((beam) => [beam.id, beamSupportGaps(beam, (ctx.walls.get(beam.levelId) ?? []).filter((w) => a.bearingWallIds.has(w.id)), ctx.posts.get(beam.levelId) ?? [])])),
    openings: Object.fromEntries(structureStairOpenings(a).map((v) => [v.roomId, v])),
    roofEdges: Object.fromEntries(structureRoofEdgeSupport(a).map((v) => [v.roofId, v])),
    bracing: Object.fromEntries(structureLateralBracing(a).map((v) => [`${v.levelId}/${v.side}/${[...v.wallIds].sort().join("+")}`, v])),
  };
}
function flatten(v: unknown, at = "", out: Record<string, unknown> = {}): Record<string, unknown> {
  if (v && typeof v === "object") for (const [key, value] of Object.entries(v)) flatten(value, `${at}/${key}`, out);
  else out[at] = typeof v === "number" ? Math.round(v * 10) / 10 : v;
  return out;
}
function diff(a: unknown, b: unknown) {
  const x = flatten(a), y = flatten(b);
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].sort().filter((k) => x[k] !== y[k]).map((path) => ({ path, before: x[path] ?? null, after: y[path] ?? null }));
}
const domains: [keyof StructureContext, string][] = [
  ["levels", "Resolved datums and deterministic storey order."],
  ["walls", "Resolved/split axes, assembly thickness and outside classification; only walls reaching their supported plane; bearing seeds are measured beam seats rather than authored flags."],
  ["wallGroups", "Continuous collinear structural walls remain one candidate across topology splits; the existing greedy search tries the complete member, not arbitrary graph fragments."],
  ["rooms", "Resolved clear space outlines and identities replace independently drawn room polygons."],
  ["beams", "Resolved beam axes and sections replace the imported member coordinates."],
  ["posts", "Resolved post centres and sections replace the imported members."],
  ["openings", "Resolved opening intervals, including splits, moves or omissions recorded by the model importer."],
  ["floors", "Actual floor plates with courtyard, void and stair holes replace room-based loads and the 400 mm floor-join guess."],
  ["floorOpenings", "Actual cut holes replace whole stair-room rectangles."],
  ["roofs", "Union of resolved roof planes, including overhangs and courtyard holes, replaces the independent roof polygon."],
  ["roofSpanAreas", "Resolved covered faces at wall centrelines supply member spans separately from physical eaves, fixing false whole-eave-strip overruns without changing the span algorithm."],
];
const output = resolve(process.argv[2] ?? "docs/rebuild/structure-comparison");
mkdirSync(output, { recursive: true });
const rows = [];
const refused = oldHouses().map((h) => { const r = importHouse(h.house); return r.ok ? null : { house: h.label, reason: r.report.failure ?? "importer refused", report: r.report }; }).filter((h) => h !== null);
writeFileSync(resolve(output, "not-importable.json"), JSON.stringify(refused, null, 2) + "\n");
for (const h of realHouses()) {
  const started = performance.now(), building = compile(h.doc), ms = performance.now() - started;
  const next = structureFacts(building), initial = analyzeFraming(h.old).ctx;
  let ctx: StructureContext = initial, previous = summary(ctx);
  const stages = [];
  for (const [domain, reason] of domains) {
    ctx = { ...ctx, [domain]: next[domain] };
    const current = summary(ctx), changes = diff(previous, current);
    if (changes.length) stages.push({ domain, reason, changes });
    previous = current;
  }
  // All changed output atoms have a concrete input-domain transition. No residual is permitted.
  const residual = diff(previous, summary(next));
  if (residual.length) throw new Error(`${h.label}: unexplained residual ${canonicalText(residual)}`);
  const differences = diff(summary(initial), previous);
  const raw = analyzeFraming(h.old);
  const oldMembers = {
    beams: Object.fromEntries([...raw.ctx.beams.values()].flat().map((v) => {
      const span = beamSupportGaps(v, (raw.ctx.walls.get(v.levelId) ?? []).filter((w) => raw.bearingWallIds.has(w.id)), raw.ctx.posts.get(v.levelId) ?? []).longest;
      return [v.id, { width: v.widthMm, depth: v.depthMm, span, minimumDepth: minBeamDepthMm(v.material, span, storeysAboveCtx(raw.ctx, v.levelId) ? "floor" : "roof") }];
    })),
    posts: Object.fromEntries([...raw.ctx.posts.values()].flat().map((v) => [v.id, { support: postSupportBelow(raw.ctx, raw.bearingWallIds, v), size: v.sizeMm, height: v.heightMm, above: storeysAboveCtx(raw.ctx, v.levelId), minimumSize: minPostSizeMm(v.material, v.heightMm, storeysAboveCtx(raw.ctx, v.levelId)) }])),
    lintels: Object.fromEntries([...raw.ctx.openings.values()].flat().filter((v) => v.lintel || (raw.bearingWallIds.has(v.wallId) && v.widthMm > LINTEL_REQUIRED_OVER_MM)).map((v) => [v.id, { wall: v.wallId, width: v.widthMm, depth: v.lintel?.depthMm ?? null, bearing: v.lintel?.bearingMm ?? LINTEL_MIN_BEARING_MM, material: v.lintel?.material ?? null, minimumDepth: minLintelDepthMm(v.lintel?.material ?? "lvl", v.widthMm) }])),
  };
  const newMembers = {
    beams: Object.fromEntries(building.structure.beams.map((v) => { const solid = building.beams.find((b) => b.beam === v.beam)!; return [v.beam, { width: solid.width / 10, depth: solid.depth / 10, span: v.span / 10, minimumDepth: v.minimumDepth === null ? null : v.minimumDepth / 10 }]; })),
    posts: Object.fromEntries(building.structure.posts.map((v) => { const solid = building.posts.find((b) => b.post === v.post)!; return [v.post, { support: v.support, size: solid.size / 10, height: v.height / 10, above: v.storeysAbove, minimumSize: v.minimumSize === null ? null : v.minimumSize / 10 }]; })),
    lintels: Object.fromEntries(building.structure.lintels.map((v) => [v.opening, { wall: v.wall, width: v.width / 10, depth: v.depth === null ? null : v.depth / 10, bearing: v.bearing / 10, material: v.material, minimumDepth: v.minimumDepth / 10 }])),
  };
  const memberDifferences = diff(oldMembers, newMembers).map((v) => ({ ...v, reason: v.path.includes("/support") ? "Same below-support search on resolved post centres and bearing walls; identity changes have wall lineage recorded alongside." : v.path.includes("/span") || v.path.includes("/minimumDepth") ? "Same engine sizing algorithm applied to the resolved member's support gap / opening interval (see input transitions)." : v.path.includes("/height") || v.path.includes("/minimumSize") ? "Post height is the resolved datum extent; the same engine sizing algorithm uses that height and resolved storey count." : "Resolved identity, section or opening interval from the imported document; wall splits and all importer losses are recorded alongside." }));
  const name = h.label.replace(/[^a-zA-Z0-9_.-]/g, "-");
  writeFileSync(resolve(output, `${name}.json`), JSON.stringify({ house: h.label, importLosses: h.report, wallLineage: Object.fromEntries(h.wallIds), old: summary(initial), resolved: previous, differences, explanations: stages, residual, oldMembers, newMembers, memberDifferences, products: building.structure }, null, 2) + "\n");
  rows.push({ house: h.label, walls: h.walls, milliseconds: Math.round(ms * 10) / 10, oldFloorMax: Math.max(0, ...Object.values(summary(initial).spans as Record<string, { span: number }>).filter((_, i) => Object.keys(summary(initial).spans as object)[i]!.startsWith("floor/")).map((v) => Math.round(v.span))), newFloorMax: Math.max(0, ...building.structure.spans.filter((v) => v.kind === "floor").map((v) => v.span / 10)), differences: differences.length, transitions: stages.map((s) => `${s.domain}: ${s.changes.length}`).join(", "), report: `${name}.json` });
  console.log(h.label, h.walls, `${ms.toFixed(1)} ms`, differences.length, "differences; residual", residual.length);
}
writeFileSync(resolve(output, "index.json"), JSON.stringify(rows, null, 2) + "\n");
writeFileSync(resolve(output, "README.md"), `# Structural comparison\n\nThe same engine algorithms are used on both sides. Each report contains the complete old results, resolved results, every differing scalar (rounded to the document's 0.1 mm policy), and the measured-input transition that changes it. Transitions are counterfactual runs, not guessed explanations. There must be zero unexplained residuals. Member section, post-height and lintel comparisons are included separately with a reason on every differing scalar. Houses the importer refuses are listed in not-importable.json; no compatibility geometry is invented for them. Identity changes and importer losses are retained, not hidden. All products use tenths; the engine comparison uses millimetres.\n\n| House | Walls | Compile ms | Maximum floor span, old → resolved (mm) | Different scalars | Input transitions | Full report |\n|---|---:|---:|---:|---:|---|---|\n${rows.map((r) => `| ${r.house} | ${r.walls} | ${r.milliseconds} | ${r.oldFloorMax} → ${r.newFloorMax} | ${r.differences} | ${r.transitions} | [JSON](${r.report}) |`).join("\n")}\n`);
