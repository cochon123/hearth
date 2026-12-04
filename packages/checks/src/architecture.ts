import { addToGroup } from '@hearth/engine/src/systems/groups';
import { rangesOverlap } from '@hearth/engine/src/core/geometry/segments';
import { pointInPolygon, distanceToPolygonBoundary, signedDistanceToPolygon } from '@hearth/engine/src/core/geometry/polygons';
import { planStair, STAIR_MAX_RISER_MM, STAIR_MIN_GOING_MM, STAIR_MIN_LANDING_MM, STAIR_MIN_WIDTH_MM, SWITCHBACK_MIN_ROOM_WIDTH_MM } from '@hearth/engine/src/core/geometry/stairs';
import type { Point2 } from '@hearth/engine/src/core/geometry/points';
import type { Issue } from '@hearth/engine/src/core/validation/types';
import { CheckContext, formatModelArea, formatModelLength, formatModelSize, openingCentre, wallLengthOf, roomAreaMm2, roomsOnLevel, stairPlanForRoom, levelHeightMm, finishedCeilingForRoomMm, type RoomFact, type StoreyFact } from './context';
import { validateSpatialCoordination } from './spatial';
import { validateRoomNorms } from './room-norms';
import { validateEnvelope, validateSite } from './envelope-site';
import { openingOnRun, wallRuns } from './runs';
export function validateArchitecture(model: CheckContext): Issue[] {
  const issues: Issue[] = [];
  const size = (mm: number) => formatModelSize(model, mm);

  for (const el of model.walls) {
    const length = wallLengthOf(el);
    if (length < 50) {
      issues.push({
        id: `arch.wall.short.${el.id}`,
        systemId: "architecture",
        severity: "error",
        message: `Wall “${el.name ?? el.id}” is shorter than ${size(50)}.`,
        elementIds: [el.id],
        levelId: el.levelId,
        fix: { type: "element.remove", payload: { id: el.id } },
      });
    }
  }

  for (const el of model.openings) {
    const wall = model.wallById.get(el.wallId);
    if (!wall) {
      issues.push({
        id: `arch.host.missing.${el.id}`,
        systemId: "architecture",
        severity: "error",
        message: `${el.kind === "door" ? "Door" : "Window"} “${el.name ?? el.id}” is hosted on a wall that does not exist.`,
        elementIds: [el.id],
        levelId: el.levelId,
        fix: { type: "element.remove", payload: { id: el.id } },
      });
      continue;
    }
    const length = wallLengthOf(wall);
    if (el.widthMm > length + 0.5) {
      issues.push({
        id: `arch.opening.wider.${el.id}`,
        systemId: "architecture",
        severity: "error",
        message:
          el.kind === "door"
            ? `Door “${el.name ?? el.id}” is wider (${size(el.widthMm)}) than its host wall (${size(length)}).`
            : `Window “${el.name ?? el.id}” is wider (${size(el.widthMm)}) than its host wall (${size(length)}).`,
        elementIds: [el.id, wall.id],
        levelId: el.levelId,
      });
    }
    if (el.offsetMm < -0.5 || el.offsetMm + el.widthMm > length + 0.5) {
      issues.push({
        id: `arch.opening.outside.${el.id}`,
        systemId: "architecture",
        severity: "error",
        message:
          el.kind === "window"
            ? `Window “${el.name ?? el.id}” sits outside its host wall.`
            : `Door “${el.name ?? el.id}” sits outside its host wall.`,
        elementIds: [el.id, wall.id],
        levelId: el.levelId,
      });
    }
  }

  // A wall split at a T is still one wall. Openings are compared along the straight run, not the piece.
  const runs = wallRuns(model.walls);
  const runOf = new Map(runs.flatMap((run) => run.walls.map((w) => [w.id, run] as const)));
  const openingsByWall = new Map<
    string,
    { id: string; kind: "door" | "window"; name?: string; start: number; end: number; widthMm: number; levelId: string; wallId: string }[]
  >();
  for (const el of model.openings) {
    const run = runOf.get(el.wallId);
    const span = run ? openingOnRun(run, el) : null;
    if (!run || !span) continue;
    const list = openingsByWall.get(run.id) ?? [];
    list.push({
      id: el.id,
      kind: el.kind === "door" ? "door" : "window",
      name: el.name,
      start: span.start,
      end: span.end,
      widthMm: el.widthMm,
      levelId: el.levelId,
      wallId: el.wallId,
    });
    openingsByWall.set(run.id, list);
  }
  for (const [wallId, openings] of openingsByWall) {
    for (let i = 0; i < openings.length; i += 1) {
      for (let j = i + 1; j < openings.length; j += 1) {
        const a = openings[i]!;
        const b = openings[j]!;
        if (!rangesOverlap(a.start, a.end, b.start, b.end)) continue;
        // Sorted pair ids stay stable across reloads/re-keys so dedup holds.
        const [first, second] = [a.id, b.id].sort();
        // Keep the historic id for the door-door case; windows get their own codes.
        const code =
          a.kind === "door" && b.kind === "door"
            ? `arch.door.overlap.${first}.${second}`
            : a.kind === "window" && b.kind === "window"
              ? `arch.window.overlap.${first}.${second}`
              : `arch.opening.overlap.${first}.${second}`;
        const label = (o: typeof a) => (o.kind === "door" ? "Doors" : "Windows");
        issues.push({
          id: code,
          systemId: "architecture",
          severity: "error",
          message:
            a.kind === b.kind
              ? `${label(a)} “${a.name ?? a.id}” and “${b.name ?? b.id}” overlap on the same wall.`
              : `Door “${a.kind === "door" ? (a.name ?? a.id) : (b.name ?? b.id)}” and window “${a.kind === "window" ? (a.name ?? a.id) : (b.name ?? b.id)}” overlap on the same wall.`,
          elementIds: [a.id, b.id, wallId],
          levelId: a.levelId,
        });
      }
    }
  }

  /**
   * Corner windows: a window starting or ending within 300 mm of a wall end
   * leaves no jamb to carry load or fix a frame into. Doors hinge at
   * corners legitimately, so only windows flag.
   */
  const MIN_WINDOW_CORNER_MM = 300;
  for (const el of model.windows) {
    const wall = model.wallById.get(el.wallId);
    const run = runOf.get(el.wallId);
    const span = run ? openingOnRun(run, el) : null;
    if (!wall || !run || !span) continue;
    if (span.start < MIN_WINDOW_CORNER_MM - 0.5 || span.end > run.lengthMm - MIN_WINDOW_CORNER_MM + 0.5) {
      issues.push({
        id: `arch.window.corner.${el.id}`,
        systemId: "architecture",
        severity: "warning",
        code: "arch.window.corner",
        title: `Window too close to the corner`,
        message: `Window “${el.name ?? el.id}” starts or ends within ${size(MIN_WINDOW_CORNER_MM)} of the wall end. Corner framing needs a solid jamb.`,
        suggestion: `Move the window at least ${size(MIN_WINDOW_CORNER_MM)} clear of the corner, or add a post at the corner.`,
        elementIds: [el.id, wall.id],
        levelId: el.levelId,
      });
    }
  }

  for (const run of runs) {
    const openings = openingsByWall.get(run.id) ?? [];
    const used = openings.reduce((s, o) => s + o.widthMm, 0);
    if (used > run.lengthMm * 0.75 && openings.length > 0) {
      issues.push({
        id: `arch.wall.openings.${run.id}`,
        systemId: "architecture",
        severity: "error",
        message: `Wall “${run.walls.find((w) => w.id === run.id)?.name ?? run.id}” is more than 75% openings.`,
        elementIds: [run.id, ...openings.map((o) => o.id)],
        levelId: run.levelId,
      });
    }
  }

  issues.push(...validateLifeSafety(model));
  issues.push(...validateSpatialCoordination(model));
  issues.push(...validateRoomOverlap(model));
  issues.push(...validateRoomNorms(model));
  issues.push(...validateEnvelope(model));
  issues.push(...validateSite(model));

  return issues;
}

