import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Swept tube runs shared by plumbing and HVAC: trimmed straights joined by
 * tangent arcs in one smooth tube, with end caps and coupling rings merged
 * into a single mesh.
 *
 * Replaces two older renderers that both swept a CatmullRom tube through the
 * plan points: the smoothing pinched every corner (a visible spike on HVAC
 * elbows) and left open single-sided ends whose bores rendered unshaded.
 *
 * Pure geometry (no React) so a future batcher can reuse it: one builder
 * call per run, caller owns disposal.
 */

interface SweepProfile {
  radialSegments: number;
  /** Target metres per tubular segment on straights. */
  stepM: number;
  /** Extra tubular segments per bend so arcs stay smooth. */
  bendBonus: number;
}

/** Fewer segments on skinny runs; identical look, fewer triangles. */
function sweepProfile(radiusM: number, fixed = false): SweepProfile {
  if (fixed) return { radialSegments: 14, stepM: 0.04, bendBonus: 12 };
  return {
    radialSegments: radiusM < 0.02 ? 8 : radiusM < 0.08 ? 10 : 14,
    stepM: 0.05,
    bendBonus: 12,
  };
}

type SweepLine = { kind: "line"; a: THREE.Vector3; dir: THREE.Vector3; len: number };
type SweepArc = {
  kind: "arc";
  c: THREE.Vector3;
  R: number;
  e1: THREE.Vector3;
  e2p: THREE.Vector3;
  len: number;
};
type SweepSegment = SweepLine | SweepArc;

/**
 * Polyline-with-arcs path with analytic tangents: straights meet bends
 * tangentially, so the tube gets exact normals everywhere (no pinched
 * corners, no faceted bend shading). Bend centres use R/cos(θ/2) from the
 * corner — sine only coincides at 90°.
 */
export class SweepCurve extends THREE.Curve<THREE.Vector3> {
  readonly segments: readonly SweepSegment[];
  readonly total: number;

  constructor(segments: SweepSegment[]) {
    super();
    this.segments = segments;
    this.total = segments.reduce((s, g) => s + g.len, 0);
  }

  private locate(u: number): { seg: SweepSegment; s: number } {
    let d = u;
    for (const seg of this.segments) {
      if (d <= seg.len) return { seg, s: d };
      d -= seg.len;
    }
    const last = this.segments[this.segments.length - 1]!;
    return { seg: last, s: last.len };
  }

  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const { seg, s } = this.locate(t * this.total);
    if (seg.kind === "line") return target.copy(seg.a).addScaledVector(seg.dir, s);
    const al = s / seg.R;
    return target
      .copy(seg.c)
      .addScaledVector(seg.e1, Math.cos(al) * seg.R)
      .addScaledVector(seg.e2p, Math.sin(al) * seg.R);
  }

  override getTangent(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const { seg, s } = this.locate(t * this.total);
    if (seg.kind === "line") return target.copy(seg.dir);
    const al = s / seg.R;
    return target
      .copy(seg.e2p)
      .multiplyScalar(Math.cos(al))
      .addScaledVector(seg.e1, -Math.sin(al))
      .normalize();
  }
}

const DEDUPE_M = 0.002;

