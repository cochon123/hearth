import { formatModelArea, formatModelLength, mm2ToM2 } from "@/core/geometry/units";
import { collectLayoutSummaries, isLayoutInstance } from "@/core/layout/tags";
import { isDoor, isRoom, isWall, isWindow } from "@/core/model/guards";
import { roomAreaMm2, wallLengthOf } from "@/core/model/queries";
import { houseSettingsBrief } from "@/core/model/settings";
import { resolvedEnvelope } from "@/core/envelope";
import { constructionReadiness } from "@/core/readiness";
import { hasLot, lotEdges, siteFoundation, siteNorthDeg, siteSetbacks, siteSoil } from "@/core/site";
import { describeFinishes } from "@/agent/tools/finish-words";
import type { HouseModel } from "@/core/model/types";
import type { Issue } from "@/core/validation/types";
import { groupIssues, issueAgentLine, isIssueBlocking } from "@/core/validation";
import { runAllValidation } from "@/core/registry";
import { ENGINE_SYSTEMS } from "@/systems/analysis-registry";

/** ~6k tokens. 4 characters ≈ 1 token. */
const SUMMARIZE_MAX_TOKENS = 6000;
const CHARS_PER_TOKEN = 4;

interface SummarizeOptions {
  levelId?: string;
  systemId?: string;
  selection?: string[];
  issues?: Issue[];
  /** The editor's plan check for this revision has not finished. */
  issuesChecking?: boolean;
  maxTokens?: number;
}

