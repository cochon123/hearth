"use client";

import { useEffect, useRef, useState } from "react";
import { usePrefersReducedMotion } from "@/editor/experience/motion";
import type { ViewMode } from "@/editor/view-mode";

/**
 * One small drawing per view, each with a little life on hover: the plan's
 * door swings shut, the cube turns, the split slides, the feet walk.
 * Drawn on a 16-unit grid with the text colour, so they sit in any theme.
 */
export function ViewModeIcon({ mode }: { mode: ViewMode }) {
  const Icon = ICONS[mode];
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      data-hearth-view-icon={mode}
      className="size-3.5 shrink-0 overflow-visible"
    >
      <Icon />
    </svg>
  );
}

const MOTION = "motion-safe:transition-transform motion-safe:duration-(--duration-fast) motion-safe:ease-[var(--ease-smooth-out)]";

function PlanIcon() {
  return (
    <>
      <rect x="2" y="2" width="12" height="12" rx="1.2" />
      <path d="M7 2v3M2 9h4.5M10 9h4" />
      {/* The door leaf, hinged on the wall, closes on hover. */}
      <path
        d="M10 9V5.5"
        className={`${MOTION} [transform-box:view-box] [transform-origin:10px_9px] group-hover/segment:-rotate-90`}
      />
      <path d="M10 5.5a3.5 3.5 0 0 0-3.5 3.5" strokeWidth={0.8} strokeDasharray="1 1.2" opacity={0.7} />
    </>
  );
}

/**
 * A real cube, drawn the way the current icon looks (one corner toward the
 * viewer). On hover it turns a third of a turn about the diagonal from its
 * lower-left corner to its upper-right one, which lands it exactly where it
 * started, so every hover is one clean turn.
 */
const CUBE_CORNERS: Vec3[] = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x, y, z] as Vec3)));
/** Each face as four corner indices (index = x*4 + y*2 + z over {-1,1}) and its outward normal. */
const CUBE_FACES: { corners: [number, number, number, number]; normal: Vec3 }[] = [
  { corners: [4, 5, 7, 6], normal: [1, 0, 0] },
  { corners: [0, 2, 3, 1], normal: [-1, 0, 0] },
  { corners: [2, 6, 7, 3], normal: [0, 1, 0] },
  { corners: [0, 1, 5, 4], normal: [0, -1, 0] },
  { corners: [1, 3, 7, 5], normal: [0, 0, 1] },
  { corners: [0, 4, 6, 2], normal: [0, 0, -1] },
];
/** Screen x = A(x - z), screen y = B(x + z) - C·y, centred on (8, 8.3). */
const ISO = { a: 2.7, b: 1.5, c: 2.7, cx: 8, cy: 8.3 };
/** Toward the viewer: the direction the projection flattens away. */
const TOWARD_VIEWER: Vec3 = [ISO.a * ISO.c, 2 * ISO.a * ISO.b, ISO.a * ISO.c];
/** Lower-left corner (-1,-1,1) to upper-right corner (1,1,-1) on screen. */
const TURN_AXIS = normalize([1, 1, -1]);
const TURN_MS = 750;

type Vec3 = [number, number, number];

function ThreeIcon() {
  const ref = useRef<SVGGElement>(null);
  const [angle, setAngle] = useState(0);
  const reduced = usePrefersReducedMotion();
  useEffect(() => {
    const button = ref.current?.closest("button");
    if (!button || reduced) return;
    let frame = 0;
    const turn = () => {
      if (frame) return;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / TURN_MS);
        // Ease in and out, so it starts and settles softly.
        const eased = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
        setAngle(t >= 1 ? 0 : eased * ((2 * Math.PI) / 3));
        frame = t >= 1 ? 0 : requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };
    button.addEventListener("pointerenter", turn);
    return () => {
      button.removeEventListener("pointerenter", turn);
      cancelAnimationFrame(frame);
    };
  }, [reduced]);

  const corners = CUBE_CORNERS.map((corner) => project(rotate(corner, TURN_AXIS, angle)));
  return (
    <g ref={ref}>
      {CUBE_FACES.map((face, index) => {
        const normal = rotate(face.normal, TURN_AXIS, angle);
        if (dot(normal, TOWARD_VIEWER) <= 1e-6) return null;
        const points = face.corners.map((i) => corners[i]!.map((v) => v.toFixed(2)).join(",")).join(" ");
        // The face turned to the right takes the shade, as in the still icon.
        const shade = Math.max(0, normal[0]) * 0.28;
        return <polygon key={index} points={points} fill="currentColor" fillOpacity={shade} />;
      })}
    </g>
  );
}

function project([x, y, z]: Vec3): [number, number] {
  return [ISO.cx + ISO.a * (x - z), ISO.cy + ISO.b * (x + z) - ISO.c * y];
}

/** Rodrigues' rotation of v about a unit axis. */
function rotate(v: Vec3, k: Vec3, angle: number): Vec3 {
  if (angle === 0) return v;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const kv = dot(k, v);
  const cross: Vec3 = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  return [0, 1, 2].map((i) => v[i]! * cos + cross[i]! * sin + k[i]! * kv * (1 - cos)) as Vec3;
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(...v);
  return v.map((value) => value / length) as Vec3;
}

function SplitIcon() {
  return (
    <>
      <rect x="2" y="3" width="6" height="10" fill="currentColor" fillOpacity={0.28} stroke="none" />
      <rect x="2" y="3" width="12" height="10" rx="1.2" />
      <path d="M8 3v10" className={`${MOTION} group-hover/segment:translate-x-[1.5px]`} />
    </>
  );
}

function ExploreIcon() {
  // A right and a left print. On hover they take one stride each on the spot:
  // the ground carries the planted foot back while the other steps over it.
  const foot = (
    <>
      <path d="M.4-4.2c1.2 0 1.7 1.4 1.5 2.8-.1 1.1-.6 1.8-.8 2.4H-.8c-.3-.8-.9-1.8-.8-3 .1-1.3.8-2.2 2-2.2Z" fill="currentColor" stroke="none" />
      <ellipse cx=".15" cy="2.9" rx="1.2" ry="1.25" fill="currentColor" stroke="none" />
    </>
  );
  return (
    <g transform="translate(8 9) rotate(12)">
      <g transform="translate(2.4 0)">
        <g className="group-hover/segment:view-walk-right" style={{ transform: "translateY(-2px)" }}>{foot}</g>
      </g>
      <g transform="translate(-2.4 0) scale(-1 1)">
        <g className="group-hover/segment:view-walk-left" style={{ transform: "translateY(2px)" }}>{foot}</g>
      </g>
    </g>
  );
}

const ICONS: Record<ViewMode, () => React.JSX.Element> = {
  plan: PlanIcon,
  three: ThreeIcon,
  split: SplitIcon,
  explore: ExploreIcon,
};
