"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { AdditiveBlending, Color, Group, ShaderMaterial, Vector3 } from "three";
import type { ExploreQuality } from "../contracts";
import { useExploreStore } from "../store";
import { skyFromTime } from "./sun";

const DEG = Math.PI / 180;
/** Inside the 4000 m camera far plane, far beyond the house, so the sky reads as infinitely distant. */
export const SKY_RADIUS = 1000;
const MOON_RADIUS = 900;
const STAR_COUNT: Record<ExploreQuality, number> = { smooth: 1200, beautiful: 3000 };
const STAR_SEED = 20260;
/** Power-law brightness: most stars sit near the faint end. Linear HDR; bloom only catches values above 2. */
const STAR_FAINT = 0.3;
const STAR_BRIGHT = 2.5;
const STAR_POWER = 5;
const BAND_SHARE = 0.35;
const BAND_WIDTH = 0.1;
const BAND_DIM = 0.7;
const BAND_NORMAL = new Vector3(0.35, 0.8, -0.45).normalize();
const BAND_U = new Vector3().crossVectors(BAND_NORMAL, new Vector3(0, 0, 1)).normalize();
const BAND_V = new Vector3().crossVectors(BAND_NORMAL, BAND_U);
const TINT_WARM = new Color("#ffcf9a");
const TINT_WHITE = new Color("#fff7ef");
const TINT_COOL = new Color("#b8d0ff");
const MOON_AZIMUTH_DEG = 135;
const MOON_ALTITUDE_DEG = 35;
const MOON_DIAMETER_DEG = 2;
/** Quad width in moon diameters, leaving room for the halo. */
const MOON_HALO = 3;
const MOON_SIZE = 2 * MOON_RADIUS * Math.tan((MOON_DIAMETER_DEG * DEG) / 2) * MOON_HALO;
const MOON_BRIGHTNESS = 5;
const MOON_TINT = new Color("#fff1d8");
/** Stars and moon are fully on at or below NIGHT_FULL daylight and gone at or above NIGHT_GONE. */
const NIGHT_FULL = 0.02;
const NIGHT_GONE = 0.25;

const STAR_VERT = `
attribute float aSize;
attribute float aBright;
attribute vec3 aTint;
uniform float uFade;
uniform float uPixel;
varying vec3 vTint;
varying float vAlpha;
void main() {
  vTint = aTint;
  vAlpha = aBright * uFade;
  gl_PointSize = aSize * uPixel;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const STAR_FRAG = `
