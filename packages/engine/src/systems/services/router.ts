import { distance, type Point2 } from "@/core/geometry/points";
import { houseClimate, type ClimatePreset } from "@/core/model/settings";
import type { HouseModel } from "@/core/model/types";
import {
  EXIT_STUB_MM,
  TERMINAL_STUB_MM,
  TRADE_PLANE,
  zoneRule,
  type ServiceTrade,
  type TradeContext,
} from "./rules";
import { distanceToSegment } from "@/core/geometry/segments";
import { cavityNeighbours, type CavityRun } from "./cavity";
import { serviceSpace, type ServicePlane, type ServiceSpace, type ServiceZone } from "./space";

/** Lattice spacing. Fine enough for a 90 mm partition, coarse enough to stay quick. */
const CELL_MM = 100;
/** An elbow costs about as much as this much straight pipe. */
const BEND_MM = 400;
/** Crossing a forbidden zone right at a terminal is allowed but expensive. */
const STUB_COST = 25;
const MARGIN_MM = 2000;
/** How far past its two ends a run first looks for a path. */
const SEARCH_MARGIN_MM = 3000;
/** Air between a run's edge and a beam or post. */
const STRUCTURE_CLEAR_MM = 25;

/** Air between a duct and a pipe that share framing. */
const RUN_CLEAR_MM = 25;
/**
 * Running alongside or across another family's run costs this much extra per
 * millimetre: a duct and a drain can't both fill the same joist bay, so a
 * duct goes round a pipe when it reasonably can and crosses it only when it
 * must.
 */
const CROWD_COST = 30;

export interface RouteOptions {
  /** Pipe diameter or duct depth, millimetres. */
  depthMm?: number;
  /** Plan width when it differs from the depth (flat rectangular ducts). */
  widthMm?: number;
  /** Leave these runs' own paths out of the way-finding (the run being rerouted). */
  ignoreIds?: readonly string[];
  /** Runs planned in the same pass that are not in the model yet. */
  alsoAvoid?: readonly CavityRun[];
}

export function tradeContext(
  model: HouseModel,
  levelId: string,
  trade: ServiceTrade,
  depthMm = 0,
): TradeContext {
  return tradeContextIn(houseClimate(model.settings), serviceSpace(model, levelId), trade, depthMm);
}

/** What a trade's rules need to know of a storey: the climate, how deep the run is, and whether a storey above frames the ceiling it hangs in. */
export function tradeContextIn(climate: ClimatePreset, space: ServiceSpace, trade: ServiceTrade, depthMm = 0): TradeContext {
  return {
    climate,
    depthMm,
    framedCeiling: TRADE_PLANE[trade] === "ceiling" ? space.hasLevelAbove : space.hasLevelBelow,
  };
}

interface ZoneGrid {
  x0: number;
  y0: number;
  cols: number;
  rows: number;
  zones: ServiceZone[];
}

const zoneGrids = new WeakMap<ServiceSpace, Map<ServicePlane, ZoneGrid>>();

function zoneGrid(space: ServiceSpace, plane: ServicePlane): ZoneGrid | null {
  const bounds = space.bounds;
  if (!bounds) return null;
  let byPlane = zoneGrids.get(space);
  if (!byPlane) {
    byPlane = new Map();
    zoneGrids.set(space, byPlane);
  }
  const cached = byPlane.get(plane);
  if (cached) return cached;
  const x0 = Math.floor((bounds.minX - MARGIN_MM) / CELL_MM) * CELL_MM;
  const y0 = Math.floor((bounds.minY - MARGIN_MM) / CELL_MM) * CELL_MM;
  const cols = Math.ceil((bounds.maxX + MARGIN_MM - x0) / CELL_MM) + 1;
  const rows = Math.ceil((bounds.maxY + MARGIN_MM - y0) / CELL_MM) + 1;
  const zones: ServiceZone[] = new Array(cols * rows);
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      zones[j * cols + i] = space.classifyShell({ x: x0 + i * CELL_MM, y: y0 + j * CELL_MM }, plane);
    }
  }
  const grid = { x0, y0, cols, rows, zones };
  byPlane.set(plane, grid);
  return grid;
}

/**
 * Distance from every lattice point to the nearest point a run may not
 * enter, by a two-pass chamfer sweep. Lets a wide duct keep its edges clear.
 */
