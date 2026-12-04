"use client";

/**
 * Usable stairs: real flight geometry derived from the stair room footprint.
 *
 * The planner (core/geometry/stairs) turns the room into steps a person can
 * actually climb (riser <= 190 mm, going >= 250 mm) with a landing at each
 * end; this module builds them: treads, handrails at ~900 mm, and the guard
 * around the stairwell on the floor above.
 *
 * Stair rooms are walled, so sides against a wall get a wall handrail and
 * only open sides get a balustrade — no railings standing against walls.
 */

import { useMemo } from "react";
import * as THREE from "three";
import {
  guardSpansClearOf,
  planStair,
  stairLocalToPlan,
  stairwellOpeningMm,
  STAIR_MIN_LANDING_MM,
  STAIR_RAIL_HEIGHT_MM,
  type StairPlan,
} from "@/core/geometry/stairs";
import { m } from "./geometry";
import { BoxBatch, type BoxPart } from "./kit";
import { Selectable } from "./selectable";

export { planStair, stairLocalToPlan, stairwellOpeningMm };

const TREAD_COLOR = "#9a7350";
const RISER_COLOR = "#e6dccf";
const STRINGER_COLOR = "#6f5138";
const RAIL_COLOR = "#433225";
const BALUSTER_COLOR = "#2e2a28";
const LANDING_COLOR = "#a58560";

type BoxSpec = BoxPart;

/** A flight side against a wall (handrail only) or open (balustrade). */
type Side = "wall" | "guard";

/**
 * Open-sided first / last steps: with a short landing you step on or off
 * from the walkway beside the flight, so its balustrade leaves them free.
 * Three risers is low enough to need no guard.
 */
function sideStepMm(plan: StairPlan, landingMm: number, runMm: number): number {
  return landingMm < STAIR_MIN_LANDING_MM - 1 ? Math.min(runMm / 3, 3 * plan.goingMm) : 0;
}

/**
 * Local-frame boxes (metres, u = run direction, v = width, y = up from the
 * lower floor) for one straight flight rising from u = 0 over `lengthMm`.
 */
