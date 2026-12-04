import * as THREE from "three";
import { wallRunsMinusOpenings } from "@/core/geometry/walls";

export interface OpeningCut {
  kind: "door" | "window" | "opening";
  offsetMm: number;
  widthMm: number;
  heightMm: number;
  /** 0 for doors that sit on the floor. */
  sillHeightMm: number;
}

interface WallSolidBox {
  /** Distance along the wall centreline from A. */
  startMm: number;
  endMm: number;
  bottomMm: number;
  topMm: number;
}

/**
 * Split a wall into solid boxes around door/window openings without CSG.
 * Full-height runs occupy the spans between openings. Each opening contributes
 * a sill (if any) and a lintel above the head.
 */
export function wallBoxesMinusOpenings(
  lengthMm: number,
  heightMm: number,
  openings: readonly OpeningCut[],
): WallSolidBox[] {
  if (lengthMm <= 0 || heightMm <= 0) return [];
  const clamped = openings
    .map((o) => ({
      ...o,
      offsetMm: Math.max(0, o.offsetMm),
      widthMm: Math.max(0, o.widthMm),
      heightMm: Math.max(0, o.heightMm),
      sillHeightMm: Math.max(0, o.sillHeightMm),
    }))
    .filter((o) => o.widthMm > 0 && o.offsetMm < lengthMm);

  const ranges = clamped.map((o) => ({ offsetMm: o.offsetMm, widthMm: o.widthMm }));
  const runs = wallRunsMinusOpenings(lengthMm, ranges);
  const boxes: WallSolidBox[] = runs
    .filter((r) => r.end - r.start > 0.5)
    .map((r) => ({
      startMm: r.start,
      endMm: r.end,
      bottomMm: 0,
      topMm: heightMm,
    }));

  for (const o of clamped) {
    const start = Math.max(0, o.offsetMm);
    const end = Math.min(lengthMm, o.offsetMm + o.widthMm);
    if (end - start < 0.5) continue;
    const head = Math.min(heightMm, o.sillHeightMm + o.heightMm);
    if (o.sillHeightMm > 0.5) {
      boxes.push({ startMm: start, endMm: end, bottomMm: 0, topMm: Math.min(o.sillHeightMm, heightMm) });
    }
    if (head < heightMm - 0.5) {
      boxes.push({ startMm: start, endMm: end, bottomMm: head, topMm: heightMm });
    }
  }

  return boxes.filter((b) => b.endMm - b.startMm > 0.5 && b.topMm - b.bottomMm > 0.5);
}

const MM_TO_M = 0.001;

/** Millimetres → Three.js metres. */
export function m(mm: number): number {
  return mm * MM_TO_M;
}

/** Plan millimetres → Three.js metres. Plan +y becomes world +z. */
export function planToWorld(xMm: number, yMm: number, elevationMm: number): [number, number, number] {
  return [m(xMm), m(elevationMm), m(yMm)];
}

/** Turns the x axis along a→b on the plan (world y is up, plan y runs along world z). */
export function quatAlong(a: { x: number; y: number }, b: { x: number; y: number }): THREE.Quaternion {
  const dir = new THREE.Vector3(b.x - a.x, 0, b.y - a.y);
  if (dir.lengthSq() < 1e-8) return new THREE.Quaternion();
  dir.normalize();
  return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
}