function bboxOf(points: { x: number; y: number }[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export function summarizeModel(model: HouseModel, options: SummarizeOptions = {}): string {
  const maxTokens = options.maxTokens ?? SUMMARIZE_MAX_TOKENS;
  const maxChars = maxTokens * CHARS_PER_TOKEN;
  const allElements = Object.values(model.elements);
  const filtered = options.levelId
    ? allElements.filter((el) => el.levelId === options.levelId)
    : allElements;
  const scoped = options.systemId
    ? filtered.filter((el) => el.systemId === options.systemId)
    : filtered;

  // Rooms are the map of the house: list every storey's, whatever the focus.
  const rooms = allElements.filter(isRoom).sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id));
  const walls = scoped.filter(isWall);
  const doors = scoped.filter(isDoor);
  const windows = scoped.filter(isWindow);

  const kindCounts: Record<string, number> = {};
  const systemCounts: Record<string, Record<string, number>> = {};
  for (const el of scoped) {
    kindCounts[el.kind] = (kindCounts[el.kind] ?? 0) + 1;
    const sys = (systemCounts[el.systemId] ??= {});
    sys[el.kind] = (sys[el.kind] ?? 0) + 1;
  }

  const compact = scoped.length > 250;
  const roomsForLines = compact ? rooms.slice(0, 12) : rooms;

  const issues =
    options.issues ??
    runAllValidation(model, ENGINE_SYSTEMS.filter((s) => !options.systemId || s.id === options.systemId));

  const roomLines = roomsForLines.map((room) => {
    const area = roomAreaMm2(room);
    const bb = bboxOf(room.polygon);
    return {
      id: room.id,
      name: room.name ?? room.id,
      type: room.roomType,
      levelId: room.levelId,
      areaM2: Math.round(mm2ToM2(area) * 10) / 10,
      areaLabel: formatModelArea(model, area),
      bbox: bb,
    };
  });

  const layouts = collectLayoutSummaries(model);
  const hideClones = !options.levelId && layouts.length > 0;
  const wallSample = compact
    ? []
    : walls
        .filter((w) => !hideClones || !isLayoutInstance(w))
        .slice(0, 24)
        .map((w) => ({
          id: w.id,
          name: w.name ?? w.id,
          levelId: w.levelId,
          role: w.wallRole,
          loadBearing: w.isLoadBearing,
          length: formatModelLength(model, wallLengthOf(w)),
          a: w.a,
          b: w.b,
        }));

  const openingSample = compact
    ? []
    : [...doors, ...windows]
        .filter((el) => !hideClones || !isLayoutInstance(el))
        .slice(0, 24)
        .map((el) => ({
          id: el.id,
          kind: el.kind,
          name: el.name ?? el.id,
          wallId: el.wallId,
          offsetMm: el.offsetMm,
          widthMm: el.widthMm,
        }));

  const selection = (options.selection ?? [])
    .map((id) => model.elements[id])
    .filter(Boolean)
    .map((el) => ({
      id: el.id,
      kind: el.kind,
      name: el.name,
      systemId: el.systemId,
      levelId: el.levelId,
    }));

  // Grouped findings carry the codes, counts and element ids; one line per
  // finding repeated them and was most of the snapshot.
  const issueCap = issues.length <= 8 ? 8 : 0;
  const groups = groupIssues(issues);
  const issueLines = issues.slice(0, issueCap).map(issueAgentLine);

  const payload: Record<string, unknown> = {
    house: {
      id: model.id,
      name: model.name,
      description: model.description,
      settings: houseSettingsBrief(model.settings),
      site: siteBrief(model),
      buildUps: buildUpBrief(model),
      stillUnknown: constructionReadiness(model, issues)
        .reasons.filter((r) => r.kind === "context")
        .map((r) => r.title),
    },
    levels: [...model.levels]
      .sort((a, b) => a.order - b.order)
      .map((l) => ({
        id: l.id,
        name: l.name,
        elevationMm: l.elevationMm,
        heightMm: l.heightMm,
        order: l.order,
      })),
    focus: {
      levelId: options.levelId ?? null,
      systemId: options.systemId ?? null,
    },
    counts: {
      elements: scoped.length,
      walls: walls.length,
      doors: doors.length,
      windows: windows.length,
      rooms: rooms.length,
      byKind: kindCounts,
      bySystem: systemCounts,
    },
    rooms: roomLines,
    roomsOmitted: Math.max(0, rooms.length - roomLines.length),
    walls: wallSample,
    wallsOmitted: Math.max(0, walls.length - wallSample.length),
    openings: openingSample,
    openingsOmitted: Math.max(0, doors.length + windows.length - openingSample.length),
    selection,
    layouts: layouts.map((layout) => ({
      typical: layout.typical,
      copies: layout.copies,
      placedOn: layout.placedOn.map((row) => ({
        levelId: row.levelId,
        name: row.name,
        copies: row.copies,
      })),
    })),
    issueGroups: groups.slice(0, 10).map((group) => ({
      code: group.code,
      severity: group.severity,
      title: group.title,
      count: group.count,
      suggestion: group.suggestion,
      elementIds: group.elementIds.slice(0, 6),
      levelId: group.levelId,
      blocking: group.blocking,
    })),
    ...(issueLines.length ? { issues: issueLines } : {}),
    issuesOmitted: Math.max(0, issues.length - issueLines.length),
    issueCounts: {
      error: issues.filter((i) => i.severity === "error").length,
      warning: issues.filter((i) => i.severity === "warning").length,
      info: issues.filter((i) => i.severity === "info").length,
      blocking: issues.filter(isIssueBlocking).length,
    },
    finishSchedule: describeFinishes(model, { maxLines: options.maxTokens !== undefined && options.maxTokens < 500 ? 4 : 12 }),
  };
  if (options.issuesChecking) {
    payload.issuesChecking =
      "The plan check for this revision is still running; these findings may be incomplete. Call house_validate before relying on them.";
  }

  let text = JSON.stringify(payload);
  if (text.length <= maxChars) return text;

  // Deterministic shrink: drop samples, keep counts and room names.
  delete payload.walls;
  delete payload.openings;
  payload.wallsOmitted = walls.length;
  payload.openingsOmitted = doors.length + windows.length;
  payload.issues = issueLines.slice(0, 4);
  payload.issuesOmitted = Math.max(0, issues.length - 4);
  payload.issueGroups = groups.slice(0, 8).map((group) => ({
    code: group.code,
    severity: group.severity,
    title: group.title,
    count: group.count,
    blocking: group.blocking,
  }));
  payload.rooms = roomLines.map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type,
    levelId: r.levelId,
    areaM2: r.areaM2,
  }));
  text = JSON.stringify(payload);
  if (text.length <= maxChars) return text;

  payload.rooms = roomLines.slice(0, 8).map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type,
    areaM2: r.areaM2,
  }));
  (payload as { roomsOmitted?: number }).roomsOmitted = Math.max(0, roomLines.length - 8);
  payload.issues = [];
  payload.issuesOmitted = issues.length;
  payload.issueGroups = groups.slice(0, 6).map((group) => ({
    code: group.code,
    severity: group.severity,
    title: group.title,
    count: group.count,
    blocking: group.blocking,
  }));
  text = JSON.stringify(payload);
  if (text.length > maxChars) {
    return text.slice(0, maxChars);
  }
  return text;
}

/** The lot and the ground, as the design partner needs them: corners in plan millimetres. */
function siteBrief(model: HouseModel): Record<string, unknown> {
  const site = model.settings?.site;
  const lot = hasLot(site)
    ? {
        corners: site.boundary,
        edges: lotEdges(site).map((e) => ({ index: e.index, side: e.side })),
        setbacksMm: siteSetbacks(site),
      }
    : null;
  return {
    lot,
    northDeg: siteNorthDeg(site),
    soil: siteSoil(site),
    foundation: siteFoundation(site),
    water: site?.water ?? null,
    waste: site?.waste ?? null,
  };
}

/** Heat loss of each part against the climate's limit, W/m²K; "chosen" or sized for the climate. */
function buildUpBrief(model: HouseModel): Record<string, unknown> {
  const env = resolvedEnvelope(model);
  const part = (use: "wall" | "roof" | "floor") => ({
    preset: env[use].preset ?? "custom",
    chosen: env.chosen[use],
    u: Number(env.u[use].toFixed(2)),
    max: env.target[use],
  });
  return {
    wall: part("wall"),
    roof: part("roof"),
    floor: part("floor"),
    windows: { glazing: env.glazing, u: env.u.window, max: env.target.window },
  };
}