function flightBoxes(opts: {
  lengthMm: number;
  widthMm: number;
  vOffsetMm: number;
  startHeightMm: number;
  goingMm: number;
  riserMm: number;
  treads: number;
  low: Side;
  high: Side;
  /** Balustrade span along the run; the rest of the open side stays free. */
  guardFromMm?: number;
  guardToMm?: number;
}): BoxSpec[] {
  const { lengthMm, widthMm, vOffsetMm, startHeightMm, goingMm, riserMm, treads, low, high } = opts;
  const out: BoxSpec[] = [];
  const vC = vOffsetMm + widthMm / 2;
  // The riser sits behind the nosing and the vertical cut of the
  // stringer. The boards lap below the preceding tread and inside the
  // underside of the current one, with no exposed faces on a shared plane.
  for (let i = 0; i < treads; i += 1) {
    const u = i * goingMm;
    const topMm = startHeightMm + (i + 1) * riserMm;
    const nosingMm = 6;
    const riserSetbackMm = 4;
    const riserDepthMm = 20;
    const rearMm = goingMm + (i === treads - 1 ? 6 : riserSetbackMm + 6);
    const treadLenMm = rearMm + nosingMm;
    out.push({
      size: [m(treadLenMm), m(40), m(widthMm)],
      position: [m(u + (rearMm - nosingMm) / 2), m(topMm - 20), m(vC)],
      color: TREAD_COLOR,
    });
    out.push({
      size: [m(riserDepthMm), m(riserMm - 32), m(widthMm - 24)],
      position: [m(u + riserSetbackMm + riserDepthMm / 2), m(topMm - 20 - riserMm / 2), m(vC)],
      color: RISER_COLOR,
    });
  }
  // The mid-landing or upper slab supplies the last riser face. Fill
  // beneath its rim, inset so the two vertical faces don't overlap.
  out.push({ size: [m(20), m(riserMm - 16), m(widthMm - 24)], position: [m(lengthMm + 12), m(startHeightMm + (treads + .5) * riserMm - 12), m(vC)], color: RISER_COLOR });
  // Stringers, rails, and balusters follow the nosing line (riser/going),
  // not the flight diagonal: the diagonal is steeper by risers/(risers-1),
  // so diagonal boards slice through the treads (grazing cuts shimmer) and
  // leave rails floating low at the bottom. Parallel means constant
  // clearance everywhere.
  const slope = riserMm / Math.max(1, goingMm);
  const nang = Math.atan2(riserMm, Math.max(1, goingMm));
  const ncos = Math.cos(nang);
  const nosingY = (uMm: number) => startHeightMm + riserMm + uMm * slope;
  const along = (u0: number, u1: number) => ({
    length: Math.hypot(u1 - u0, (u1 - u0) * slope),
    mid: (u0 + u1) / 2,
  });
  const full = along(0, lengthMm);
  for (const edge of [vOffsetMm + 30, vOffsetMm + widthMm - 30]) {
    out.push({
      size: [m(full.length), m(260), m(30)],
      position: [m(full.mid), m(nosingY(full.mid) - riserMm - 40 - 130 / ncos), m(edge)],
      rotation: [0, 0, nang],
      color: STRINGER_COLOR,
    });
    for (let i = 0; i < treads; i++) out.push({
      size: [m(goingMm - (i === treads - 1 ? 6 : 0)), m(riserMm), m(40)],
      position: [m(i * goingMm + (goingMm - (i === treads - 1 ? 6 : 0)) / 2), m(startHeightMm + (i + .5) * riserMm - 40), m(edge)],
      color: STRINGER_COLOR,
    });
  }
  const sides: Array<{ kind: Side; edgeMm: number; inward: number }> = [
    { kind: low, edgeMm: vOffsetMm, inward: 1 },
    { kind: high, edgeMm: vOffsetMm + widthMm, inward: -1 },
  ];
  for (const side of sides) {
    if (side.kind === "wall") {
      // Wall handrail: slim rail on brackets, clear of the wall face.
      const v = side.edgeMm + side.inward * 90;
      out.push({
        size: [m(full.length), m(45), m(45)],
        position: [m(full.mid), m(nosingY(full.mid) + STAIR_RAIL_HEIGHT_MM), m(v)],
        rotation: [0, 0, nang],
        color: RAIL_COLOR,
      });
      for (const u of [0, lengthMm / 2, lengthMm]) {
        const y = nosingY(u) + STAIR_RAIL_HEIGHT_MM;
        out.push({ size: [.02, .02, .14], position: [m(u), m(y - 45), m(side.edgeMm + side.inward * 20)], color: BALUSTER_COLOR });
        out.push({ size: [.02, .035, .02], position: [m(u), m(y - 25), m(v)], color: BALUSTER_COLOR });
      }
      continue;
    }
    // Balustrade: handrail plus balusters standing on the tread below and
    // embedded into the rail — anchored at the base, coplanar with nothing.
    const u0 = Math.max(0, opts.guardFromMm ?? 0);
    const u1 = Math.min(lengthMm, opts.guardToMm ?? lengthMm);
    if (u1 - u0 < 200) continue;
    const v = side.edgeMm + side.inward * 40;
    const span = along(u0, u1);
    out.push({
      size: [m(span.length), m(70), m(70)],
      position: [m(span.mid), m(nosingY(span.mid) + STAIR_RAIL_HEIGHT_MM), m(v)],
      rotation: [0, 0, nang],
      color: RAIL_COLOR,
    });
    const count = Math.max(2, Math.floor((u1 - u0) / 550));
    for (let i = 0; i <= count; i += 1) {
      const u = u0 + ((u1 - u0) * i) / count;
      const treadTop =
        startHeightMm +
        (Math.min(treads - 1, Math.max(0, Math.floor((u + 6) / goingMm))) + 1) * riserMm;
      const railUnder = nosingY(u) + STAIR_RAIL_HEIGHT_MM - 35;
      const baseY = treadTop - 40;
      const postH = railUnder + 15 - baseY;
      if (postH < 200) continue;
      out.push({
        size: [m(24), m(postH), m(24)],
        position: [m(u), m(baseY + postH / 2), m(v)],
        color: BALUSTER_COLOR,
      });
    }
    // Newel posts where the balustrade starts and stops: standing on the
    // floor, tread, or landing under them and topping the rail.
    for (const u of [u0, u1]) {
      const steps =
        u <= 0 ? 0 : u >= lengthMm - 1 ? treads + 1 : Math.min(treads, Math.floor((u + 6) / goingMm) + 1);
      out.push(newelPost(u, v, startHeightMm + steps * riserMm, nosingY(u) + STAIR_RAIL_HEIGHT_MM + 40));
    }
  }
  return out;
}

function newelPost(uMm: number, vMm: number, baseMm: number, topMm: number): BoxSpec {
  return {
    size: [m(80), m(topMm - baseMm), m(80)],
    position: [m(uMm), m((baseMm + topMm) / 2), m(vMm)],
    color: RAIL_COLOR,
  };
}