/**
 * Concept-stage life-safety plan check.
 *
 * Thresholds are deliberately lenient and jurisdiction-agnostic: exact numbers
 * vary by code (IRC R310/R311, local amendments), so these flag "an architect
 * would stop you here" rather than certifying compliance. The design partner
 * (Codex + `house_validate`) is expected to reason about the specific fix —
 * the harness only makes the failure impossible to miss.
 */
export const MIN_ENTRY_DOOR_MM = 800;

/** The storeys, lowest first; floors at one height keep a fixed order, so every check starts from the same list. */
function levelsByElevation(model: CheckContext): StoreyFact[] {
  return [...model.levels].sort((a, b) => a.elevationMm - b.elevationMm || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The floor people step onto from outside. The grade datum is zero, so it is the floor closest to zero (the lower one on a tie); a plan whose floors are all below zero has no floor
 * near it, and its lowest floor is the entry floor. Takes the storeys lowest first.
 */
function entryFloor(sorted: readonly StoreyFact[]): StoreyFact | undefined {
  if (sorted.length > 0 && sorted.every((level) => level.elevationMm < 0)) return sorted[0];
  return sorted.reduce<StoreyFact | undefined>((best, level) =>
    !best || Math.abs(level.elevationMm) < Math.abs(best.elevationMm) ? level : best, undefined);
}

const isHinged = (door: { doorType: string }) => door.doorType === "single" || door.doorType === "double";

/**
 * The doors a person can come in by. The model has no terrain, so a door on a floor below the entry floor may be a walk-out. Only an outside door that hinges and is wide enough counts
 * (a sliding door onto a terrace, a garden gate of 700 mm are not the way into a house). A house with no such door still needs its walk judged from somewhere: it starts from its hinged
 * outside doors, narrow as they are, so one finding (no accessible entry) is said instead of every room being cut off. `accessible` says whether a door of the first kind exists.
 */
function entryDoors(model: CheckContext, sorted = levelsByElevation(model)): { doors: CheckContext["doors"]; accessible: boolean } {
  const floor = entryFloor(sorted);
  const atOrBelowGrade = new Set(sorted.filter((level) => floor && level.elevationMm <= floor.elevationMm).map((level) => level.id));
  const outside = model.doors.filter((door) => door.doorType !== "opening" && atOrBelowGrade.has(door.levelId) && model.wallById.get(door.wallId)?.wallRole === "external");
  const hinged = outside.filter(isHinged);
  const accessible = hinged.filter((door) => door.widthMm >= MIN_ENTRY_DOOR_MM);
  return accessible.length > 0 ? { doors: accessible, accessible: true } : { doors: hinged, accessible: false };
}

const MIN_BEDROOM_DOOR_MM = 760;
const MIN_DOOR_HEIGHT_MM = 1900;
const MIN_EGRESS_DOOR_MM = 760;
/** Lenient egress detection: below IRC R310 so only clear failures flag.
 *  Fix advice always quotes full code numbers (0.53 m² clear, sill ≤1120). */
const EGRESS_MIN_WIDTH_MM = 500;
const EGRESS_MIN_HEIGHT_MM = 600;
const EGRESS_MIN_AREA_MM2 = 350_000;
const EGRESS_MAX_SILL_MM = 1150;
function egressAdvice(model: CheckContext): string {
  const size = (mm: number) => formatModelSize(model, mm);
  return `at least ${size(610)} wide and ${size(920)} tall clear opening (${formatModelArea(model, 530_000, 2)}), sill below ${size(1120)}`;
}
/** Opening counts for a room when its centre is inside or just outside the wall. */
const ROOM_ASSOC_MM = 350;
/** Glass area as a share of the floor. The engine's own target; the Alberta code's dwelling-unit table is an openable area, not this ratio. */
export const DAYLIGHT_MIN_RATIO = 0.08;

/** An opening belongs to a room when its centre is inside the room or within 350 mm of the outline, on the same storey. */
export function roomAssoc(room: RoomFact, p: Point2, levelId: string): boolean {
  if (levelId !== room.levelId) return false;
  if (pointInPolygon(p, room.polygon)) return true;
  return distanceToPolygonBoundary(p, room.polygon) <= ROOM_ASSOC_MM;
}

/**
 * Minimum ceiling heights, after the National Building Code of Canada 2020
 * as adopted in the National Building Code – 2023 Alberta Edition,
 * Division B, Article 9.5.3.1 and its Table 9.5.3.1 (Ceiling Heights of
 * Rooms or Spaces):
 * - living room or space, dining room or space, kitchen or kitchen space:
 *   2.3 m over at least 75% of the required floor area, and 2.1 m at any
 *   point over that area;
 * - bedroom or bedroom space: 2.3 m over at least 50% of the required floor
 *   area, or 2.1 m over all of it;
 * - bathroom, water-closet room or laundry area above grade, passage, hall
 *   or main entrance vestibule, and finished rooms not mentioned above:
 *   2.1 m where a person would normally stand.
 * Garages, closets, pantries, stairs and lift shafts are not rooms the
 * table governs, so they are not checked here.
 *
 * `level.heightMm` is floor to floor: from this storey's finished floor to
 * the next one's (on the top storey, to the top of the walls). The clear
 * height a person stands under is what `finishedCeilingForRoomMm` leaves
 * after the floor build-up of the storey above and the ceiling finish, the
 * same ceiling the walkthrough draws. Hearth's ceilings are flat, so a room
 * under 2.3 m fails the living-space rule everywhere, and a bedroom at
 * 2.1 m or more meets the alternative. A standard 8 ft (2438 mm) modular
 * storey under the roof keeps about 2.43 m and passes.
 */
export const CEILING_LIVING_MM = 2300;
export const CEILING_FINISHED_MM = 2100;
const LIVING_CEILING_ROOMS: ReadonlySet<string> = new Set(["living", "dining", "kitchen"]);
const UNGOVERNED_CEILING_ROOMS: ReadonlySet<string> = new Set(["garage", "closet", "pantry", "stair", "elevator"]);

export function requiredCeilingMm(room: RoomFact | null): number | null {
  if (!room) return CEILING_LIVING_MM;
  if (UNGOVERNED_CEILING_ROOMS.has(room.roomType)) return null;
  return LIVING_CEILING_ROOMS.has(room.roomType) ? CEILING_LIVING_MM : CEILING_FINISHED_MM;
}

function validateCeilingHeights(model: CheckContext): Issue[] {
  const issues: Issue[] = [];
  const length = (mm: number) => formatModelLength(model, mm);
  for (const level of model.levels) {
    const rooms = roomsOnLevel(model, level.id);
    // A storey with no rooms drawn yet is held to the living-space height.
    const subjects: (RoomFact | null)[] = rooms.length ? rooms : [null];
    const short: { room: RoomFact | null; clearMm: number; requiredMm: number }[] = [];
    for (const room of subjects) {
      const requiredMm = requiredCeilingMm(room);
      if (requiredMm === null) continue;
      const clearMm = finishedCeilingForRoomMm(model, level, room) - level.elevationMm;
      if (clearMm < requiredMm - 0.5) short.push({ room, clearMm, requiredMm });
    }
    if (!short.length) continue;
    const lowest = Math.min(...short.map((s) => s.clearMm));
    const severe = lowest < CEILING_FINISHED_MM - 0.5;
    const named = short.flatMap((s) => (s.room ? [`“${s.room.name ?? s.room.id}”`] : []));
    const where = named.length ? `${joinNames(named)} on ${level.name}` : level.name;
    const raiseBy = Math.max(...short.map((s) => s.requiredMm - s.clearMm));
    const roomIds = short.flatMap((s) => (s.room ? [s.room.id] : []));
    issues.push({
      id: `arch.life.ceiling.low.${level.id}`,
      systemId: "architecture",
      severity: severe ? "error" : "warning",
      code: "arch.life.ceiling.low",
      title: severe ? `Very low ceiling on ${level.name}` : `Low ceiling on ${level.name}`,
      message: severe
        ? `${where} ${named.length === 1 || !named.length ? "has" : "have"} about ${length(lowest)} under the ceiling, below the ${length(CEILING_FINISHED_MM)} the building code asks of every finished room (Article 9.5.3.1).`
        : `${where} ${named.length === 1 || !named.length ? "has" : "have"} about ${length(lowest)} under the ceiling. The building code asks for ${length(CEILING_LIVING_MM)} in living rooms, dining areas and kitchens (Article 9.5.3.1).`,
      suggestion: `Raise ${level.name} to about ${length(level.heightMm + raiseBy)} floor to floor.`,
      elementIds: roomIds,
      levelId: level.id,
      ...(roomIds.length === 1 ? { roomId: roomIds[0] } : {}),
    });
  }
  return issues;
}

function joinNames(items: string[]): string {
  if (items.length < 2) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  if (items.length > 3) return `${items.slice(0, 3).join(", ")} and ${items.length - 3} more`;
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function validateLifeSafety(model: CheckContext): Issue[] {
  const issues: Issue[] = [];
  const size = (mm: number) => formatModelSize(model, mm);

  issues.push(...validateCeilingHeights(model));

  const doors = model.doors;
  const windows = model.windows;
  const rooms = model.rooms;
  const { doors: exteriorDoors, accessible: hasEntry } = entryDoors(model);
  if (rooms.length > 0 && !hasEntry) {
    issues.push({
      id: "arch.life.entry.missing",
      systemId: "architecture",
      severity: "error",
      code: "arch.life.entry.missing",
      title: "No accessible entry door",
      message: `The house needs a hinged exterior entry door at least ${size(MIN_ENTRY_DOOR_MM)} wide. Movers, furniture, and accessibility all want one generous entry.`,
      suggestion: `Add or widen a hinged exterior door where you can enter from outside. Aim for ${size(860)}–${size(910)}.`,
      elementIds: exteriorDoors.slice(0, 4).map((d) => d.id),
      levelId: exteriorDoors[0]?.levelId ?? entryFloor(levelsByElevation(model))?.id,
    });
  }

  for (const d of doors) {
    if (d.doorType === "opening") continue;
    if (d.heightMm < MIN_DOOR_HEIGHT_MM) {
      issues.push({
        id: `arch.life.door.height.${d.id}`,
        systemId: "architecture",
        severity: "warning",
        code: "arch.life.door.height",
        title: `Unusually low door “${d.name ?? d.id}”`,
        message: `Door “${d.name ?? d.id}” is ${size(d.heightMm)} tall. Standard passage doors are about ${size(2000)}–${size(2100)}.`,
        suggestion: `Raise the door head to at least ${size(2000)}.`,
        elementIds: [d.id, d.wallId],
        levelId: d.levelId,
      });
    }
  }

  for (const room of rooms) {
    const area = roomAreaMm2(room);
    const nearDoors = doors.filter((d) => {
      if (d.doorType !== "single" && d.doorType !== "double") return false;
      const wall = model.wallById.get(d.wallId);
      if (!wall) return false;
      return roomAssoc(room, openingCentre(wall, d), d.levelId);
    });
    const nearWindows = windows.filter((w) => {
      const wall = model.wallById.get(w.wallId);
      if (!wall || wall.wallRole !== "external") return false;
      return roomAssoc(room, openingCentre(wall, w), w.levelId);
    });

    if (room.roomType === "bedroom") {
      for (const d of nearDoors) {
        if (d.widthMm < MIN_BEDROOM_DOOR_MM) {
          issues.push({
            id: `arch.life.door.narrow.${d.id}.${room.id}`,
            systemId: "architecture",
            severity: "warning",
            code: "arch.life.door.narrow",
            title: `Bedroom door too narrow`,
            message: `Door “${d.name ?? d.id}” into “${room.name ?? room.id}” is ${size(d.widthMm)}. Beds and dressers need about ${size(760)} clear.`,
            suggestion: `Widen this door to at least ${size(760)}–${size(820)}.`,
            elementIds: [d.id, room.id, d.wallId],
            levelId: d.levelId,
            roomId: room.id,
          });
        }
      }

      const egress = nearWindows.filter(
        (w) =>
          w.widthMm >= EGRESS_MIN_WIDTH_MM &&
          w.heightMm >= EGRESS_MIN_HEIGHT_MM &&
          w.widthMm * w.heightMm >= EGRESS_MIN_AREA_MM2 &&
          w.sillHeightMm <= EGRESS_MAX_SILL_MM,
      );
      const egressDoor = nearDoors.some((d) => {
        if (d.widthMm < MIN_EGRESS_DOOR_MM) return false;
        const wall = model.wallById.get(d.wallId);
        return wall !== undefined && wall.wallRole === "external";
      });
      if (egress.length === 0 && !egressDoor) {
        issues.push({
          id: `arch.life.egress.${room.id}`,
          systemId: "architecture",
          severity: "error",
          code: "arch.life.egress",
          title: `Bedroom “${room.name ?? room.id}” has no rescue opening`,
          message: `Bedroom “${room.name ?? room.id}” has no exterior window big and low enough to climb through, and no exterior door. Every sleeping room needs a rescue opening.`,
          suggestion: `Add or enlarge an exterior window: ${egressAdvice(model)}. An exterior door from the bedroom counts too.`,
          elementIds: [room.id, ...nearWindows.map((w) => w.id)],
          levelId: room.levelId,
          roomId: room.id,
        });
      }
    }

    if (room.roomType === "bedroom" || room.roomType === "living" || room.roomType === "dining" || room.roomType === "kitchen") {
      const glass = nearWindows.reduce((s, w) => s + w.widthMm * w.heightMm, 0);
      if (area > 0 && glass < area * DAYLIGHT_MIN_RATIO) {
        issues.push({
          id: `arch.life.daylight.${room.id}`,
          systemId: "architecture",
          severity: "warning",
          code: "arch.life.daylight",
          title: `Dark room “${room.name ?? room.id}”`,
          message: `“${room.name ?? room.id}” has ${formatModelArea(model, glass)} of window glass for ${formatModelArea(model, area)} of floor. Aim for glass worth at least 8% of the floor area.`,
          suggestion: "Add a window or enlarge the existing glass.",
          elementIds: [room.id, ...nearWindows.map((w) => w.id)],
          levelId: room.levelId,
          roomId: room.id,
        });
      }
    }
  }

  const circulation = circulationOf(model);
  issues.push(...validateCirculation(model, circulation));
  issues.push(...stairFitIssues(model));
  issues.push(...validateLiftShaft(model, circulation.entryLevels));

  return issues;
}

/**
 * Room-footprint check: two rooms on the same level must not overlap.
 * Adjacent rooms sharing a wall edge are fine — only a vertex strictly
 * inside the other polygon (100 mm margin) or a proper edge crossing
 * counts, so shared boundaries never flag.
 */
export function roomsOverlap2D(p: readonly Point2[], q: readonly Point2[]): boolean {
  if (p.some((v) => signedDistanceToPolygon(v, q) > 100)) return true;
  if (q.some((v) => signedDistanceToPolygon(v, p) > 100)) return true;
  for (let i = 0; i < p.length; i += 1) {
    for (let j = 0; j < q.length; j += 1) {
      if (segmentsCross(p[i]!, p[(i + 1) % p.length]!, q[j]!, q[(j + 1) % q.length]!)) return true;
    }
  }
  return false;
}

function validateRoomOverlap(model: CheckContext): Issue[] {
  const issues: Issue[] = [];
  const rooms = model.rooms;
  for (let i = 0; i < rooms.length; i += 1) {
    for (let j = i + 1; j < rooms.length; j += 1) {
      const a = rooms[i]!;
      const b = rooms[j]!;
      if (a.levelId !== b.levelId) continue;
      if (a.polygon.length < 3 || b.polygon.length < 3) continue;
      if (!roomsOverlap2D(a.polygon, b.polygon)) continue;
      issues.push({
        id: `arch.room.overlap.${a.id}.${b.id}`,
        systemId: "architecture",
        severity: "error",
        code: "arch.room.overlap",
        title: `Rooms overlap`,
        message: `“${a.name ?? a.id}” and “${b.name ?? b.id}” overlap in plan. Two rooms cannot occupy the same floor area.`,
        suggestion: "Move or resize one room so their footprints no longer overlap.",
        elementIds: [a.id, b.id],
        levelId: a.levelId,
        roomId: a.id,
      });
    }
  }
  return issues;
}

/** Rooms people live in, work in, or move through — all need a way in. */
const OCCUPIED_ROOM_TYPES = new Set([
  "living",
  "dining",
  "kitchen",
  "bedroom",
  "bathroom",
  "powder",
  "laundry",
  "study",
  "office",
  "hall",
  "stair",
  "lobby",
  "garage",
]);

/**
 * Stair fit, judged on the stair the plan actually builds: code-sized steps
 * and floor to step on at the foot and off at the top.
 */
function stairFitIssues(model: CheckContext): Issue[] {
  const issues: Issue[] = [];
  const rooms = model.rooms;
  for (const r of rooms) {
    if (r.roomType !== "stair") continue;
    const plan = stairPlanForRoom(model, r);
    if (plan?.fits) continue;
    const rise = plan ? plan.risers * plan.riserMm : levelHeightMm(model, r.levelId);
    const risers = Math.ceil(rise / STAIR_MAX_RISER_MM);
    // Straight: every going plus a landing at both ends (and the 50 mm
    // clearance the planner keeps at each end wall).
    const straightMm = (risers - 1) * STAIR_MIN_GOING_MM + 2 * STAIR_MIN_LANDING_MM + 100;
    const xs = r.polygon.map((p) => p.x);
    const ys = r.polygon.map((p) => p.y);
    const spanX = Math.max(...xs) - Math.min(...xs);
    const spanY = Math.max(...ys) - Math.min(...ys);
    const metres = (mm: number) => formatModelLength(model, mm, 1);
    const size = `${metres(Math.max(spanX, spanY))} × ${metres(Math.min(spanX, spanY))}`;
    // Without its doors, would the room hold a stair that turns back? Then
    // only the door placement stands in the way.
    const turnsBack = planStair(r.polygon, rise);
    if (turnsBack?.fits && turnsBack.kind === "switchback") {
      issues.push({
        id: `arch.stair.fit.${r.id}`,
        systemId: "architecture",
        severity: "warning",
        code: "arch.stair.fit",
        title: `Stair “${r.name ?? r.id}” cannot fit its climb`,
        message: `This ${size} stair room is too short for a straight ${formatModelSize(model, rise)} climb with landings (about ${metres(straightMm)}), and wide enough for a stair that turns back on itself — but that stair starts and arrives at the same end of the room, and the doors on the two floors do not both open there.`,
        suggestion: `Put the stair door on each floor at the same end of the room, its middle within about ${metres(Math.min(turnsBack.footMm, turnsBack.arrivalMm) + 50)} of the end wall, or lengthen the room to about ${metres(straightMm)}.`,
        elementIds: [r.id],
        levelId: r.levelId,
        roomId: r.id,
      });
      continue;
    }
    issues.push({
      id: `arch.stair.fit.${r.id}`,
      systemId: "architecture",
      severity: "warning",
      code: "arch.stair.fit",
      title: `Stair “${r.name ?? r.id}” cannot fit its climb`,
      message: `A ${formatModelSize(model, rise)} climb needs about ${metres(straightMm)} of length for a straight stair with a ${metres(STAIR_MIN_LANDING_MM)} landing at the bottom and the top, or a room at least ${metres(SWITCHBACK_MIN_ROOM_WIDTH_MM)} wide for a stair that turns back on itself (two flights of at least ${formatModelLength(model, STAIR_MIN_WIDTH_MM)}, a gap and the wall clearances). This stair room is ${size}, so the steps run into the walls with little floor to step on or off.`,
      suggestion: "Lengthen the stair room, widen it so the stair can turn back with a landing, or lower the storey height.",
      elementIds: [r.id],
      levelId: r.levelId,
      roomId: r.id,
    });
  }
  return issues;
}

/**
 * Lift-shaft check: the companion to the stacked-stair rule. Lenient on
 * purpose — a warning at 3 storeys, blocking at 4+ (IBC 1009.2.1 treats a
 * lift as the accessible way out at 4+ storeys above/below discharge),
 * and a second-stair nudge for tall floors. Two-storey houses stay quiet.
 */
function validateLiftShaft(model: CheckContext, entryLevels: ReadonlySet<string>): Issue[] {
  const issues: Issue[] = [];
  const sorted = [...model.levels].sort((a, b) => a.elevationMm - b.elevationMm);
  if (sorted.length < 3) return issues;
  const rooms = model.rooms;
  const liftsHere = (levelId: string) => rooms.filter((r) => r.levelId === levelId && r.roomType === "elevator");
  const stairsHere = (levelId: string) => rooms.filter((r) => r.levelId === levelId && r.roomType === "stair");

  const hasAnyLift = sorted.some((l) => liftsHere(l.id).length > 0);
  if (!hasAnyLift) {
    issues.push({
      id: "arch.lift.missing",
      systemId: "architecture",
      severity: sorted.length >= 4 ? "error" : "warning",
      code: "arch.lift.missing",
      title:
        sorted.length >= 4
          ? `${sorted.length}-storey house has no lift`
          : `${sorted.length}-storey house has no lift yet`,
      message:
        sorted.length >= 4
          ? `A ${sorted.length}-storey house needs a lift shaft stacked on every floor — at 4+ storeys the lift is part of the accessible way out.`
          : `A ${sorted.length}-storey house should have a lift shaft stacked on every floor for step-free access and resale.`,
      suggestion: `Draw a lift shaft (elevator room, about ${formatModelLength(model, 1600, 1)} × ${formatModelLength(model, 1800, 1)}) on every level, same footprint, with a lobby door onto each floor.`,
      elementIds: [],
      blocking: sorted.length >= 4,
    });
    return issues;
  }

  for (let i = 1; i < sorted.length; i += 1) {
    const level = sorted[i]!;
    const below = sorted[i - 1]!;
    const liftsBelow = liftsHere(below.id);
    const stacked =
      liftsBelow.length > 0 &&
      liftsHere(level.id).some((s) => liftsBelow.some((o) => polygonsOverlap(s.polygon, o.polygon)));
    if (!stacked && liftsHere(level.id).length > 0) {
      issues.push({
        id: `arch.lift.unstacked.${level.id}`,
        systemId: "architecture",
        severity: "warning",
        code: "arch.lift.unstacked",
        title: `Lift on ${level.name} is not stacked`,
        message: `The lift on ${level.name} does not sit over the lift or stair below — shafts must stack so one car can serve every floor.`,
        suggestion: "Move the lift onto the same footprint as the shaft below.",
        elementIds: liftsHere(level.id).map((s) => s.id),
        levelId: level.id,
      });
    }
  }

  if (sorted.length >= 7) {
    for (const level of sorted) {
      if (entryLevels.has(level.id)) continue;
      if (stairsHere(level.id).length < 2) {
        issues.push({
          id: `arch.circulation.second.stair.${level.id}`,
          systemId: "architecture",
          severity: "warning",
          code: "arch.circulation.second.stair",
          title: `${level.name} has only one stair`,
          message: `Tall floors need two stairs at opposite ends so no home is far from an exit.`,
          suggestion: "Add a second stair room at the far end of the plan, lined up with a stair room on the next floor toward an entrance.",
          elementIds: stairsHere(level.id).map((s) => s.id),
          levelId: level.id,
        });
        break;
      }
    }
  }

  return issues;
}

function orientation(a: Point2, b: Point2, c: Point2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}
function segmentsCross(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/** Lenient 2D footprint overlap: shared vertex area or crossing edges. */
export function polygonsOverlap(p: readonly Point2[], q: readonly Point2[]): boolean {
  if (p.some((v) => pointInPolygon(v, q))) return true;
  if (q.some((v) => pointInPolygon(v, p))) return true;
  for (let i = 0; i < p.length; i += 1) {
    for (let j = 0; j < q.length; j += 1) {
      if (segmentsCross(p[i]!, p[(i + 1) % p.length]!, q[j]!, q[(j + 1) % q.length]!)) return true;
    }
  }
  return false;
}

/** The rooms each door opens between, as the circulation check walks them. */
export function doorRoomLinks(model: CheckContext): Map<string, RoomFact[]> {
  const rooms = model.rooms;
  const links = new Map<string, RoomFact[]>();
  for (const d of model.doors) {
    const wall = model.wallById.get(d.wallId);
    if (!wall) continue;
    const c = openingCentre(wall, d);
    links.set(d.id, rooms.filter((r) => roomAssoc(r, c, d.levelId)));
  }
  return links;
}

type StairDirection = "up" | "down";

/** The check and the ledger read the same walk. */
export interface Circulation {
  doorRooms: Map<string, RoomFact[]>;
  /** Rooms joined to another by a boundary with no wall, where both are rooms meant to be open to each other. */
  roomsWithOpenPassage: Set<string>;
  /** A bedroom, bathroom or powder room that has a boundary with no wall onto another room; it is not reached through it. */
  shutRoomsOpen: Set<string>;
  entryLevels: Set<string>;
  levelsWithoutStair: Map<string, StairDirection>;
  /** Occupied rooms that can be judged individually, once any missing stair is reported. */
  judged: Set<string>;
  reached: Set<string>;
}

/** Rooms that are shut off from the rest of the house by a wall and a door of their own. */
const SHUT_ROOM_TYPES: ReadonlySet<string> = new Set(["bedroom", "bathroom", "powder"]);

function walkFrom(entries: ReadonlySet<string>, neighbours: ReadonlyMap<string, string[]>): Set<string> {
  const reached = new Set(entries);
  const queue = [...entries];
  while (queue.length > 0) {
    for (const next of neighbours.get(queue.pop()!) ?? []) {
      if (reached.has(next)) continue;
      reached.add(next);
      queue.push(next);
    }
  }
  return reached;
}

/** Walk the whole house through doors, open-plan spaces, and stairs between adjacent floors. */
export function circulationOf(model: CheckContext): Circulation {
  const doorRooms = doorRoomLinks(model);
  const openBoundaries = new Map<string, RoomFact[]>();
  const stairsByLevel = new Map<string, RoomFact[]>();
  for (const room of model.rooms) {
    for (const edge of room.product.openBoundaries ?? []) addToGroup(openBoundaries, edge, room);
    if (room.roomType === "stair") addToGroup(stairsByLevel, room.levelId, room);
  }
  // Rooms that share a boundary with no wall are one open space only where each is a room made to be open to the next. A bedroom, bathroom or powder room is walled and shut with a door:
  // open to a neighbour it is not reached through that opening, and it is said so.
  const sharedBoundaries = [...openBoundaries.values()].filter((rooms) => rooms.length > 1);
  const sharedPassages = sharedBoundaries.map((rooms) => rooms.filter((room) => !SHUT_ROOM_TYPES.has(room.roomType))).filter((rooms) => rooms.length > 1);
  const roomsWithOpenPassage = new Set(sharedPassages.flatMap((rooms) => rooms.map((room) => room.id)));
  const shutRoomsOpen = new Set(sharedBoundaries.flatMap((rooms) => rooms.filter((room) => SHUT_ROOM_TYPES.has(room.roomType)).map((room) => room.id)));

  const neighbours = new Map<string, string[]>();
  for (const near of [...doorRooms.values(), ...sharedPassages]) {
    for (let i = 0; i < near.length; i += 1) {
      for (let j = i + 1; j < near.length; j += 1) {
        addToGroup(neighbours, near[i]!.id, near[j]!.id);
        addToGroup(neighbours, near[j]!.id, near[i]!.id);
      }
    }
  }

  const levels = levelsByElevation(model);
  const storeyLinks = new Map<string, string[]>();
  for (let i = 1; i < levels.length; i += 1) {
    const above = levels[i]!;
    const below = levels[i - 1]!;
    let stacked = false;
    for (const upper of stairsByLevel.get(above.id) ?? []) {
      for (const lower of stairsByLevel.get(below.id) ?? []) {
        if (!polygonsOverlap(upper.polygon, lower.polygon)) continue;
        addToGroup(neighbours, upper.id, lower.id);
        addToGroup(neighbours, lower.id, upper.id);
        stacked = true;
      }
    }
    if (stacked) {
      addToGroup(storeyLinks, above.id, below.id);
      addToGroup(storeyLinks, below.id, above.id);
    }
  }

  const entryLevels = new Set<string>();
  const entryRooms = new Set<string>();
  for (const door of entryDoors(model, levels).doors) {
    const near = doorRooms.get(door.id) ?? [];
    if (near.length === 0) continue;
    entryLevels.add(door.levelId);
    for (const room of near) entryRooms.add(room.id);
  }
  const floor = entryFloor(levels);
  // Without any usable entry, still check the stairs against the grade floor.
  if (entryLevels.size === 0 && floor) entryLevels.add(floor.id);

  // A storey can have all the necessary stair rooms even when their doors are cut off.
  // Report a missing stack at the break itself, then use the room walk for the door paths.
  const linkedLevels = walkFrom(entryLevels, storeyLinks);
  const entryIndexes = levels.flatMap((level, i) => entryLevels.has(level.id) ? [i] : []);
  const levelsWithoutStair = new Map<string, StairDirection>();
  for (const [i, level] of levels.entries()) {
    if (linkedLevels.has(level.id)) continue;
    const nearest = entryIndexes.reduce((best, index) => Math.abs(i - index) < Math.abs(i - best) ? index : best, Infinity);
    const aboveEntry = i > nearest;
    const next = levels[i + (aboveEntry ? -1 : 1)];
    if (next && !storeyLinks.get(level.id)?.includes(next.id)) levelsWithoutStair.set(level.id, aboveEntry ? "down" : "up");
  }

  const judged = new Set(model.rooms.filter((room) => OCCUPIED_ROOM_TYPES.has(room.roomType) && !levelsWithoutStair.has(room.levelId)).map((room) => room.id));
  return { doorRooms, roomsWithOpenPassage, shutRoomsOpen, entryLevels, levelsWithoutStair, judged, reached: walkFrom(entryRooms, neighbours) };
}

export function validateCirculation(model: CheckContext, circulation = circulationOf(model)): Issue[] {
  const issues: Issue[] = [];
  const doors = model.doors;
  const rooms = model.rooms;
  const byLevel = new Map<string, RoomFact[]>();
  for (const r of rooms) {
    addToGroup(byLevel, r.levelId, r);
  }
  const { doorRooms, roomsWithOpenPassage, shutRoomsOpen, levelsWithoutStair, judged, reached } = circulation;
  const roomsWithDoors = new Set([...doorRooms.values()].flatMap((near) => near.map((room) => room.id)));
  const sortedLevels = levelsByElevation(model);

  for (const level of sortedLevels) {
    const direction = levelsWithoutStair.get(level.id);
    if (!direction) continue;
    const up = direction === "up";
    const stairsHere = (byLevel.get(level.id) ?? []).filter((r) => r.roomType === "stair");
    issues.push({
      id: `arch.circulation.level.stair.${level.id}`,
      systemId: "architecture",
      severity: "error",
      code: "arch.circulation.level.stair",
      title: `${level.name} has no stair ${direction}`,
      message: up
        ? `${level.name} has no stair room that lines up with a stair room above. Nobody can get down there.`
        : `${level.name} has no stair room stacked over a room below. Nobody can get up there.`,
      suggestion: up
        ? "Line up a stair room with one on the level above, with a passage onto each floor."
        : "Stack a stair room over a room on the level below, with a door onto each floor.",
      elementIds: stairsHere.map((s) => s.id),
      levelId: level.id,
    });
  }

  for (const level of sortedLevels) {
    if (levelsWithoutStair.has(level.id)) continue;
    const levelRooms = (byLevel.get(level.id) ?? []).filter((r) => judged.has(r.id));
    if (levelRooms.length === 0) continue;
    const levelDoorIds = doors.filter((d) => d.levelId === level.id).map((d) => d.id);
    for (const r of levelRooms) {
      if (reached.has(r.id)) continue;
      const hasPassage = roomsWithOpenPassage.has(r.id) || roomsWithDoors.has(r.id);
      issues.push({
        id: `arch.circulation.unreachable.${r.id}`,
        systemId: "architecture",
        severity: "error",
        code: "arch.circulation.unreachable",
        title: `No way into “${r.name ?? r.id}”`,
        message: `“${r.name ?? r.id}” has no door path from the entry. A room nobody can walk into cannot be built as drawn.`,
        suggestion: shutRoomsOpen.has(r.id)
          ? `“${r.name ?? r.id}” is open to the room beside it, with no wall between them. Draw that wall and give the room a door of its own.`
          : hasPassage
            ? "Check that the doors and stairs along the route connect this room to an entrance."
            : "Add a door connecting this room to a neighbouring room or hall.",
        elementIds: [r.id, ...levelDoorIds.slice(0, 6)],
        levelId: level.id,
        roomId: r.id,
      });
    }

    // A bedroom, bathroom or powder room is walled in and has a door of its own. One with a side that has no wall is open onto the room beside it, and the walk never passes through that side.
    // (One no door reaches is said already above.)
    for (const r of levelRooms) {
      if (!shutRoomsOpen.has(r.id) || !reached.has(r.id)) continue;
      issues.push({
        id: `arch.circulation.shut.open.${r.id}`,
        systemId: "architecture",
        severity: "error",
        code: "arch.circulation.shut.open",
        title: `“${r.name ?? r.id}” is open to the room beside it`,
        message: `“${r.name ?? r.id}” has a side with no wall, open onto another room. A bedroom, bathroom or powder room needs walls all round it and a door of its own.`,
        suggestion: "Draw the missing wall and keep the door of its own.",
        elementIds: [r.id],
        levelId: level.id,
        roomId: r.id,
      });
    }

    for (const r of levelRooms) {
      if (r.roomType !== "bedroom") continue;
      if (!roomsWithDoors.has(r.id)) {
        issues.push({
          id: `arch.circulation.bedroom.door.${r.id}`,
          systemId: "architecture",
          severity: "error",
          code: "arch.circulation.bedroom.door",
          title: `Bedroom “${r.name ?? r.id}” has no door`,
          message: `Bedroom “${r.name ?? r.id}” has no door opening into it. Walk-through bedrooms are not bedrooms.`,
          suggestion: "Give this bedroom its own door from a hall or landing.",
          elementIds: [r.id],
          levelId: level.id,
          roomId: r.id,
        });
      }
    }
  }

  for (const r of rooms) {
    if (r.roomType !== "stair" || roomsWithOpenPassage.has(r.id)) continue;
    if (!roomsWithDoors.has(r.id)) {
      issues.push({
        id: `arch.circulation.stair.door.${r.id}`,
        systemId: "architecture",
        severity: "warning",
        code: "arch.circulation.stair.door",
        title: `Stair “${r.name ?? r.id}” is walled off`,
        message: `The stair “${r.name ?? r.id}” has no door onto its own floor. Stairs need a way in on every level they serve.`,
        suggestion: "Add a door from this floor into the stair.",
        elementIds: [r.id],
        levelId: r.levelId,
        roomId: r.id,
      });
    }
  }

  return issues;
}
