"use client";

/**
 * How the 3D view looks: a sky that lights the house, soft contact shading
 * where surfaces meet, and a photographic finish — inside the orbit budget
 * (120 frames a second on a laptop GPU). A GPU that cannot keep up steps the
 * finish down rather than dropping frames.
 */

import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import {
  BackSide,
  CanvasTexture,
  Color,
  HalfFloatType,
  Mesh,
  NeutralToneMapping,
  PMREMGenerator,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Camera,
  type WebGLRenderer,
} from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { EffectComposer, N8AO, ToneMapping } from "@react-three/postprocessing";
import { KeepRendererSize } from "@/lib/keep-renderer-size";
import { ToneMappingMode } from "postprocessing";
import { configureAmbientPass } from "@/explore/render/ao-lifecycle";
import { FINISH_TIERS, FRAME_GPU_BUDGET_MS, FRAME_GPU_ROOM_MS, FRAME_SAMPLES, FRAME_WARMUP, MAX_TIER_CHANGES, PLAIN_TIER, isSoftwareRenderer, nextFinishTier, type FinishTier } from "@hearth/look";
export { FRAME_GPU_BUDGET_MS, FRAME_GPU_ROOM_MS, MAX_TIER_CHANGES, nextFinishTier, type FinishTier };

/**
 * Where the sun stands, seen from the house: about 38° up, over the left
 * shoulder of the opening view (which looks from +x, +z). The facade facing
 * that view takes the sun, the side facing right falls into shade, and the
 * shadow lands on the lawn where the view can see it.
 */
export const SUN_DIRECTION: readonly [number, number, number] = (() => {
  const v = new Vector3(-0.45, 0.62, 0.64).normalize();
  return [v.x, v.y, v.z] as const;
})();

/** How much of the sky's light the flat two-colour stand-in carries, next to the baked sky it replaces. */
const SOFTWARE_SKY_GAIN = 1.6;

/** The view's tone curve; materials use it too when nothing is layered on top. */
export const VIEW_TONE_MAPPING = NeutralToneMapping;

export interface SkyColors {
  zenith: string;
  horizon: string;
  /** Below the horizon: what the ground throws back up. */
  ground: string;
  sun: string;
  /** How much of a warm halo stands around the sun. */
  glow: number;
}

const SKY_VERTEX = /* glsl */ `
varying vec3 vDirection;
void main() {
  vDirection = position;
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  // On the far plane: the sky is behind everything, whatever its radius.
  gl_Position = clip.xyww;
}
`;

const SKY_FRAGMENT = /* glsl */ `
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 ground;
uniform vec3 sunDirection;
uniform vec3 sunColor;
uniform float glow;
varying vec3 vDirection;
void main() {
  vec3 d = normalize(vDirection);
  float up = d.y;
  vec3 sky = mix(horizon, zenith, pow(clamp(up, 0.0, 1.0), 0.5));
  vec3 below = mix(horizon, ground, smoothstep(0.0, 0.3, -up));
  vec3 color = mix(below, sky, smoothstep(-0.02, 0.02, up));
  float sun = max(dot(d, sunDirection), 0.0);
  color += sunColor * glow * (0.55 * pow(sun, 32.0) + 0.2 * pow(sun, 4.0)) * smoothstep(-0.1, 0.1, up);
  gl_FragColor = vec4(color, 1.0);
}
`;

function skyMaterial(colors: SkyColors): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    uniforms: {
      zenith: { value: new Color(colors.zenith) },
      horizon: { value: new Color(colors.horizon) },
      ground: { value: new Color(colors.ground) },
      sunDirection: { value: new Vector3(...SUN_DIRECTION) },
      sunColor: { value: new Color(colors.sun) },
      glow: { value: colors.glow },
    },
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
}

/**
 * Lights the house with its sky: soft light from above, cooler light into the
 * shade, the lawn's bounce from below, and the sky mirrored in the glass.
 * Baked once per palette, so it costs one lookup per pixel while orbiting.
 */