export function sweepSegments(
  nodes: readonly THREE.Vector3[],
  radiusM: number,
  bendRadiusM = Math.max(2 * radiusM, 0.1),
): SweepSegment[] {
  const clean: THREE.Vector3[] = [];
  for (const p of nodes) {
    const last = clean[clean.length - 1];
    if (!last || last.distanceTo(p) > DEDUPE_M) clean.push(p.clone());
  }
  const n = clean.length;
  const segs: SweepSegment[] = [];
  if (n < 2) return segs;
  const dirs: THREE.Vector3[] = [];
  const legs: number[] = [];
  for (let i = 1; i < n; i += 1) {
    const d = clean[i]!.clone().sub(clean[i - 1]!);
    const len = d.length();
    dirs.push(len > 1e-9 ? d.multiplyScalar(1 / len) : new THREE.Vector3(1, 0, 0));
    legs.push(len);
  }
  const pushLine = (a: THREE.Vector3, b: THREE.Vector3) => {
    const len = a.distanceTo(b);
    if (len <= 1e-6) return;
    segs.push({ kind: "line", a: a.clone(), dir: b.clone().sub(a).normalize(), len });
  };
  let cursor = clean[0]!.clone();
  for (let i = 1; i < n - 1; i += 1) {
    const theta = dirs[i - 1]!.angleTo(dirs[i]!);
    if (theta < 0.06 || theta > Math.PI - 0.06) continue;
    const trim = Math.min(bendRadiusM * Math.tan(theta / 2), 0.45 * Math.min(legs[i - 1]!, legs[i]!));
    if (trim <= 1e-6) continue;
    const joint = clean[i]!;
    const a = joint.clone().addScaledVector(dirs[i - 1]!, -trim);
    const b = joint.clone().addScaledVector(dirs[i]!, trim);
    pushLine(cursor, a);
    const back = dirs[i - 1]!.clone().negate();
    const out = dirs[i]!.clone();
    const bisector = back.clone().add(out).normalize();
    const radius = trim / Math.tan(theta / 2);
    const center = joint.clone().addScaledVector(bisector, radius / Math.cos(theta / 2));
    const e1 = a.clone().sub(center).normalize();
    const axis = new THREE.Vector3().crossVectors(e1, b.clone().sub(center).normalize()).normalize();
    const e2p = new THREE.Vector3().crossVectors(axis, e1).normalize();
    segs.push({ kind: "arc", c: center, R: radius, e1, e2p, len: radius * theta });
    cursor = b;
  }
  pushLine(cursor, clean[n - 1]!);
  return segs;
}

interface SweepTubeOptions {
  radiusM: number;
  bendRadiusM?: number;
  /** Fixed high-detail profile (for measuring adaptive savings). */
  fixed?: boolean;
  caps?: boolean;
  rings?: boolean;
}

/**
 * One merged swept-tube mesh per run: tube + end caps + coupling rings.
 * Returns null for degenerate input. Caller disposes the result.
 */
export function sweepTubeGeometry(
  nodes: readonly THREE.Vector3[],
  opts: SweepTubeOptions,
): THREE.BufferGeometry | null {
  const { radiusM: r, caps = true, rings = true } = opts;
  if (r <= 0) return null;
  const segs = sweepSegments(nodes, r, opts.bendRadiusM);
  if (segs.length === 0) return null;
  const curve = new SweepCurve(segs);
  const bends = segs.filter((s) => s.kind === "arc").length;
  const prof = sweepProfile(r, opts.fixed);
  const tubular = Math.min(300, Math.max(24, Math.round(curve.total / prof.stepM) + bends * prof.bendBonus));
  const parts: THREE.BufferGeometry[] = [
    new THREE.TubeGeometry(curve, tubular, r, prof.radialSegments, false),
  ];
  const zAxis = new THREE.Vector3(0, 0, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);
  if (caps) {
    for (const [t, flip] of [[0, true], [1, false]] as const) {
      const p = curve.getPointAt(t);
      const d = curve.getTangentAt(t);
      if (flip) d.negate();
      const cap = new THREE.CircleGeometry(r, prof.radialSegments);
      cap.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(zAxis, d));
      cap.translate(p.x, p.y, p.z);
      parts.push(cap);
    }
  }
  if (rings) {
    for (const meters of [0.07, curve.total - 0.07]) {
      const t = THREE.MathUtils.clamp(meters / curve.total, 0.02, 0.98);
      const p = curve.getPointAt(t);
      const d = curve.getTangentAt(t);
      const ring = new THREE.CylinderGeometry(r * 1.12, r * 1.12, Math.max(0.1, r * 0.8), prof.radialSegments);
      ring.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(yAxis, d));
      ring.translate(p.x, p.y, p.z);
      parts.push(ring);
    }
  }
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  return merged;
}
