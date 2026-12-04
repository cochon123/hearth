/**
 * The structure findings of a resolved building, read from its structure product (`structure/building`: bearing, spans, headers, beams, posts, openings, roof edges, bracing, load paths) and the
 * resolved members. The product holds the measurements; this decides which are findings. Sizes are the engine's rule-of-thumb limits, as before: a finding says "about", and the engineer confirms.
 */
import { LINTEL_MIN_BEARING_MM, LINTEL_REQUIRED_OVER_MM, MAX_OPENING_EDGE_MM, MAX_ROOF_OVERHANG_MM, MIN_BEAM_WIDTH_MM, MIN_BRACE_PANEL_MM, MIN_SOLID_FRACTION } from "@hearth/engine/structure";
import { roofOfRegion, roofRegionIds } from "./roof-regions";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { CheckContext, formatModelLength, formatModelSize, mm } from "./context";

const idOf = (source: string): string => source.slice(source.indexOf("/") + 1);

export function validateStructure(c: CheckContext): Issue[] {
  const issues: Issue[] = [];
  const s = c.building.structure;
  const meters = (tenths: number) => formatModelLength(c, mm(tenths), 2);
  const size = (tenths: number) => formatModelSize(c, mm(tenths));
  const levelName = (id: string) => c.levels.find((l) => l.id === id)?.name ?? "this level";
  const roomOf = (region: string) => c.building.rooms.find((r) => r.id === region)?.space ?? region;
  const roomName = (space: string) => c.rooms.find((r) => r.id === space)?.name;
  const roofIds = roofRegionIds(c.building);
  /** The finding's key for a region of a roof: the roof's own id for its first region (the common case), `<roof>.<n>` for the others. */
  const regionKey = (region: string) => {
    const n = region.slice(region.lastIndexOf("/") + 1);
    return n === "0" ? roofOfRegion(region) : `${roofOfRegion(region)}.${n}`;
  };
  const wall = (id: string) => c.building.walls.find((w) => w.wall === id);
  const bearing = new Set(s.bearing.map((v) => v.wall));
  const wallName = (id: string) => c.name("walls", id) ?? id;

  for (const span of s.spans.filter((v) => v.kind === "floor" && !v.ok)) {
    const space = roomOf(span.region);
    issues.push({
      id: `struct.floor.span.${space}`,
      systemId: "structure",
      severity: "error",
      code: "struct.floor.span",
      title: "The floor above spans too far",
      message: `“${roomName(space) ?? space}” on ${levelName(span.storey)} has a clear span of ${meters(span.span)} under the floor above. Ordinary floor joists reach about ${meters(span.limit)}.`,
      suggestion: "Add a beam with posts under the middle of that span, or a load-bearing wall.",
      elementIds: [space],
      levelId: span.storey,
      roomId: space,
      fix: { type: "structure.autoFrame", payload: { levelId: span.storey } },
    });
  }

  for (const v of s.beams) {
    const beam = c.building.beams.find((b) => b.beam === v.beam);
    if (!beam) continue;
    const name = c.name("beams", beam.beam) ?? beam.beam;
    const ends = [beam.bearing.a === 0 ? "start" : "", beam.bearing.b === 0 ? "end" : ""].filter(Boolean);
    if (ends.length > 0) {
      issues.push({
        id: `struct.beam.support.${beam.beam}`,
        systemId: "structure",
        severity: "error",
        code: "struct.beam.support",
        title: "Beam end has no support",
        message: `Beam “${name}” has an unsupported ${ends.join(" and ")} end. A beam must bear on a post, beam, or load-bearing wall at each end.`,
        suggestion: "Extend the beam to a support or add a designed post or bearing wall.",
        elementIds: [beam.beam],
        levelId: beam.storey,
      });
    }
    if (v.maximumSpan !== null && v.span > v.maximumSpan) {
      issues.push({
        id: `struct.beam.span.${beam.beam}`,
        systemId: "structure",
        severity: "error",
        code: "struct.beam.span",
        message: `Beam “${name}” has an unsupported span of ${meters(v.span)}; a ${beam.material} beam should not run more than ${meters(v.maximumSpan)} between supports. Add a post or shorten the run.`,
        elementIds: [beam.beam, ...beam.source.slice(1).map(idOf)],
        levelId: beam.storey,
        fix: { type: "structure.autoFrame", payload: { levelId: beam.storey } },
      });
      continue;
    }
    const problems: string[] = [];
    if (v.minimumDepth !== null && beam.depth < v.minimumDepth) {
      problems.push(`it is ${size(beam.depth)} deep and a ${beam.material} beam carrying the ${v.carries === "floor" ? "floor above" : "roof"} over ${meters(v.span)} needs about ${size(v.minimumDepth)}`);
    }
    const needWidth = beam.material === "timber" || beam.material === "lvl" || beam.material === "steel" ? MIN_BEAM_WIDTH_MM[beam.material] * 10 : null;
    if (needWidth !== null && beam.width < needWidth) problems.push(`it is only ${size(beam.width)} wide; a ${beam.material} beam needs at least ${size(needWidth)}`);
    if (problems.length > 0) {
      issues.push({
        id: `struct.beam.size.${beam.beam}`,
        systemId: "structure",
        severity: "error",
        code: "struct.beam.size",
        title: "This beam is too small for its span",
        message: `Beam “${name}” on ${levelName(beam.storey)}: ${problems.join("; ")}. The plan shows a rule-of-thumb size only; the engineer confirms the member.`,
        suggestion: "Deepen the beam, use a stronger material, or add a post to shorten its span.",
        elementIds: [beam.beam],
        levelId: beam.storey,
        fix: { type: "structure.autoFrame", payload: { levelId: beam.storey } },
      });
    }
  }

  for (const v of s.posts) {
    const post = c.building.posts.find((p) => p.post === v.post);
    if (!post || v.minimumSize === null || post.size >= v.minimumSize) continue;
    const name = c.name("posts", post.post) ?? post.post;
    issues.push({
      id: `struct.post.size.${post.post}`,
      systemId: "structure",
      severity: "error",
      code: "struct.post.size",
      title: "This post is too small",
      message: `Post “${name}” on ${levelName(post.storey)} is ${size(post.size)} square; a ${post.material} post ${meters(v.height)} tall under ${v.storeysAbove === 0 ? "the roof" : v.storeysAbove === 1 ? "one floor and the roof" : `${v.storeysAbove} floors and the roof`} needs about ${size(v.minimumSize)}. The plan shows a rule-of-thumb size only; the engineer confirms the member.`,
      suggestion: "Use a wider post, or a steel one.",
      elementIds: [post.post],
      levelId: post.storey,
      fix: { type: "structure.autoFrame", payload: { levelId: post.storey } },
    });
  }

  // A wide opening in a bearing wall needs a header specified on the opening itself; a beam or a tag drawn over it says nothing of where the member sits or what it carries.
  const wide = s.lintels.filter((l) => bearing.has(l.wall) && l.width > LINTEL_REQUIRED_OVER_MM * 10);
  for (const wallId of [...new Set(wide.filter((l) => l.material === null).map((l) => l.wall))].sort()) {
    const open = wide.filter((l) => l.wall === wallId && l.material === null);
    const w = wall(wallId)!;
    issues.push({
      id: `struct.wall.opening.${wallId}`,
      systemId: "structure",
      severity: "error",
      code: "struct.wall.opening",
      message: `Load-bearing wall “${wallName(wallId)}” has an opening wider than ${meters(LINTEL_REQUIRED_OVER_MM * 10)} whose lintel elevation and structural capacity are unverified.`,
      suggestion: "Specify the header on the opening itself: material, depth and bearing at each side. A plan-view beam or tag cannot clear this finding.",
      elementIds: [wallId, ...open.map((l) => l.opening)],
      levelId: w.storey,
      fix: { type: "structure.autoFrame", payload: { levelId: w.storey } },
    });
  }
  for (const l of wide.filter((v) => v.material !== null && v.depth !== null)) {
    const w = wall(l.wall)!;
    const problems: string[] = [];
    if (l.depth! < l.minimumDepth) problems.push(`a ${l.material} header ${size(l.depth!)} deep is too shallow for ${meters(l.width)}; it needs about ${size(l.minimumDepth)}`);
    if (l.bearing < LINTEL_MIN_BEARING_MM * 10) problems.push(`it bears ${size(l.bearing)} on the wall; it needs ${size(LINTEL_MIN_BEARING_MM * 10)} each side`);
    if (l.measuredBearing.a < l.bearing - 10 || l.measuredBearing.b < l.bearing - 10) problems.push("the wall ends before the header can bear on it");
    if (l.z1 !== null && l.z1 > w.z1) problems.push("the header runs above the top of the wall");
    if (problems.length === 0) continue;
    issues.push({
      id: `struct.wall.lintel.${l.opening}`,
      systemId: "structure",
      severity: "error",
      code: "struct.wall.lintel",
      title: "This header cannot carry its opening",
      message: `“${c.name("openings", l.opening) ?? l.opening}” in “${wallName(l.wall)}”: ${problems.join("; ")}.`,
      suggestion: "Deepen the header, give it a stronger material, or narrow the opening.",
      elementIds: [l.opening, l.wall],
      levelId: w.storey,
      fix: { type: "structure.autoFrame", payload: { levelId: w.storey } },
    });
  }

  // Load path: every bearing wall or post above the lowest storey lands on structure below, within the check's tolerance.
  for (const v of s.loadPaths.filter((p) => !p.supported)) {
    if (v.kind === "wall") {
      issues.push({
        id: `struct.loadpath.wall.${v.element}`,
        systemId: "structure",
        severity: "error",
        code: "struct.loadpath.wall",
        title: "Load-bearing wall has an unsupported run",
        message: `Load-bearing wall “${wallName(v.element)}” on ${levelName(v.storey)} has about ${meters(v.unsupported ?? v.length)} without nearby support below.`,
        suggestion: "Align support below the unsupported length or add a designed beam under it. This check does not size structural members.",
        elementIds: [v.element],
        levelId: v.storey,
      });
    } else {
      issues.push({
        id: `struct.loadpath.post.${v.element}`,
        systemId: "structure",
        severity: "error",
        code: "struct.loadpath.post",
        title: "Post has no support below",
        message: `Post “${c.name("posts", v.element) ?? v.element}” on ${levelName(v.storey)} has no nearby wall, beam, or post on the level below.`,
        suggestion: "Align it with a structural support below or provide a designed transfer member. This check does not size structural members.",
        elementIds: [v.element],
        levelId: v.storey,
      });
    }
  }

  for (const span of s.spans.filter((v) => v.kind === "roof" && !v.ok)) {
    const roof = roofOfRegion(span.region);
    issues.push({
      id: `struct.roof.support.${regionKey(span.region)}`,
      systemId: "structure",
      severity: "error",
      code: "struct.roof.support",
      message: `“${c.name("roofs", roof) ?? roof}” spans ${meters(span.span)} between the walls and beams that hold it up. A roof like this reaches about ${meters(span.limit)} without help.`,
      suggestion: "Add a load-bearing wall or a beam with posts under the middle of the roof, or narrow the roof.",
      elementIds: [roofIds.get(span.region)!],
      levelId: span.storey,
      fix: { type: "structure.autoFrame", payload: { levelId: span.storey } },
    });
  }
  for (const edge of s.roofEdges.filter((v) => !v.ok && v.at)) {
    const roof = roofOfRegion(edge.roof);
    issues.push({
      id: `struct.roof.support.edge.${regionKey(edge.roof)}`,
      systemId: "structure",
      severity: "error",
      code: "struct.roof.support",
      message: `An edge of “${c.name("roofs", roof) ?? roof}” runs about ${meters(edge.unsupported)} with no wall, beam or post under it within ${meters(MAX_ROOF_OVERHANG_MM * 10)}. The roof floats there.`,
      suggestion: "Bring a load-bearing wall or a beam with posts under that edge, or pull the roof back to the walls.",
      elementIds: [roofIds.get(edge.roof)!],
      levelId: edge.storey,
      fix: { type: "structure.autoFrame", payload: { levelId: edge.storey } },
    });
  }
  for (const opening of s.openings) {
    const worst = opening.unsupportedEdges.map((i) => opening.edges[i]!).reduce<(typeof opening.edges)[number] | null>((w, e) => (!w || e.unsupported > w.unsupported ? e : w), null);
    if (!worst) continue;
    const of = idOf(opening.source[0] ?? opening.id);
    issues.push({
      id: `struct.stair.opening.${of}`,
      systemId: "structure",
      severity: "error",
      code: "struct.stair.opening",
      message: `The stairwell opening in “${roomName(of) ?? of}” has an edge with about ${meters(worst.unsupported)} of floor cut and nothing under it. Cut floor joists need a wall or beam under an edge longer than ${meters(MAX_OPENING_EDGE_MM * 10)}.`,
      suggestion: "Put a load-bearing wall or a beam with posts under the long edge of the stairwell, or make the opening smaller.",
      elementIds: [of],
      levelId: opening.storey,
      roomId: of,
      fix: { type: "structure.autoFrame", payload: { levelId: opening.storey } },
    });
  }
  for (const line of s.bracing.filter((v) => v.tooOpen || v.bareCorners.length > 0)) {
    const where = `The ${line.side} side of ${levelName(line.storey)}`;
    const percent = Math.round((line.solid / (line.length || 1)) * 100);
    const messages: string[] = [];
    if (line.tooOpen) messages.push(`${where} is only ${percent}% solid wall (${meters(line.solid)} of ${meters(line.length)}) once doors and windows are taken out. Wind pushing on that side needs at least ${Math.round(MIN_SOLID_FRACTION * 100)}%.`);
    if (line.bareCorners.length > 0) {
      const ends = line.bareCorners.length === 2 ? "either end" : `the ${line.bareCorners[0]} of the line`;
      messages.push(`${where} has no solid stretch of ${meters(MIN_BRACE_PANEL_MM * 10)} or more near ${ends}, where the wall must resist being pushed over.`);
    }
    issues.push({
      id: `struct.lateral.bracing.${line.storey}.${line.side}.${line.walls[0]}`,
      systemId: "structure",
      severity: line.tooOpen ? "error" : "warning",
      code: "struct.lateral.bracing",
      message: messages.join(" "),
      suggestion: "Make the openings on that side narrower or fewer, or leave a solid stretch of wall at the corners.",
      elementIds: line.walls,
      levelId: line.storey,
    });
  }
  return issues;
}