function clearanceField(grid: ZoneGrid, blocked: (zone: ServiceZone) => boolean): Float32Array {
  const { cols, rows } = grid;
  const field = new Float32Array(cols * rows);
  for (let k = 0; k < field.length; k += 1) field[k] = blocked(grid.zones[k]!) ? 0 : Infinity;
  const straight = CELL_MM;
  const diagonal = CELL_MM * Math.SQRT2;
  const relax = (k: number, other: number, step: number) => {
    const via = field[other]! + step;
    if (via < field[k]!) field[k] = via;
  };
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      const k = j * cols + i;
      if (i > 0) relax(k, k - 1, straight);
      if (j > 0) {
        relax(k, k - cols, straight);
        if (i > 0) relax(k, k - cols - 1, diagonal);
        if (i + 1 < cols) relax(k, k - cols + 1, diagonal);
      }
    }
  }
  for (let j = rows - 1; j >= 0; j -= 1) {
    for (let i = cols - 1; i >= 0; i -= 1) {
      const k = j * cols + i;
      if (i + 1 < cols) relax(k, k + 1, straight);
      if (j + 1 < rows) {
        relax(k, k + cols, straight);
        if (i + 1 < cols) relax(k, k + cols + 1, diagonal);
        if (i > 0) relax(k, k + cols - 1, diagonal);
      }
    }
  }
  return field;
}

/** Length of forbidden run a terminal may spend reaching its element. */
function stubAllowance(space: ServiceSpace, trade: ServiceTrade, ctx: TradeContext, p: Point2): number {
  const rule = zoneRule(trade, space.classify(p, TRADE_PLANE[trade]), ctx);
  return rule.cost === null ? EXIT_STUB_MM : TERMINAL_STUB_MM;
}

class MinHeap {
  private keys: number[] = [];
  private values: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(key: number, value: number): void {
    const keys = this.keys;
    const values = this.values;
    let i = keys.length;
    keys.push(key);
    values.push(value);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent]! <= key) break;
      keys[i] = keys[parent]!;
      values[i] = values[parent]!;
      i = parent;
    }
    keys[i] = key;
    values[i] = value;
  }

  pop(): number {
    const keys = this.keys;
    const values = this.values;
    const top = values[0]!;
    const lastKey = keys.pop()!;
    const lastValue = values.pop()!;
    if (keys.length > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        if (l >= keys.length) break;
        const c = r < keys.length && keys[r]! < keys[l]! ? r : l;
        if (keys[c]! >= lastKey) break;
        keys[i] = keys[c]!;
        values[i] = values[c]!;
        i = c;
      }
      keys[i] = lastKey;
      values[i] = lastValue;
    }
    return top;
  }
}

function sortedUnique(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}

function simplify(points: Point2[]): Point2[] {
  const out: Point2[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && distance(last, p) < 0.5) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2]!;
      const b = out[out.length - 1]!;
      const cross = (b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x);
      if (Math.abs(cross) < 1e-6) {
        out[out.length - 1] = p;
        continue;
      }
    }
    out.push(p);
  }
  return out;
}

/**
 * Orthogonal path for one trade between two points on a storey: fewest
 * elbows through the spaces that trade may use, reaching terminals that sit
 * in a wall or just outside with a short stub. Null when the storey has no
 * rooms yet or no lawful path exists.
 */
export function routeService(
  model: HouseModel,
  levelId: string,
  trade: ServiceTrade,
  from: Point2,
  to: Point2,
  opts: RouteOptions = {},
): Point2[] | null {
  if (distance(from, to) < 1) return [from, to];
  return routeServiceIn(sceneOf(model, levelId, trade), trade, from, to, opts);
}

/** What a run is laid against, as plain facts: its storey's space, the climate, and the runs already in the framing it has to keep clear of. */
export interface RouteScene {
  space: ServiceSpace;
  climate: ClimatePreset;
  neighbours: readonly CavityRun[];
}

/** The scene of a storey of the old house. */
export function sceneOf(model: HouseModel, levelId: string, trade: ServiceTrade): RouteScene {
  return { space: serviceSpace(model, levelId), climate: houseClimate(model.settings), neighbours: cavityNeighbours(model, levelId, trade) };
}