export function SkyLight({ colors, intensity }: { colors: SkyColors; intensity: number }) {
  const gl = useThree((s) => s.gl);
  const get = useThree((s) => s.get);
  const invalidate = useThree((s) => s.invalidate);
  const { zenith, horizon, ground, sun, glow } = colors;
  // Sampling a baked sky per pixel is most of what drawing costs without a GPU:
  // there the sky is a plain two-colour light instead.
  const software = useMemo(() => isSoftwareRenderer(gl), [gl]);
  useLayoutEffect(() => {
    if (software) return;
    const pmrem = new PMREMGenerator(gl);
    const material = skyMaterial({ zenith, horizon, ground, sun, glow });
    const geometry = new SphereGeometry(1, 48, 24);
    const sky = new Scene();
    sky.add(new Mesh(geometry, material));
    const target = pmrem.fromScene(sky, 0.02, 0.1, 10);
    pmrem.dispose();
    geometry.dispose();
    material.dispose();
    const { scene } = get();
    scene.environment = target.texture;
    invalidate();
    return () => {
      if (scene.environment === target.texture) scene.environment = null;
      target.dispose();
    };
  }, [gl, get, invalidate, zenith, horizon, ground, sun, glow, software]);
  useLayoutEffect(() => {
    get().scene.environmentIntensity = intensity;
    invalidate();
  }, [get, intensity, invalidate]);
  return software ? <hemisphereLight args={[zenith, ground, intensity * SOFTWARE_SKY_GAIN]} /> : null;
}

/** The sky behind the house, fixed to the world so the horizon stays level. */
export function SkyDome({ colors }: { colors: SkyColors }) {
  const { zenith, horizon, ground, sun, glow } = colors;
  const material = useMemo(() => skyMaterial({ zenith, horizon, ground, sun, glow }), [zenith, horizon, ground, sun, glow]);
  const geometry = useMemo(() => new SphereGeometry(1, 48, 24), []);
  const get = useThree((s) => s.get);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useLayoutEffect(() => {
    const { scene } = get();
    const previous = scene.background;
    scene.background = null;
    invalidate();
    return () => {
      scene.background = previous;
    };
  }, [get, invalidate]);
  return (
    <mesh
      geometry={geometry}
      material={material}
      renderOrder={-1000}
      frustumCulled={false}
      raycast={noRaycast}
      matrixAutoUpdate={false}
      onBeforeRender={followCamera}
    />
  );
}

function noRaycast() {}

/** The dome stays centred on the camera, so every direction reads the same sky. */
function followCamera(this: Mesh, _gl: WebGLRenderer, _scene: Scene, camera: Camera) {
  camera.getWorldPosition(this.position);
  this.updateMatrix();
  this.matrixWorld.copy(this.matrix);
}

/** Metres of lawn one tile of mown-grass mottling covers. */
export const LAWN_TILE_M = 9;
const LAWN_TEXELS = 256;

/** Tileable value noise: a lattice that wraps, smoothly interpolated. */
function wrappedNoise(size: number, cells: number, seed: number): Float32Array {
  const lattice = new Float32Array(cells * cells);
  let state = seed >>> 0;
  for (let i = 0; i < lattice.length; i++) {
    // Small LCG: deterministic, so every visit shows the same lawn.
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    lattice[i] = state / 4294967296;
  }
  const out = new Float32Array(size * size);
  const step = cells / size;
  for (let y = 0; y < size; y++) {
    const fy = y * step;
    const y0 = Math.floor(fy) % cells;
    const y1 = (y0 + 1) % cells;
    const ty = fy - Math.floor(fy);
    const sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < size; x++) {
      const fx = x * step;
      const x0 = Math.floor(fx) % cells;
      const x1 = (x0 + 1) % cells;
      const tx = fx - Math.floor(fx);
      const sx = tx * tx * (3 - 2 * tx);
      const a = lattice[y0 * cells + x0] + (lattice[y0 * cells + x1] - lattice[y0 * cells + x0]) * sx;
      const b = lattice[y1 * cells + x0] + (lattice[y1 * cells + x1] - lattice[y1 * cells + x0]) * sx;
      out[y * size + x] = a + (b - a) * sy;
    }
  }
  return out;
}

let lawnTexture: CanvasTexture | null = null;