/** Guard on a floor: rail, knee rail, and balusters along a straight run. */
function floorGuard(
  boxes: BoxSpec[],
  from: { u: number; v: number },
  to: { u: number; v: number },
): void {
  const lenMm = Math.hypot(to.u - from.u, to.v - from.v);
  if (lenMm < 150) return;
  const alongU = Math.abs(to.u - from.u) >= Math.abs(to.v - from.v);
  const cu = (from.u + to.u) / 2;
  const cv = (from.v + to.v) / 2;
  for (const [section, height] of [
    [70, STAIR_RAIL_HEIGHT_MM],
    [50, 450],
  ] as const) {
    boxes.push({
      size: alongU ? [m(lenMm), m(section), m(section)] : [m(section), m(section), m(lenMm)],
      position: [m(cu), m(height), m(cv)],
      color: RAIL_COLOR,
    });
  }
  const count = Math.max(1, Math.floor(lenMm / 600));
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    boxes.push({
      size: [0.024, m(STAIR_RAIL_HEIGHT_MM), 0.024],
      position: [m(from.u + (to.u - from.u) * t), m(STAIR_RAIL_HEIGHT_MM / 2), m(from.v + (to.v - from.v) * t)],
      color: BALUSTER_COLOR,
    });
  }
}

/** Offset every box along the run. */
function shiftU(boxes: BoxSpec[], uMm: number): BoxSpec[] {
  return boxes.map((b) => ({ ...b, position: [b.position[0] + m(uMm), b.position[1], b.position[2]] }));
}

/**
 * Local stair frame (u, y, v in metres) → world. Mirrors when the plan
 * flips an axis; three.js flips face winding for mirrored matrices.
 */
function stairFrame(plan: StairPlan, floorMm: number): THREE.Matrix4 {
  const o = stairLocalToPlan(plan, 0, 0);
  const pu = stairLocalToPlan(plan, 1, 0);
  const pv = stairLocalToPlan(plan, 0, 1);
  return new THREE.Matrix4()
    .makeBasis(
      new THREE.Vector3(pu.x - o.x, 0, pu.y - o.y),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(pv.x - o.x, 0, pv.y - o.y),
    )
    .setPosition(m(o.x), m(floorMm), m(o.y));
}

function useStairFrame(plan: StairPlan, floorMm: number): THREE.Matrix4 {
  const key = planKey(plan);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by value
  return useMemo(() => stairFrame(plan, floorMm), [key, floorMm]);
}

function planKey(plan: StairPlan): string {
  return JSON.stringify(plan);
}

function flightBoxesFor(plan: StairPlan): BoxSpec[] {
  const boxes: BoxSpec[] = [];
  if (plan.kind === "straight") {
    const runMm = plan.arrivalMm - plan.footMm;
    const fill = plan.flightWidthMm >= plan.widthMm - 1;
    boxes.push(
      ...shiftU(
        flightBoxes({
          lengthMm: runMm,
          widthMm: plan.flightWidthMm,
          vOffsetMm: 0,
          startHeightMm: 0,
          goingMm: plan.goingMm,
          riserMm: plan.riserMm,
          treads: plan.risers - 1,
          low: "wall",
          high: fill ? "wall" : "guard",
          guardFromMm: sideStepMm(plan, plan.footMm, runMm),
          guardToMm: runMm - sideStepMm(plan, plan.runLenMm - plan.arrivalMm, runMm),
        }),
        plan.footMm,
      ),
    );
    return boxes;
  }
  const gapMm = plan.widthMm - plan.flightWidthMm * 2;
  const vUpper = plan.flightWidthMm + gapMm;
  const n1Goings = plan.n1 - 1;
  const run1Mm = n1Goings * plan.goingMm;
  const rise1Mm = plan.n1 * plan.riserMm;
  const landU = plan.runLenMm - plan.landingDepthMm;
  // Lower flight (foot -> turn) against the low wall, square landing at the
  // turn end. The landing sits against three walls: no guards needed.
  boxes.push(
    ...shiftU(
      flightBoxes({
        lengthMm: run1Mm,
        widthMm: plan.flightWidthMm,
        vOffsetMm: 0,
        startHeightMm: 0,
        goingMm: plan.goingMm,
        riserMm: plan.riserMm,
        treads: n1Goings,
        low: "wall",
        high: "guard",
        guardFromMm: sideStepMm(plan, plan.footMm, run1Mm),
      }),
      plan.footMm,
    ),
  );
  boxes.push({
    size: [m(plan.landingDepthMm), 0.15, m(plan.widthMm)],
    position: [m(landU + plan.landingDepthMm / 2), m(rise1Mm - 75), m(plan.widthMm / 2)],
    color: LANDING_COLOR,
  });
  // Upper flight returns along the high wall: its low end sits on the
  // landing's edge and it climbs back toward u = 0. The arrival platform is
  // the last tread, so (n2 - 1) tread boxes.
  const run2Mm = Math.max(0, (plan.n2 - 1) * plan.goingMm);
  const upper = flightBoxes({
    lengthMm: run2Mm,
    widthMm: plan.flightWidthMm,
    vOffsetMm: vUpper,
    startHeightMm: 0,
    goingMm: plan.goingMm,
    riserMm: plan.riserMm,
    treads: Math.max(0, plan.n2 - 1),
    low: "guard",
    high: "wall",
  });
  for (const b of upper) {
    boxes.push({
      ...b,
      position: [m(landU) - b.position[0], b.position[1] + m(rise1Mm), b.position[2]],
      rotation: b.rotation ? ([0, 0, -b.rotation[2]] as [number, number, number]) : undefined,
    });
  }
  return boxes;
}