varying vec3 vTint;
varying float vAlpha;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  gl_FragColor = vec4(vTint, vAlpha * (1.0 - 0.5 * r2));
}`;

/** The quad is placed in view space around the moon's centre, so it always faces the camera. */
const MOON_VERT = `
uniform float uSize;
varying vec2 vUv;
void main() {
  vUv = position.xy * 2.0;
  vec4 center = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  center.xy += position.xy * uSize;
  gl_Position = projectionMatrix * center;
}`;

const MOON_FRAG = `
uniform float uFade;
uniform float uBright;
uniform vec3 uTint;
varying vec2 vUv;
void main() {
  float r = length(vUv);
  float rim = ${(1 / MOON_HALO).toFixed(6)};
  float disc = 1.0 - smoothstep(rim * 0.94, rim, r);
  float beyond = max(r - rim, 0.0);
  float halo = 0.4 * exp(-beyond * 16.0) + 0.08 * exp(-beyond * 5.0);
  float a = clamp(disc + halo * (1.0 - disc), 0.0, 1.0);
  gl_FragColor = vec4(uTint * uBright * uFade, a);
}`;

export interface StarField {
  position: Float32Array;
  tint: Float32Array;
  brightness: Float32Array;
  size: Float32Array;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function starTint(t: number, out: Color): Color {
  return t < 0.5 ? out.copy(TINT_WARM).lerp(TINT_WHITE, t * 2) : out.copy(TINT_WHITE).lerp(TINT_COOL, (t - 0.5) * 2);
}

/** Seeded star placement, so every visit to the house sees the same sky. */
export function buildStarField(count: number, seed = STAR_SEED): StarField {
  const rand = mulberry32(seed);
  const position = new Float32Array(count * 3);
  const tint = new Float32Array(count * 3);
  const brightness = new Float32Array(count);
  const size = new Float32Array(count);
  const tintColor = new Color();
  for (let i = 0; i < count; i += 1) {
    const inBand = rand() < BAND_SHARE;
    let x: number, y: number, z: number;
    if (inBand) {
      const angle = rand() * Math.PI * 2;
      const offset = (rand() + rand() + rand() - 1.5) * 2 * BAND_WIDTH;
      const c = Math.cos(angle), s = Math.sin(angle);
      x = c * BAND_U.x + s * BAND_V.x + offset * BAND_NORMAL.x;
      y = c * BAND_U.y + s * BAND_V.y + offset * BAND_NORMAL.y;
      z = c * BAND_U.z + s * BAND_V.z + offset * BAND_NORMAL.z;
    } else {
      const cosPolar = rand() * 2 - 1;
      const sinPolar = Math.sqrt(1 - cosPolar * cosPolar);
      const azimuth = rand() * Math.PI * 2;
      x = sinPolar * Math.cos(azimuth); y = cosPolar; z = sinPolar * Math.sin(azimuth);
    }
    // Fold the lower half up so every star sits above the ground plane.
    if (y < 0) y = -y;
    const len = Math.hypot(x, y, z) || 1;
    position[i * 3] = (x / len) * SKY_RADIUS;
    position[i * 3 + 1] = (y / len) * SKY_RADIUS;
    position[i * 3 + 2] = (z / len) * SKY_RADIUS;
    const power = Math.pow(rand(), STAR_POWER) * (inBand ? BAND_DIM : 1);
    brightness[i] = STAR_FAINT + (STAR_BRIGHT - STAR_FAINT) * power;
    starTint(rand(), tintColor);
    tint[i * 3] = tintColor.r; tint[i * 3 + 1] = tintColor.g; tint[i * 3 + 2] = tintColor.b;
    size[i] = 1 + 2 * Math.pow(rand(), 8);
  }
  return { position, tint, brightness, size };
}

/** 0 while the sun is up, 1 once the sky is dark. Same curve for stars and moon. */
export function nightFade(daylight: number): number {
  const t = Math.min(1, Math.max(0, (daylight - NIGHT_GONE) / (NIGHT_FULL - NIGHT_GONE)));
  return t * t * (3 - 2 * t);
}

/** Unit vector toward the moon, on the same compass convention as the sun, turned by `northDeg`. */
export function moonDirection(northDeg: number): [number, number, number] {
  const az = MOON_AZIMUTH_DEG * DEG;
  const alt = MOON_ALTITUDE_DEG * DEG;
  const localX = Math.sin(az), localZ = -Math.cos(az);
  const north = northDeg * DEG;
  const cosN = Math.cos(north), sinN = Math.sin(north);
  const hx = localX * cosN - localZ * sinN;
  const hz = localX * sinN + localZ * cosN;
  const horiz = Math.cos(alt);
  return [hx * horiz, Math.sin(alt), hz * horiz];
}

/** Stars and the moon once the sun is down. Mounted inside `ExploreLighting`. */
export function ExploreNightSky({ quality, northDeg }: { quality: ExploreQuality; northDeg: number }) {
  const hours = useExploreStore((state) => state.timeOfDay);
  const fade = useMemo(() => nightFade(skyFromTime(hours, northDeg).daylight), [hours, northDeg]);
  const camera = useThree((state) => state.camera);
  const dpr = useThree((state) => state.viewport.dpr);
  const invalidate = useThree((state) => state.invalidate);
  const field = useMemo(() => buildStarField(STAR_COUNT[quality]), [quality]);
  const moonPosition = useMemo(
    () => moonDirection(northDeg).map((v) => v * MOON_RADIUS) as [number, number, number],
    [northDeg],
  );
  const [starUniforms] = useState(() => ({ uFade: { value: 0 }, uPixel: { value: 1 } }));
  const [moonUniforms] = useState(() => ({
    uFade: { value: 0 },
    uSize: { value: MOON_SIZE },
    uBright: { value: MOON_BRIGHTNESS },
    uTint: { value: MOON_TINT },
  }));
  const root = useRef<Group>(null);
  const starMaterial = useRef<ShaderMaterial>(null);
  const moonMaterial = useRef<ShaderMaterial>(null);
  useLayoutEffect(() => {
    const stars = starMaterial.current;
    const moon = moonMaterial.current;
    if (stars) {
      stars.uniforms.uFade!.value = fade;
      stars.uniforms.uPixel!.value = dpr;
    }
    if (moon) moon.uniforms.uFade!.value = fade;
    invalidate();
  }, [dpr, fade, invalidate]);
  useFrame(() => { root.current?.position.copy(camera.position); });
  return (
    <group ref={root} visible={fade > 0}>
      <points renderOrder={-999} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[field.position, 3]} />
          <bufferAttribute attach="attributes-aTint" args={[field.tint, 3]} />
          <bufferAttribute attach="attributes-aBright" args={[field.brightness, 1]} />
          <bufferAttribute attach="attributes-aSize" args={[field.size, 1]} />
        </bufferGeometry>
        <shaderMaterial
          ref={starMaterial}
          vertexShader={STAR_VERT}
          fragmentShader={STAR_FRAG}
          uniforms={starUniforms}
          transparent
          blending={AdditiveBlending}
          depthWrite={false}
          fog={false}
        />
      </points>
      <mesh renderOrder={-998} position={moonPosition} frustumCulled={false}>
        <planeGeometry args={[1, 1]} />
        <shaderMaterial
          ref={moonMaterial}
          vertexShader={MOON_VERT}
          fragmentShader={MOON_FRAG}
          uniforms={moonUniforms}
          transparent
          blending={AdditiveBlending}
          depthWrite={false}
          fog={false}
        />
      </mesh>
    </group>
  );
}