/**
 * Mottling for the lawn: near-white, so the palette's grass colour still
 * decides the hue, with clumps and fine blades a few percent lighter or darker.
 * Shared and built once; it tiles every few metres and fades into the haze.
 */
export function sharedLawnTexture(): CanvasTexture | null {
  if (lawnTexture) return lawnTexture;
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = LAWN_TEXELS;
  canvas.height = LAWN_TEXELS;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const clumps = wrappedNoise(LAWN_TEXELS, 6, 7);
  const tufts = wrappedNoise(LAWN_TEXELS, 24, 19);
  const blades = wrappedNoise(LAWN_TEXELS, 96, 41);
  const image = ctx.createImageData(LAWN_TEXELS, LAWN_TEXELS);
  for (let i = 0; i < clumps.length; i++) {
    const shade = 0.5 * clumps[i] + 0.3 * tufts[i] + 0.2 * blades[i];
    // 0.92 – 1.0 brightness; drier clumps lean a touch warmer.
    const v = 0.92 + 0.08 * shade;
    const warm = (clumps[i] - 0.5) * 0.03;
    image.data[i * 4] = Math.round(255 * Math.min(1, v + warm));
    image.data[i * 4 + 1] = Math.round(255 * v);
    image.data[i * 4 + 2] = Math.round(255 * Math.max(0, v - warm));
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  lawnTexture = texture;
  return texture;
}

/** The finish this page settled on; a remount starts there rather than measuring again. */
const settled = { tier: 0 as FinishTier, changes: 0 };

/** Lets a bench time frames itself (one GPU timer may run at once) and pin a tier. */
export const finishControl: {
  paused: boolean;
  setTier: ((tier: number) => void) | null;
  /** The contact-shading pass, for tuning by eye in development. */
  ambient: unknown;
} = {
  paused: false,
  setTier: null,
  ambient: null,
};

function holdAmbientPass(pass: unknown) {
  configureAmbientPass(pass);
  if (process.env.NODE_ENV !== "production") finishControl.ambient = pass;
}

interface TimerQueryExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

/**
 * Times drawn frames on the GPU, where the browser allows it. Results land a
 * frame or two later; every `FRAME_SAMPLES` frames it hands back the median.
 */
class GpuFrameTimer {
  private pending: WebGLQuery[] = [];
  private open: WebGLQuery | null = null;
  private samples: number[] = [];
  private skipped = 0;

  constructor(private readonly ctx: WebGL2RenderingContext, private readonly ext: TimerQueryExt) {}

  begin(): void {
    if (this.open || this.pending.length > 4) return;
    const query = this.ctx.createQuery();
    if (!query) return;
    this.ctx.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.open = query;
  }

  end(): void {
    if (!this.open) return;
    this.ctx.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.open);
    this.open = null;
  }

  /** The median GPU milliseconds of the last window, once one is complete. */
  poll(): number | null {
    const { ctx } = this;
    while (this.pending.length > 0) {
      const query = this.pending[0];
      if (!ctx.getQueryParameter(query, ctx.QUERY_RESULT_AVAILABLE)) break;
      const ns = ctx.getQueryParameter(query, ctx.QUERY_RESULT) as number;
      ctx.deleteQuery(query);
      this.pending.shift();
      // A disjoint frame (clock change, context switch) measured nothing useful.
      if (ctx.getParameter(this.ext.GPU_DISJOINT_EXT)) continue;
      if (this.skipped < FRAME_WARMUP) {
        this.skipped += 1;
        continue;
      }
      this.samples.push(ns / 1e6);
    }
    if (this.samples.length < FRAME_SAMPLES) return null;
    const sorted = this.samples.sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    this.samples = [];
    return median;
  }

  dispose(): void {
    if (this.open) {
      this.ctx.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.ctx.deleteQuery(this.open);
      this.open = null;
    }
    for (const query of this.pending) this.ctx.deleteQuery(query);
    this.pending = [];
  }
}

