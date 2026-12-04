"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";
import { buildHouse, DUSK, growTo, PAPER, type HouseBuild, type Reveal } from "./house-build";
import { CENTER, PLAN_LABELS } from "./house-model";
import { PHASES } from "./phases";

type Props = {
  progress: RefObject<number>;
  /** DOM labels laid over the canvas, one per `PLAN_LABELS` entry. */
  labels: RefObject<(HTMLElement | null)[]>;
  active: boolean;
  compact: boolean;
};

export default function HouseScene({ progress, labels, active, compact }: Props) {
  return (
    <Canvas
      shadows={{ enabled: true, type: THREE.PCFShadowMap }}
      dpr={compact ? [1, 1.5] : [1, 1.75]}
      frameloop={active ? "always" : "never"}
      camera={{ fov: 30, near: 0.5, far: 220, position: [CENTER[0], 40, 0.5] }}
      gl={{ antialias: true, powerPreference: "high-performance" }}
      onCreated={({ gl, scene }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.05;
        scene.background = PAPER.clone();
        scene.fog = new THREE.Fog(PAPER.clone(), 60, 130);
      }}
    >
      <World progress={progress} labels={labels} compact={compact} />
    </Canvas>
  );
}

/* ---- Easing & ranges --------------------------------------------------- */

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const seg = (p: number, [a, b]: readonly [number, number]) => clamp01((p - a) / (b - a));
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const backOut = (t: number) => {
  const c1 = 1.9;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
const tiny = 0.0001;

/** Stagger a list of reveals across a phase; each item takes `span` of it. */
function reveal(items: Reveal[], k: number, span = 0.35) {
  for (const it of items) {
    const local = clamp01((k - it.at * (1 - span)) / span);
    const o = it.obj;
    o.visible = local > 0;
    if (it.kind === "rise") {
      o.scale.y = Math.max(tiny, easeOut(local));
    } else if (it.kind === "pop") {
      o.scale.setScalar(Math.max(tiny, local >= 1 ? 1 : backOut(local)));
    } else if (it.kind === "drop") {
      const base = it.base!;
      o.position.y = base.y + (1 - easeOut(local)) * 6;
    }
  }
}

/* ---- Camera path -------------------------------------------------------- */

type Key = { p: number; pos: [number, number, number]; look: [number, number, number] };
const C = CENTER;
const KEYS: Key[] = [
  { p: 0.0, pos: [C[0], 40, C[2] + 0.4], look: [C[0], 0, C[2]] },
  { p: 0.14, pos: [C[0] + 1, 36, C[2] + 7], look: [C[0], 0, C[2]] },
  { p: 0.3, pos: [C[0] + 19, 17, C[2] + 25], look: [C[0], 1.2, C[2]] },
  { p: 0.44, pos: [C[0] + 27, 7.5, C[2] + 9], look: [C[0] + 1.5, 1.8, C[2]] },
  { p: 0.56, pos: [C[0] + 7, 21, C[2] + 26], look: [C[0], 2.4, C[2]] },
  { p: 0.7, pos: [C[0] - 17, 12, C[2] + 18], look: [C[0], 2.4, C[2]] },
  { p: 0.84, pos: [C[0] - 8, 9, C[2] + 26], look: [C[0], 2.4, C[2]] },
  { p: 1.0, pos: [C[0] + 15, 4.6, C[2] + 22], look: [C[0] + 0.4, 2.6, C[2]] },
];
const POS_CURVE = new THREE.CatmullRomCurve3(KEYS.map((k) => new THREE.Vector3(...k.pos)), false, "centripetal");

function cameraAt(p: number, outPos: THREE.Vector3, outLook: THREE.Vector3) {
  let i = 0;
  while (i < KEYS.length - 2 && p > KEYS[i + 1]!.p) i++;
  const a = KEYS[i]!;
  const b = KEYS[i + 1]!;
  const t = easeInOut(clamp01((p - a.p) / (b.p - a.p)));
  POS_CURVE.getPoint((i + t) / (KEYS.length - 1), outPos);
  outLook.set(
    THREE.MathUtils.lerp(a.look[0], b.look[0], t),
    THREE.MathUtils.lerp(a.look[1], b.look[1], t),
    THREE.MathUtils.lerp(a.look[2], b.look[2], t),
  );
}

/* ---- Sun ------------------------------------------------------------------ */

const SUN_KEYS: { p: number; dir: [number, number, number]; color: string; i: number }[] = [
  { p: 0.0, dir: [8, 22, 12], color: "#FFF6EA", i: 2.6 },
  { p: 0.3, dir: [14, 16, 12], color: "#FFF3E2", i: 2.6 },
  { p: 0.44, dir: [22, 9, 3], color: "#FFE3C0", i: 2.9 },
  { p: 0.7, dir: [4, 22, 10], color: "#FFF6EA", i: 2.4 },
  { p: 0.88, dir: [-16, 9, 10], color: "#FFB27A", i: 2.0 },
  { p: 1.0, dir: [-20, 3.5, 8], color: "#FF8F57", i: 0.7 },
];

function sunAt(p: number, dir: THREE.Vector3, color: THREE.Color) {
  let i = 0;
  while (i < SUN_KEYS.length - 2 && p > SUN_KEYS[i + 1]!.p) i++;
  const a = SUN_KEYS[i]!;
  const b = SUN_KEYS[i + 1]!;
  const t = easeInOut(clamp01((p - a.p) / (b.p - a.p)));
  dir.set(...a.dir).lerp(new THREE.Vector3(...b.dir), t);
  color.set(a.color).lerp(new THREE.Color(b.color), t);
  return THREE.MathUtils.lerp(a.i, b.i, t);
}

/* ---- World ----------------------------------------------------------------- */

function World({ progress, labels, compact }: Omit<Props, "active">) {
  const house = useMemo<HouseBuild>(() => buildHouse(), []);
  useEffect(() => () => house.dispose(), [house]);

  const { camera, size, scene } = useThree();
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const shown = useRef(0);
  const tmp = useMemo(
    () => ({
      pos: new THREE.Vector3(),
      label: new THREE.Vector3(),
      look: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      sunColor: new THREE.Color(),
      bg: new THREE.Color(),
      xray: -1,
    }),
    [],
  );

  // Leave room for the conversation: on wide screens push the house right,
  // on phones push it up above the bottom card.
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    const wide = size.width >= 1024;
    const ox = wide ? -size.width * 0.09 : 0;
    const oy = wide ? 0 : size.height * (size.width < 700 ? 0.12 : 0.06);
    cam.setViewOffset(size.width, size.height, ox, oy, size.width, size.height);
    cam.updateProjectionMatrix();
  }, [camera, size]);

  useEffect(() => {
    const light = sun.current;
    if (!light) return;
    light.target.position.set(CENTER[0], 0, CENTER[2]);
    light.target.updateMatrixWorld();
    scene.add(light.target);
    return () => {
      scene.remove(light.target);
    };
  }, [scene]);

  useFrame((state, dt) => {
    const target = progress.current ?? 0;
    shown.current = THREE.MathUtils.damp(shown.current, target, 5.5, Math.min(dt, 0.05));
    const p = shown.current;
    const h = house;

    /* Camera */
    cameraAt(p, tmp.pos, tmp.look);
    const aspect = size.width / size.height;
    // Narrower screens pull the camera back; the flat plan fits closer than the angled views.
    const angled = THREE.MathUtils.smoothstep(p, 0.1, 0.3);
    const planFit = aspect >= 1.5 ? 1.2 : THREE.MathUtils.clamp(0.76 / aspect, 1.1, 1.8);
    const viewFit = aspect >= 1.5 ? 1.2 : THREE.MathUtils.clamp(1.2 / aspect, 1.3, 2.6);
    const fit = THREE.MathUtils.lerp(planFit, viewFit, angled);
    tmp.pos.sub(tmp.look).multiplyScalar(fit).add(tmp.look);
    const px = state.pointer.x;
    const py = state.pointer.y;
    tmp.pos.x += px * 1.2;
    tmp.pos.y += py * 0.7;
    camera.position.copy(tmp.pos);
    camera.lookAt(tmp.look);

    /* Plan drawing */
    const drawK = seg(p, PHASES.plan);
    const nWalls = 14;
    for (const s of h.planStrokes) {
      const wallDelay = (s.wall / nWalls) * 0.55;
      const d = clamp01((drawK - wallDelay) / 0.45);
      const vis = clamp01((d - s.start) / Math.max(0.0001, s.end - s.start));
      s.mesh.scale.x = Math.max(tiny, vis * (s.mesh.userData.len as number));
    }
    const roomsIn = easeOut(seg(p, PHASES.rooms));
    const planOut = seg(p, PHASES.planOut);
    h.mats.plan.opacity = 1 - planOut;
    for (const t of h.mats.tints) t.opacity = roomsIn * 0.4 * (1 - planOut);
    for (const g of h.mats.grid) g.opacity = 0.07 * (1 - seg(p, [0.22, 0.34]));
    h.planLayer.visible = planOut < 1;

    const labelAlpha = roomsIn * (1 - clamp01(planOut * 1.6));
    const els = labels.current ?? [];
    PLAN_LABELS.forEach((l, i) => {
      const el = els[i];
      if (!el) return;
      if (labelAlpha < 0.01) {
        if (el.style.visibility !== "hidden") el.style.visibility = "hidden";
        return;
      }
      tmp.label.set(l.at[0], 0.32, l.at[2]).project(camera);
      const x = (tmp.label.x * 0.5 + 0.5) * size.width;
      const y = (-tmp.label.y * 0.5 + 0.5) * size.height;
      el.style.visibility = "visible";
      el.style.opacity = String(labelAlpha);
      el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
    });

    /* Slab */
    const slabK = easeOut(seg(p, PHASES.slab));
    h.slab.scale.y = Math.max(tiny, slabK);
    h.slab.visible = slabK > 0;
    h.planLayer.position.y = slabK * 0.3;

    /* Walls, windows, roof, landscape */
    reveal(h.walls, seg(p, PHASES.walls), 0.4);
    reveal(h.windows, seg(p, PHASES.windows), 0.3);
    reveal(h.roof, seg(p, PHASES.roof), 0.35);
    reveal(h.land, seg(p, PHASES.land), 0.3);

    /* X-ray */
    const xray = seg(p, PHASES.xrayIn) * (1 - seg(p, PHASES.xrayOut));
    const xe = easeInOut(xray);
    const wantTransparent = xe > 0.002;
    for (const m of h.mats.arch) {
      if (m.transparent !== wantTransparent) {
        m.transparent = wantTransparent;
        m.depthWrite = !wantTransparent;
        m.needsUpdate = true;
      }
      m.opacity = 1 - xe * 0.9;
    }
    h.mats.edges.opacity = xe * 0.55;
    h.mats.glass.opacity = 0.55 * (1 - xe * 0.8);

    /* Systems */
    reveal(h.structure, seg(p, PHASES.structure), 0.25);
    reveal(h.fixtures, seg(p, PHASES.plumbing), 0.4);
    const pk = seg(p, PHASES.plumbing);
    h.plumbing.forEach((g, i) => growTo(g, clamp01((pk - i * 0.06) / 0.5)));
    const ek = seg(p, PHASES.electrical);
    h.electrical.forEach((g, i) => growTo(g, clamp01((ek - i * 0.05) / 0.55)));
    reveal(h.electricalBits, ek, 0.3);
    const hk = seg(p, PHASES.hvac);
    h.hvac.forEach((g, i) => growTo(g, clamp01((hk - i * 0.08) / 0.55)));
    reveal(h.hvacBits, hk, 0.3);
    for (const m of h.mats.systems) m.emissiveIntensity = 0.12 + xe * 0.45;

    /* Rule-check sweep */
    const sk = seg(p, PHASES.scan);
    h.scan.visible = sk > 0 && sk < 1;
    h.scan.position.y = 0.2 + easeInOut(sk) * 7.5;
    h.mats.scan.opacity = Math.sin(sk * Math.PI) * 0.55;

    /* Dusk */
    const dusk = easeInOut(seg(p, PHASES.dusk));
    tmp.bg.copy(PAPER).lerp(DUSK, dusk);
    (scene.background as THREE.Color).copy(tmp.bg);
    scene.fog?.color.copy(tmp.bg);
    h.mats.ground.opacity = 0.26 * (1 - dusk * 0.7);
    h.mats.glass.emissiveIntensity = dusk * 1.6;
    h.mats.glass.color.set("#9DB3BD").lerp(new THREE.Color("#FFD29A"), dusk);
    h.mats.light.emissiveIntensity = 0.4 + dusk * 3;
    const flicker = 0.85 + Math.sin(state.clock.elapsedTime * 13) * 0.08 + Math.sin(state.clock.elapsedTime * 7.3) * 0.07;
    h.mats.ember.emissiveIntensity = dusk * 3 * flicker;
    h.emberLight.intensity = dusk * 6 * flicker;
    h.mats.spill.opacity = dusk * 0.75;

    if (sun.current && hemi.current) {
      const intensity = sunAt(p, tmp.dir, tmp.sunColor);
      sun.current.position.set(CENTER[0], 0, CENTER[2]).add(tmp.dir);
      sun.current.color.copy(tmp.sunColor);
      sun.current.intensity = intensity * (1 - dusk * 0.6);
      hemi.current.intensity = 1.25 - dusk * 0.85;
      hemi.current.color.set("#FFF7EE").lerp(new THREE.Color("#50627A"), dusk);
    }
  });

  return (
    <>
      <hemisphereLight ref={hemi} args={["#FFF7EE", "#D8CFC2", 1.25]} />
      <directionalLight
        ref={sun}
        castShadow
        intensity={2.6}
        position={[12, 22, 12]}
        shadow-mapSize={compact ? [1024, 1024] : [2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        shadow-radius={5}
      >
        <orthographicCamera attach="shadow-camera" args={[-18, 18, 18, -18, 1, 80]} />
      </directionalLight>
      <Environment resolution={128} frames={1}>
        <Lightformer intensity={1.6} position={[0, 6, 8]} scale={[14, 5, 1]} color="#FFF4E6" />
        <Lightformer intensity={0.8} position={[-10, 4, -4]} rotation-y={Math.PI / 2} scale={[10, 4, 1]} color="#FFD7B0" />
        <Lightformer intensity={0.6} position={[10, 3, -6]} rotation-y={-Math.PI / 2} scale={[10, 4, 1]} color="#DDE6EA" />
      </Environment>

      <primitive object={house.root} />

    </>
  );
}