/** `routeService` on a scene of plain facts: the old house and the compiled building both make one. */
export function routeServiceIn(
  scene: RouteScene,
  trade: ServiceTrade,
  from: Point2,
  to: Point2,
  opts: RouteOptions = {},
): Point2[] | null {
  if (distance(from, to) < 1) return [from, to];
  const space = scene.space;
  if (!space.modelled) return null;
  const grid = zoneGrid(space, TRADE_PLANE[trade]);
  if (!grid) return null;
  // Most runs are short: look near the two ends first, the whole storey only if that fails.
  const reach = Math.max(SEARCH_MARGIN_MM, distance(from, to) / 2);
  const cell = (v: number, origin: number, count: number) =>
    Math.min(count - 1, Math.max(0, Math.round((v - origin) / CELL_MM)));
  const near = {
    i0: cell(Math.min(from.x, to.x) - reach, grid.x0, grid.cols),
    i1: cell(Math.max(from.x, to.x) + reach, grid.x0, grid.cols),
    j0: cell(Math.min(from.y, to.y) - reach, grid.y0, grid.rows),
    j1: cell(Math.max(from.y, to.y) + reach, grid.y0, grid.rows),
  };
  const whole = { i0: 0, i1: grid.cols - 1, j0: 0, j1: grid.rows - 1 };
  const covers = near.i0 === 0 && near.j0 === 0 && near.i1 === whole.i1 && near.j1 === whole.j1;
  return (
    searchRoute(scene, trade, from, to, opts, space, grid, near) ??
    (covers ? null : searchRoute(scene, trade, from, to, opts, space, grid, whole))
  );
}

interface Window {
  i0: number;
  i1: number;
  j0: number;
  j1: number;
}