export function StairFlight({
  id,
  name,
  plan,
  baseElevationMm,
  opacity = 1,
  selected = false,
  onSelect = () => undefined,
  onHover = () => undefined,
}: {
  id: string;
  name: string;
  plan: StairPlan;
  baseElevationMm: number;
  opacity?: number;
  selected?: boolean;
  onSelect?: (id: string) => void;
  onHover?: (id: string | null) => void;
}) {
  const key = planKey(plan);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by value
  const boxes = useMemo(() => flightBoxesFor(plan), [key]);
  // Slabs render 80 mm thick above the level datum, so the flight starts on
  // the finished lower floor and lands flush with the finished upper floor.
  const frame = useStairFrame(plan, baseElevationMm + 80);

  return (
    <Selectable id={id} selected={selected} onSelect={onSelect} onHover={onHover}>
      <group matrix={frame} matrixAutoUpdate={false} userData={{ id, name }}>
        <BoxBatch parts={boxes} color={selected ? "#e0aa68" : undefined} opacity={opacity} roughness={0.6} />
      </group>
    </Selectable>
  );
}

function arrivalBoxesFor(plan: StairPlan, next: readonly StairPlan[]): BoxSpec[] {
  const boxes: BoxSpec[] = [];
  const acrossGuard = (u: number, v0: number, v1: number) => {
    for (const [a, b] of guardSpansClearOf(plan, u, v0, v1, next)) floorGuard(boxes, { u, v: a }, { u, v: b });
  };
  if (plan.kind === "switchback") {
    // Arrival landing: solid platform where the flight steps off. The slab
    // above is cut open over the whole room (see stairwellOpeningMm), so
    // this platform is the only floor here — never a double cover. A guard
    // across its edge over the lower flight; the other sides are walls.
    boxes.push({
      size: [m(plan.arrivalMm), 0.15, m(plan.widthMm)],
      position: [m(plan.arrivalMm / 2), -0.075, m(plan.widthMm / 2)],
      color: LANDING_COLOR,
    });
    const vUpper = plan.widthMm - plan.flightWidthMm;
    const u = plan.arrivalMm - 40;
    acrossGuard(u, 0, vUpper);
    return boxes;
  }
  const opening = stairwellOpeningMm(plan);
  if (!opening) return boxes;
  // Straight: the well is the flight's footprint. Guard its foot end and its
  // open side, standing on solid floor; the top end is where you step off.
  const fill = plan.flightWidthMm >= plan.widthMm - 1;
  const runMm = plan.arrivalMm - plan.footMm;
  const sideV = plan.flightWidthMm + 40;
  const footU = plan.footMm - 40;
  // The side guard's end covers the corner so the two rails never overlap
  // with coplanar faces.
  if (plan.footMm >= 100) {
    acrossGuard(footU, 0, fill ? plan.widthMm : sideV - 35);
  }
  if (!fill) {
    const endU = plan.arrivalMm - sideStepMm(plan, plan.runLenMm - plan.arrivalMm, runMm);
    floorGuard(boxes, { u: Math.max(0, footU - 35), v: sideV }, { u: endU, v: sideV });
  }
  return boxes;
}

/** Arrival landing + stairwell guard rendered on the floor above the flight. */
export function StairArrival({
  id,
  plan,
  next,
  elevationMm,
  opacity = 1,
}: {
  id: string;
  plan: StairPlan;
  /** Flight leaving this floor from the same stair: its foot keeps the guard open. */
  next?: StairPlan | null;
  elevationMm: number;
  opacity?: number;
}) {
  const key = planKey(plan);
  const nextKey = next ? planKey(next) : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by value
  const boxes = useMemo(() => arrivalBoxesFor(plan, next ? [next] : []), [key, nextKey]);
  // Finished upper floor (slab top), matching the flight's landing.
  const frame = useStairFrame(plan, elevationMm + 80);
  return (
    <group matrix={frame} matrixAutoUpdate={false} userData={{ id }}>
      <BoxBatch parts={boxes} opacity={opacity} roughness={0.6} />
    </group>
  );
}
