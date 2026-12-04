"use client";

import { useEffect, useLayoutEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import { BlendFunction, Effect, EffectAttribute } from "postprocessing";
import { Camera, Color, DepthTexture, DirectionalLight, Frustum, LessEqualCompare, Matrix3, Matrix4, Object3D, Scene, Sphere, Uniform, Vector2, Vector3, Vector4, type WebGLRenderer, type WebGLRenderTarget } from "three";
import type { ExploreQuality } from "../contracts";
import { useExploreStore } from "../store";
import { LOOK } from "./look";
import { skyFromTime, type SkySample } from "./sun";
import { pickShafts, shaftInverse, sunShafts, type SunShaft, type V3 } from "./sunbeam-volumes";

/** Every number that shapes the light. Quality only changes how many shafts and how finely they are sampled. */
export const BEAMS = {
  shafts: { smooth: 0, beautiful: 6 } as Record<ExploreQuality, number>,
  steps: { smooth: 0, beautiful: 28 } as Record<ExploreQuality, number>,
  /** Optical depth per metre of lit air. */
  density: 0.12,
  /** Scales the sun colour into scattered light. Tone mapping flattens added light, so this reads high. */
  strength: 4.2,
  /** The light thins with e-fold distance along the sun's path (m). */
  falloff: 4.5,
  /** Soft margin inside the aperture (m); it widens with distance. */
  edge: 0.09,
  edgeGrowth: 0.18,
  /** Share of the beam carried by drifting dust, 0 for smooth air. */
  dust: 0.6,
  /** Dust drifts this fast (m/s) while frames render. */
  drift: 0.03,
  /** How much brighter it is looking toward the sun than away from it. */
  forward: 0.5,
  /** Floating dust: grid spacing (m), share of cells holding a mote, mote radius (m) and brightness. */
  motes: { cell: 0.32, chance: 0.4, radius: 0.0075, gain: 1.2 },
  /** Shadow depth tolerance for air samples. */
  bias: 0.0003,
  /** Short beams (high sun) are boosted toward the light a six metre beam carries, up to this much. */
  shortBoost: 2.2,
  /** Light that has passed through dusty air runs a little warmer than the sun itself. */
  warmth: "#ffe9cf",
  /** Beams ease in over this much sun height (radians) after the sun clears the horizon. */
  riseAltitude: 0.14,
};

const FRAGMENT = /* glsl */ `
uniform int sbCount;
uniform mat3 sbInverse[SB_SHAFTS];
uniform vec3 sbOrigin[SB_SHAFTS];
uniform vec4 sbLimit[SB_SHAFTS];
uniform vec2 sbSize[SB_SHAFTS];
uniform vec3 sbEye;
uniform mat4 sbCameraWorld;
uniform mat4 sbProjectionInverse;
uniform mat4 sbShadowMatrix;
uniform sampler2DShadow sbShadowMap;
uniform vec3 sbTint;
uniform vec3 sbToSun;
uniform vec4 sbLook;
uniform vec4 sbShade;
uniform vec4 sbMote;
uniform vec3 sbWind;

float sbHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float sbNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(sbHash(i), sbHash(i + vec3(1, 0, 0)), f.x), mix(sbHash(i + vec3(0, 1, 0)), sbHash(i + vec3(1, 1, 0)), f.x), f.y);
  float b = mix(mix(sbHash(i + vec3(0, 0, 1)), sbHash(i + vec3(1, 0, 1)), f.x), mix(sbHash(i + vec3(0, 1, 1)), sbHash(i + vec3(1, 1, 1)), f.x), f.y);
  return mix(a, b, f.z);
}

float sbBeamWeight(vec3 q, vec2 size) {
  float s = max(q.z, 0.0);
  float margin = sbLook.z * (1.0 + s * sbLook.w);
  float edge = smoothstep(0.0, margin, min(min(q.x, 1.0 - q.x) * size.x, min(q.y, 1.0 - q.y) * size.y));
  return edge * smoothstep(0.0, 0.25, s) * exp(-s * sbLook.y);
}

bool sbSlab(float start, float rate, float lo, float hi, inout float t0, inout float t1) {
  if (abs(rate) < 1e-6) return start >= lo && start <= hi;
  float a = (lo - start) / rate;
  float b = (hi - start) / rate;
  t0 = max(t0, min(a, b));
  t1 = min(t1, max(a, b));
  return true;
}

float sbSunlit(vec3 p) {
  if (sbShade.y < 0.5) return 1.0;
  vec4 c = sbShadowMatrix * vec4(p, 1.0);
  vec3 s = c.xyz / c.w;
  if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0 || s.z > 1.0) return 0.0;
  return texture(sbShadowMap, vec3(s.xy, s.z - sbShade.x));
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  outputColor = inputColor;
  if (sbCount == 0) return;
  vec4 farPoint = sbProjectionInverse * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
  vec3 viewRay = farPoint.xyz / farPoint.w;
  vec3 rd = normalize(mat3(sbCameraWorld) * viewRay);
  float reach = getViewZ(depth) / normalize(viewRay).z;
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float optical = 0.0;
  float sparkle = 0.0;
  for (int i = 0; i < SB_SHAFTS; i++) {
    if (i >= sbCount) break;
    vec4 limit = sbLimit[i];
    mat3 inv = sbInverse[i];
    vec3 q0 = inv * (sbEye - sbOrigin[i]);
    vec3 q1 = inv * rd;
    float t0 = 0.0;
    float t1 = reach;
    if (!sbSlab(q0.x, q1.x, 0.0, 1.0, t0, t1) || !sbSlab(q0.y, q1.y, 0.0, 1.0, t0, t1) || !sbSlab(q0.z, q1.z, 0.0, limit.z, t0, t1) || !sbSlab(sbEye.y, rd.y, limit.x, limit.y, t0, t1)) continue;
    if (t1 <= t0) continue;
    float dt = (t1 - t0) / float(SB_STEPS);
    vec2 size = sbSize[i];
    float sum = 0.0;
    float pixel = sbProjectionInverse[1][1] * 2.0 / resolution.y;
    for (int k = 0; k < SB_STEPS; k++) {
      float t = t0 + (float(k) + jitter) * dt;
      vec3 p = sbEye + rd * t;
      vec3 q = inv * (p - sbOrigin[i]);
      float lit = sbSunlit(p);
      // Striations run along the light; slower wafts hang in the room's air.
      float streak = sbNoise(vec3(q.x * size.x * 5.5, q.y * size.y * 5.5, q.z * 0.5) + sbWind * 4.0);
      float waft = sbNoise(p * 1.3 + sbWind) * 0.7 + sbNoise(p * 3.1 - sbWind * 1.7) * 0.3;
      float density = mix(1.0, 0.1 + 1.8 * (streak * 0.55 + waft * 0.45), sbShade.z);
      sum += sbBeamWeight(q, size) * lit * density;
      // One dust mote per grid cell, counted by the sample whose stretch of the ray it falls in.
      vec3 cell = floor((p - sbWind) / sbMote.x);
      if (sbHash(cell + 7.3) < sbMote.y) {
        vec3 m = (cell + vec3(sbHash(cell + 1.7), sbHash(cell + 3.1), sbHash(cell + 5.3))) * sbMote.x + sbWind;
        float tm = dot(m - sbEye, rd);
        if (tm >= t0 + float(k) * dt && tm < t0 + float(k + 1) * dt) {
          float footprint = max(sbMote.z, tm * pixel * 0.7);
          float d = length(m - sbEye - rd * tm);
          float spot = exp(-d * d / (footprint * footprint)) * min(1.0, sbMote.z * sbMote.z / (footprint * footprint));
          if (spot > 0.02) {
            vec3 qm = inv * (m - sbOrigin[i]);
            sparkle += spot * sbBeamWeight(qm, size) * sbSunlit(m) * (0.35 + 0.65 * sbHash(cell + 9.1)) * limit.w;
          }
        }
      }
    }
    optical += sum * dt * limit.w;
  }
  float phase = 1.0 + sbShade.w * (dot(rd, sbToSun) * 1.4 - 0.2);
  outputColor.rgb = inputColor.rgb + sbTint * phase * (1.0 - exp(-optical * sbLook.x) + sparkle * sbMote.w);
}
`;

/** A beam's brightness grows with its length, so a short morning shaft gets a lift to sit with a long evening one. */
const beamGain = (length: number) => Math.min(BEAMS.shortBoost, Math.max(1, (1 - Math.exp(-6 / BEAMS.falloff)) / (1 - Math.exp(-Math.max(0.5, length) / BEAMS.falloff))));

const _frustum = new Frustum(), _sphere = new Sphere(), _view = new Matrix4();

/**
 * Light shafts as a depth-aware post effect. The window shafts bound where
 * light may hang in the air; the sun's own shadow map says where it really
 * reaches, so frames, furniture and walls carve the beams.
 */
export class SunbeamEffect extends Effect {
  private shafts: readonly SunShaft[] = [];
  private readonly picked: SunShaft[];
  private readonly away: number[];
  private readonly camera: Camera;
  private scene: Scene;
  private light: DirectionalLight | null = null;
  private lookups = 0;
  private enabled = false;
  private readonly fallbackShadow: DepthTexture;
  private readonly eye = new Vector3();
  private readonly eyeAt: V3 = [0, 0, 0];
  private readonly inverses = new WeakMap<SunShaft, number[]>();
  private readonly visible = (shaft: SunShaft) => {
    _sphere.center.set(shaft.centre[0], shaft.centre[1], shaft.centre[2]); _sphere.radius = shaft.radius;
    return _frustum.intersectsSphere(_sphere);
  };

  constructor(max: number, steps: number, scene: Scene, camera: Camera) {
    const u = <T,>(make: () => T) => Array.from({ length: max }, make);
    // A shadow sampler needs an uploaded comparison depth texture even when
    // no shafts are drawn, including a first visit after dark.
    const fallbackShadow = new DepthTexture(1, 1);
    fallbackShadow.compareFunction = LessEqualCompare;
    fallbackShadow.needsUpdate = true;
    super("SunbeamEffect", FRAGMENT, {
      blendFunction: BlendFunction.NORMAL,
      attributes: EffectAttribute.DEPTH,
      defines: new Map([["SB_SHAFTS", String(max)], ["SB_STEPS", String(steps)]]),
      uniforms: new Map<string, Uniform>([
        ["sbCount", new Uniform(0)],
        ["sbInverse", new Uniform(u(() => new Matrix3()))],
        ["sbOrigin", new Uniform(u(() => new Vector3()))],
        ["sbLimit", new Uniform(u(() => new Vector4()))],
        ["sbSize", new Uniform(u(() => new Vector2()))],
        ["sbEye", new Uniform(new Vector3())],
        ["sbCameraWorld", new Uniform(new Matrix4())],
        ["sbProjectionInverse", new Uniform(new Matrix4())],
        ["sbShadowMatrix", new Uniform(new Matrix4())],
        ["sbShadowMap", new Uniform(fallbackShadow)],
        ["sbTint", new Uniform(new Color())],
        ["sbToSun", new Uniform(new Vector3(0, 1, 0))],
        ["sbLook", new Uniform(new Vector4(BEAMS.density, BEAMS.falloff === 0 ? 0 : 1 / BEAMS.falloff, BEAMS.edge, BEAMS.edgeGrowth))],
        ["sbShade", new Uniform(new Vector4(BEAMS.bias, 0, BEAMS.dust, BEAMS.forward))],
        ["sbMote", new Uniform(new Vector4(BEAMS.motes.cell, BEAMS.motes.chance, BEAMS.motes.radius, BEAMS.motes.gain))],
        ["sbWind", new Uniform(new Vector3())],
      ]),
    });
    this.scene = scene; this.camera = camera;
    this.fallbackShadow = fallbackShadow;
    this.picked = new Array<SunShaft>(max); this.away = new Array<number>(max).fill(0);
  }

  /** Called when the house or the hour changes; `tint` is linear sun colour times strength. */
  setLight(shafts: readonly SunShaft[], tint: Color, toSun: V3): void {
    this.shafts = shafts;
    this.enabled = shafts.length > 0;
    for (const shaft of shafts) this.inverses.set(shaft, shaftInverse(shaft));
    (this.uniforms.get("sbTint")!.value as Color).copy(tint);
    (this.uniforms.get("sbToSun")!.value as Vector3).set(toSun[0], toSun[1], toSun[2]);
  }

  private findLight(): DirectionalLight | null {
    const light = this.light;
    if (light?.parent && light.shadow.map?.depthTexture) return light;
    this.light = null;
    if ((this.lookups++ & 15) !== 0) return null;
    const found: { light: DirectionalLight | null } = { light: null };
    this.scene.traverse((object: Object3D) => { if (!found.light && (object as DirectionalLight).isDirectionalLight && object.castShadow) found.light = object as DirectionalLight; });
    this.light = found.light;
    return this.light?.shadow.map?.depthTexture ? this.light : null;
  }

  override update(_renderer: WebGLRenderer, _input: WebGLRenderTarget, deltaTime: number): void {
    const u = this.uniforms;
    const camera = this.camera;
    const light = this.findLight();
    u.get("sbShadowMap")!.value = light?.shadow.map?.depthTexture ?? this.fallbackShadow;
    (u.get("sbShade")!.value as Vector4).y = light ? 1 : 0;
    if (!this.enabled) { u.get("sbCount")!.value = 0; return; }
    camera.getWorldPosition(this.eye);
    _view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_view);
    this.eyeAt[0] = this.eye.x; this.eyeAt[1] = this.eye.y; this.eyeAt[2] = this.eye.z;
    const count = pickShafts(this.shafts, this.eyeAt, this.picked, this.away, this.visible);
    u.get("sbCount")!.value = count;
    if (count === 0) return;
    const inverse = u.get("sbInverse")!.value as Matrix3[], origin = u.get("sbOrigin")!.value as Vector3[];
    const limit = u.get("sbLimit")!.value as Vector4[], size = u.get("sbSize")!.value as Vector2[];
    for (let i = 0; i < count; i += 1) {
      const shaft = this.picked[i]!;
      const m = this.inverses.get(shaft)!;
      for (let j = 0; j < 9; j += 1) inverse[i]!.elements[j] = m[j]!;
      origin[i]!.set(shaft.origin[0], shaft.origin[1], shaft.origin[2]);
      limit[i]!.set(shaft.floorY, shaft.ceilingY, shaft.length, shaft.facing * beamGain(shaft.length));
      size[i]!.set(Math.hypot(shaft.u[0], shaft.u[1], shaft.u[2]), Math.hypot(shaft.v[0], shaft.v[1], shaft.v[2]));
    }
    (u.get("sbEye")!.value as Vector3).copy(this.eye);
    (u.get("sbCameraWorld")!.value as Matrix4).copy(camera.matrixWorld);
    (u.get("sbProjectionInverse")!.value as Matrix4).copy(camera.projectionMatrixInverse);
    (u.get("sbShade")!.value as Vector4).y = light ? 1 : 0;
    if (light) {
      (u.get("sbShadowMatrix")!.value as Matrix4).copy(light.shadow.matrix);
      u.get("sbShadowMap")!.value = light.shadow.map!.depthTexture;
    }
    (u.get("sbWind")!.value as Vector3).x += deltaTime * BEAMS.drift;
  }

  override dispose(): void {
    this.shafts = []; this.light = null;
    // Effect disposes texture properties, including our fallback shadow.
    super.dispose();
  }
}

