import { distance, type Point2 } from "@/core/geometry/points";
import { ROOM_TYPE_LABELS, type RoomType } from "@/core/model/defaults";
import type { HouseModel } from "@/core/model/types";
import type { IssueSeverity } from "@/core/validation/types";
import { tradeContext } from "./router";
import {
  EXIT_STUB_MM,
  TERMINAL_STUB_MM,
  TRADE_PLANE,
  flagSeverity,
  zoneRule,
  type RouteFlagKind,
  type ServiceTrade,
  type TradeContext,
} from "./rules";
import { serviceSpace, type ServiceSpace, type ServiceZone } from "./space";

const STEP_MM = 50;
/** Shorter stretches are drawing tolerance, not a routing problem. */
const MIN_FLAG_MM = 150;
/** Worse problems win when a duct's centre and edges disagree. */
const FLAG_RANK: Record<RouteFlagKind, number> = {
  bulkhead: 1,
  "duct-unheated": 2,
  freeze: 3,
  "duct-envelope": 4,
  opening: 5,
  outside: 6,
};

/** A drawn vertex this close to a terminal is where the run feeds it. */
const TERMINAL_TOUCH_MM = 30;

/** Where a stretch of a run is, as the thing it passes through: said by id, so the name a person reads it by is theirs to give (`placeName`). */
export interface PlaceRef {
  kind: "wall" | "room" | "structure" | "outside";
  /** The wall, room (for a room or an opening) or beam or post; the open air of a patio has its room, the open air of nothing none. */
  id: string | null;
  /** For a partition: the room the run follows it beside, whose name is the one people know it by. */
  beside: string | null;
  external: boolean;
  post: boolean;
  roomType: string | null;
}

export interface RouteFlag {
  kind: RouteFlagKind;
  severity: IssueSeverity;
  lengthMm: number;
  /** The rooms and walls the stretch passes through, each once. */
  places: PlaceRef[];
  at: Point2;
}

function placeOf(zone: ServiceZone): PlaceRef {
  switch (zone.kind) {
    case "wall":
      return { kind: "wall", id: zone.wall.id, beside: zone.beside?.id ?? null, external: zone.external, post: false, roomType: null };
    case "room":
      return { kind: "room", id: zone.room.id, beside: null, external: false, post: false, roomType: zone.room.roomType };
    case "opening":
      return { kind: "room", id: zone.room?.id ?? null, beside: null, external: false, post: false, roomType: zone.room?.roomType ?? "stair" };
    case "structure":
      return { kind: "structure", id: zone.element.id, beside: null, external: false, post: zone.post, roomType: null };
    case "outside":
      return { kind: "outside", id: zone.room?.id ?? null, beside: null, external: false, post: false, roomType: null };
  }
}
const placeKey = (p: PlaceRef): string => `${p.kind}|${p.id}|${p.beside}`;

/** What a place is called: the name of its wall, room or beam, else what such a thing is plainly called. */
export function placeName(place: PlaceRef, nameOf: { wall(id: string): string | undefined; room(id: string): string | undefined; member(id: string): string | undefined }): string {
  switch (place.kind) {
    case "wall":
      if (place.external) return (place.id && nameOf.wall(place.id)) || "the outside wall";
      // Over a partition, people know the room, not the wall's name.
      return (place.beside && nameOf.room(place.beside)) || (place.id && nameOf.wall(place.id)) || "a partition";
    case "room":
      return (place.id && nameOf.room(place.id)) || ROOM_TYPE_LABELS[place.roomType as RoomType] || "a room";
    case "structure":
      return (place.id && nameOf.member(place.id)) || (place.post ? "a post" : "a beam");
    case "outside":
      return (place.id && nameOf.room(place.id)) || "open air";
  }
}

interface Sample {
  p: Point2;
  /** Distance along the run to the middle of this sample. */
  at: number;
  len: number;
  zone: ServiceZone;
  flag?: RouteFlagKind;
}

/**
 * Walk a drawn run the way an inspector would and report every stretch that
 * breaks its trade's rules. The run itself is never changed. A short stub at
 * each end is forgiven: that is how a pipe reaches a hose bib through the
 * wall or a cable reaches a device in a cavity.
 */
export function inspectServiceRun(
  model: HouseModel,
  levelId: string,
  trade: ServiceTrade,
  points: readonly Point2[],
  opts: RunOptions = {},
): RouteFlag[] {
  if (points.length < 2) return [];
  return inspectServiceRunIn(serviceSpace(model, levelId), tradeContext(model, levelId, trade, opts.depthMm), trade, points, opts);
}