function searchRoute(
  scene: RouteScene,
  trade: ServiceTrade,
  from: Point2,
  to: Point2,
  opts: RouteOptions,
  space: ServiceSpace,
  grid: ZoneGrid,
  win: Window,
): Point2[] | null {
  const plane = TRADE_PLANE[trade];
  const ctx = tradeContextIn(scene.climate, scene.space, trade, opts.depthMm);

  const uniformX = Array.from({ length: win.i1 - win.i0 + 1 }, (_, k) => grid.x0 + (win.i0 + k) * CELL_MM);
  const uniformY = Array.from({ length: win.j1 - win.j0 + 1 }, (_, k) => grid.y0 + (win.j0 + k) * CELL_MM);
  const xs = sortedUnique([...uniformX, from.x, to.x]);
  const ys = sortedUnique([...uniformY, from.y, to.y]);
  const nx = xs.length;
  const ny = ys.length;
  const node = (i: number, j: number) => j * nx + i;
  const start = node(xs.indexOf(from.x), ys.indexOf(from.y));
  const goal = node(xs.indexOf(to.x), ys.indexOf(to.y));

  const halfWidth = (opts.widthMm ?? opts.depthMm ?? 0) / 2;
  const pad = halfWidth + STRUCTURE_CLEAR_MM;
  const ignore = new Set(opts.ignoreIds ?? []);
  const crowd = [...scene.neighbours, ...(opts.alsoAvoid ?? [])]
    .filter((run) => !ignore.has(run.id))
    .flatMap((run) => {
      const reach = run.halfWidthMm + halfWidth + RUN_CLEAR_MM;
      return run.points.slice(1).map((b, k) => {
        const a = run.points[k]!;
        return {
          a,
          b,
          reach,
          minX: Math.min(a.x, b.x) - reach,
          maxX: Math.max(a.x, b.x) + reach,
          minY: Math.min(a.y, b.y) - reach,
          maxY: Math.max(a.y, b.y) + reach,
        };
      });
    });
  const crowded = (p: Point2) =>
    crowd.some(
      (seg) =>
        p.x >= seg.minX && p.x <= seg.maxX && p.y >= seg.minY && p.y <= seg.maxY &&
        distanceToSegment(p, seg.a, seg.b) < seg.reach,
    );
  const fromStub = stubAllowance(space, trade, ctx, from);
  const toStub = stubAllowance(space, trade, ctx, to);
  const clearance = halfWidth > CELL_MM / 2 ? clearanceField(grid, (zone) => zoneRule(trade, zone, ctx).cost === null) : null;
  const costs = new Float64Array(nx * ny).fill(-1);
  const costAt = (id: number): number => {
    const memo = costs[id]!;
    if (memo >= 0) return memo;
    const x = xs[id % nx]!;
    const y = ys[Math.floor(id / nx)]!;
    const gi = (x - grid.x0) / CELL_MM;
    const gj = (y - grid.y0) / CELL_MM;
    const onGrid = Number.isInteger(gi) && Number.isInteger(gj) && gi >= 0 && gj >= 0 && gi < grid.cols && gj < grid.rows;
    const member = space.memberAt({ x, y }, plane, pad);
    const zone: ServiceZone = member
      ? { kind: "structure", element: member.element, post: member.post }
      : onGrid
        ? grid.zones[gj * grid.cols + gi]!
        : space.classifyShell({ x, y }, plane);
    const rule = zoneRule(trade, zone, ctx);
    let cost = rule.cost ?? Infinity;
    if (cost !== Infinity && clearance) {
      // A wide duct's edge may not hang over an opening, open air or an outside wall.
      const ci = Math.min(grid.cols - 1, Math.max(0, Math.round(gi)));
      const cj = Math.min(grid.rows - 1, Math.max(0, Math.round(gj)));
      if (clearance[cj * grid.cols + ci]! - CELL_MM / 2 < halfWidth) cost = Infinity;
    }
    const p = { x, y };
    if (cost === Infinity) {
      if (distance(p, from) <= fromStub || distance(p, to) <= toStub) cost = STUB_COST;
    } else if (crowd.length && crowded(p)) {
      cost += CROWD_COST;
    }
    costs[id] = cost;
    return cost;
  };

  // State = node * 4 + heading (0 +x, 1 -x, 2 +y, 3 -y); heading 4 marks the start.
  const states = nx * ny * 5;
  const best = new Float64Array(states).fill(Infinity);
  const parent = new Int32Array(states).fill(-1);
  const heap = new MinHeap();
  const gx = xs[goal % nx]!;
  const gy = ys[Math.floor(goal / nx)]!;
  const h = (id: number) => Math.abs(xs[id % nx]! - gx) + Math.abs(ys[Math.floor(id / nx)]! - gy);
  const startState = start * 5 + 4;
  best[startState] = 0;
  heap.push(h(start), startState);
  let found = -1;
  while (heap.size) {
    const state = heap.pop();
    const id = Math.floor(state / 5);
    const heading = state % 5;
    const g = best[state]!;
    if (id === goal) {
      found = state;
      break;
    }
    const i = id % nx;
    const j = Math.floor(id / nx);
    const moves: [number, number][] = [
      [i + 1 < nx ? node(i + 1, j) : -1, 0],
      [i > 0 ? node(i - 1, j) : -1, 1],
      [j + 1 < ny ? node(i, j + 1) : -1, 2],
      [j > 0 ? node(i, j - 1) : -1, 3],
    ];
    for (const [next, dir] of moves) {
      if (next < 0) continue;
      if (heading < 4 && (heading ^ dir) === 1) continue;
      const cost = costAt(next);
      if (cost === Infinity) continue;
      const len = Math.abs(xs[next % nx]! - xs[i]!) + Math.abs(ys[Math.floor(next / nx)]! - ys[j]!);
      const turn = heading !== 4 && heading !== dir ? BEND_MM : 0;
      const ng = g + len * cost + turn;
      const nextState = next * 5 + dir;
      if (ng >= best[nextState]!) continue;
      best[nextState] = ng;
      parent[nextState] = state;
      heap.push(ng + h(next), nextState);
    }
  }
  if (found < 0) return null;
  const path: Point2[] = [];
  for (let s = found; s >= 0; s = parent[s]!) {
    const id = Math.floor(s / 5);
    path.push({ x: xs[id % nx]!, y: ys[Math.floor(id / nx)]! });
  }
  path.reverse();
  path[0] = { x: from.x, y: from.y };
  path[path.length - 1] = { x: to.x, y: to.y };
  return simplify(path);
}

/** Route leg by leg through fixed waypoints (devices on a daisy chain). */
export function routeServiceThrough(
  model: HouseModel,
  levelId: string,
  trade: ServiceTrade,
  waypoints: readonly Point2[],
  opts: RouteOptions = {},
): Point2[] | null {
  if (waypoints.length < 2) return null;
  return routeServiceThroughIn(sceneOf(model, levelId, trade), trade, waypoints, opts);
}

/** `routeServiceThrough` on a scene of plain facts. */
export function routeServiceThroughIn(
  scene: RouteScene,
  trade: ServiceTrade,
  waypoints: readonly Point2[],
  opts: RouteOptions = {},
): Point2[] | null {
  if (waypoints.length < 2) return null;
  const out: Point2[] = [waypoints[0]!];
  for (let k = 1; k < waypoints.length; k += 1) {
    const leg = routeServiceIn(scene, trade, waypoints[k - 1]!, waypoints[k]!, opts);
    if (!leg) return null;
    out.push(...leg.slice(1));
  }
  return out.length >= 2 ? out : null;
}