const _tint = new Color(), _warm = new Color();

/** Sunlight shafts through the windows, drawn inside the post-processing chain in HDR before bloom and tone mapping. */
export function ExploreSunbeams({ quality, northDeg }: { quality: ExploreQuality; northDeg: number }) {
  const hours = useExploreStore((state) => state.timeOfDay);
  const xray = useExploreStore((state) => state.xray.on);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const max = BEAMS.shafts[quality];
  const steps = BEAMS.steps[quality];
  const effect = useMemo(() => max > 0 ? new SunbeamEffect(max, steps, scene, camera) : null, [max, steps, scene, camera]);
  const sky = useMemo<SkySample>(() => skyFromTime(hours, northDeg), [hours, northDeg]);
  // the light is the building's: the one the visit shows (set with the visit, so a beam never waits on a building made a moment late)
  const visit = useExploreStore((s) => s.shownVisit);
  const shafts = useMemo(() => effect && !xray && visit ? sunShafts(visit, sky) : [], [effect, xray, visit, sky]);
  useLayoutEffect(() => {
    if (!effect) return;
    const rise = Math.min(1, Math.max(0, (sky.altitude - 0.035) / BEAMS.riseAltitude));
    _tint.set(sky.sunColor).multiply(_warm.set(BEAMS.warmth)).multiplyScalar(BEAMS.strength * Math.min(1.2, sky.sunLux / LOOK.sun.dayLux) * rise * rise * (3 - 2 * rise));
    effect.setLight(shafts, _tint, sky.direction);
    invalidate();
  }, [effect, shafts, sky, invalidate]);
  useEffect(() => () => effect?.dispose(), [effect]);
  return effect ? <primitive object={effect} dispose={null} /> : null;
}