export interface RunOptions {
  depthMm?: number;
  /** Plan width when it differs from the depth (flat rectangular ducts). */
  widthMm?: number;
  /** Points along the run where it feeds something (devices on a daisy chain). */
  terminals?: readonly Point2[];
}

/** The same walk on a storey's space and the trade's context, which are plain facts: the house's elements and the compiled building both make them. */
export function inspectServiceRunIn(space: ServiceSpace, ctx: TradeContext, trade: ServiceTrade, points: readonly Point2[], opts: RunOptions = {}): RouteFlag[] {
  if (points.length < 2) return [];
  if (!space.modelled) return [];
  const plane = TRADE_PLANE[trade];
  const halfWidth = trade === "duct" ? (opts.widthMm ?? opts.depthMm ?? 0) / 2 : 0;

  const samples: Sample[] = [];
  const vertexAt: number[] = [0];
  let travelled = 0;
  for (let k = 1; k < points.length; k += 1) {
    const a = points[k - 1]!;
    const b = points[k]!;
    const len = distance(a, b);
    if (len >= 0.5) {
      const n = Math.max(1, Math.ceil(len / STEP_MM));
      const normal = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
      for (let s = 0; s < n; s += 1) {
        const t = (s + 0.5) / n;
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        // A wide duct is judged by its edges as well as its centre line.
        const probes = halfWidth > 0
          ? [p, { x: p.x + normal.x * halfWidth, y: p.y + normal.y * halfWidth }, { x: p.x - normal.x * halfWidth, y: p.y - normal.y * halfWidth }]
          : [p];
        let zone = space.classify(p, plane);
        let flag = zoneRule(trade, zone, ctx).flag;
        for (const probe of probes.slice(1)) {
          const edgeZone = space.classifyShell(probe, plane);
          const edgeFlag = zoneRule(trade, edgeZone, ctx).flag;
          if (edgeFlag && (!flag || FLAG_RANK[edgeFlag] > FLAG_RANK[flag])) {
            zone = edgeZone;
            flag = edgeFlag;
          }
        }
        samples.push({ p, at: travelled + len * t, len: len / n, zone, flag });
      }
    }
    travelled += len;
    vertexAt.push(travelled);
  }
  if (samples.length === 0) return [];

  // Forgive the stub that reaches each terminal, on whichever side it arrives.
  const allowance = (p: Point2) =>
    zoneRule(trade, space.classify(p, plane), ctx).cost === null ? EXIT_STUB_MM : TERMINAL_STUB_MM;
  const excuse = (order: Sample[], limit: number) => {
    let run = 0;
    let end = 0;
    while (end < order.length && order[end]!.flag) {
      run += order[end]!.len;
      end += 1;
    }
    if (end > 0 && run <= limit) for (let k = 0; k < end; k += 1) order[k]!.flag = undefined;
  };
  const stops: { p: Point2; at: number }[] = [
    { p: points[0]!, at: 0 },
    { p: points[points.length - 1]!, at: travelled },
  ];
  for (const terminal of opts.terminals ?? []) {
    const k = points.findIndex((p) => distance(p, terminal) <= TERMINAL_TOUCH_MM);
    if (k > 0 && k < points.length - 1) stops.push({ p: points[k]!, at: vertexAt[k]! });
  }
  for (const stop of stops) {
    const limit = allowance(stop.p);
    excuse(samples.filter((sample) => sample.at > stop.at), limit);
    excuse(samples.filter((sample) => sample.at < stop.at).reverse(), limit);
  }

  const byKind = new Map<RouteFlagKind, RouteFlag>();
  for (const sample of samples) {
    if (!sample.flag) continue;
    const found = byKind.get(sample.flag);
    const place = placeOf(sample.zone);
    if (found) {
      found.lengthMm += sample.len;
      if (!found.places.some((p) => placeKey(p) === placeKey(place))) found.places.push(place);
    } else {
      byKind.set(sample.flag, {
        kind: sample.flag,
        severity: flagSeverity(sample.flag, ctx.climate),
        lengthMm: sample.len,
        places: [place],
        at: sample.p,
      });
    }
  }
  return [...byKind.values()].filter((flag) => flag.lengthMm >= MIN_FLAG_MM);
}

export function listPlaces(places: readonly string[]): string {
  const unique = [...new Set(places)];
  if (unique.length <= 1) return unique[0] ?? "";
  return `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
}