/** A fresh timer per mount; null where the browser does not time the GPU. */
function useGpuFrameTimer(): GpuFrameTimer | null {
  const gl = useThree((s) => s.gl);
  const timer = useMemo(() => {
    const ctx = gl.getContext();
    if (typeof WebGL2RenderingContext === "undefined" || !(ctx instanceof WebGL2RenderingContext)) return null;
    const ext = ctx.getExtension("EXT_disjoint_timer_query_webgl2") as TimerQueryExt | null;
    return ext ? new GpuFrameTimer(ctx, ext) : null;
  }, [gl]);
  // Queries are made lazily per frame; whatever is in flight goes with the mount.
  useEffect(() => () => timer?.dispose(), [timer]);
  return timer;
}

/** Times the composer's frames: it draws between these two hooks. */
function TimedFinish({ onWindow }: { onWindow: (medianGpuMs: number) => void }) {
  const timer = useGpuFrameTimer();
  useFrame(() => {
    if (!finishControl.paused) timer?.begin();
  }, 0.5);
  useFrame(() => {
    if (!timer) return;
    timer.end();
    const median = timer.poll();
    if (median != null) onWindow(median);
  }, 2);
  return null;
}

/**
 * Draws the plain tier itself so its frames can be timed too, and the finish
 * can come back once there is room. Mounted only where the GPU can be timed;
 * elsewhere the canvas draws as usual.
 */
function TimedPlainFrame({ onWindow }: { onWindow: (medianGpuMs: number) => void }) {
  const timer = useGpuFrameTimer();
  useFrame(({ gl, scene, camera }) => {
    const timing = timer != null && !finishControl.paused;
    if (timing) timer.begin();
    gl.render(scene, camera);
    if (!timer) return;
    timer.end();
    const median = timer.poll();
    if (median != null) onWindow(median);
  }, 1);
  return null;
}

function canTimeGpu(gl: WebGLRenderer): boolean {
  const ctx = gl.getContext();
  if (typeof WebGL2RenderingContext === "undefined" || !(ctx instanceof WebGL2RenderingContext)) return false;
  return ctx.getExtension("EXT_disjoint_timer_query_webgl2") != null;
}

/**
 * Contact shading and the tone curve over the drawn scene. Takes over drawing
 * the frame; on the plain tier the scene draws straight to the screen.
 */
export function ViewFinish({ aoRadius, aoIntensity }: { aoRadius: number; aoIntensity: number }) {
  const gl = useThree((s) => s.gl);
  const get = useThree((s) => s.get);
  const invalidate = useThree((s) => s.invalidate);
  // Software drawing cannot time the GPU, and cannot afford the finish: it starts plain.
  const [tier, setTier] = useState<FinishTier>(() => (isSoftwareRenderer(gl) ? PLAIN_TIER : settled.tier));
  const timed = useMemo(() => canTimeGpu(gl), [gl]);
  useLayoutEffect(() => {
    get().gl.toneMapping = VIEW_TONE_MAPPING;
    invalidate();
  }, [get, invalidate]);
  useEffect(() => {
    const pin = (next: number) => {
      const clamped = Math.max(0, Math.min(PLAIN_TIER, Math.round(next))) as FinishTier;
      settled.tier = clamped;
      setTier(clamped);
      invalidate();
    };
    finishControl.setTier = pin;
    return () => {
      if (finishControl.setTier === pin) finishControl.setTier = null;
    };
  }, [invalidate]);
  const onWindow = (medianGpuMs: number) => {
    const next = nextFinishTier(tier, medianGpuMs, settled.changes);
    if (next === tier) return;
    settled.tier = next;
    settled.changes += 1;
    setTier(next);
    invalidate();
  };
  const settings = FINISH_TIERS[tier];
  if (!settings) return timed ? <TimedPlainFrame key="plain" onWindow={onWindow} /> : null;
  return (
    <>
      <KeepRendererSize />
      <TimedFinish key={`timer-${tier}`} onWindow={onWindow} />
      <EffectComposer key={`finish-${tier}`} multisampling={settings.multisampling} frameBufferType={HalfFloatType}>
        <N8AO
          ref={holdAmbientPass}
          halfRes
          aoRadius={aoRadius}
          intensity={aoIntensity}
          distanceFalloff={1}
          aoSamples={settings.aoSamples}
          denoiseSamples={settings.denoiseSamples}
          denoiseRadius={12}
        />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      </EffectComposer>
    </>
  );
}
