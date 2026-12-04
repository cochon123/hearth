"use client";

import type { ExploreInteractions } from "./interactions";

import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { Color, DirectionalLight, Group, PointLight, type Mesh, type ShaderMaterial } from "three";
import type { ExploreQuality } from "../contracts";
import { useExploreStore } from "../store";
import type { HouseBounds } from "./prepare";
import { assignLightPool } from "./lights";
import { LOOK, maxLamps, shadowMapSize } from "./look";
import { lampStrength, skyFromTime } from "./sun";
import type { RenderLight } from "./window-light";
import { ExploreNightSky, moonDirection, nightFade } from "./night-sky";
import { createSkyScene, probeSize, ProbeField } from "./probes";
import { CULLED_LAYER } from "./scene-assembly";

/** The same local sky lights the PBR materials and the horizon, with no remote assets. */
export const ExploreLighting = memo(function ExploreLighting({ bounds, northDeg, quality, revision, onProbes }: { bounds: HouseBounds; northDeg: number; quality: ExploreQuality; revision: number; onProbes?: (field: ProbeField | null) => void }) {
  const hours = useExploreStore((state) => state.timeOfDay);
  const sky = useMemo(() => skyFromTime(hours, northDeg), [hours, northDeg]);
  const get = useThree((state) => state.get);
  const invalidate = useThree((state) => state.invalidate);
  const sun = useRef<DirectionalLight>(null);
  const [domes, setDomes] = useState<{ world: Sky; environment: Sky } | null>(null);
  const [field, setField] = useState<ProbeField | null>(null);
  useEffect(() => {
    // The current three sky emits linear radiance. drei's bundled legacy sky
    // applies an extra gamma curve and shares one material across both scenes.
    // The sun disc is capped so half-float light captures never overflow.
    const world = new Sky(), environment = new Sky();
    for (const dome of [world, environment]) {
      dome.material.uniforms.exploreRadiance = { value: LOOK.sky.radiance };
      dome.material.uniforms.cloudCoverage!.value = LOOK.sky.clouds;
      dome.material.fragmentShader = `uniform float exploreRadiance;\n${dome.material.fragmentShader}`.replace("vec4( texColor, 1.0 )", "vec4( min( texColor * exploreRadiance, vec3( LOOK_SKY_MAX ) ), 1.0 )").replace("LOOK_SKY_MAX", LOOK.sky.maxRadiance.toFixed(1));
    }
    world.frustumCulled = false; environment.frustumCulled = false;
    world.renderOrder = -1000; environment.renderOrder = -1000;
    let alive = true;
    queueMicrotask(() => { if (alive) { setDomes({ world, environment }); invalidate(); } });
    return () => {
      alive = false;
      world.geometry.dispose(); world.material.dispose();
      environment.geometry.dispose(); environment.material.dispose();
    };
  }, [invalidate]);
  useEffect(() => {
    const { gl, scene } = get();
    const next = new ProbeField(gl, probeSize(quality) || LOOK.probe.size.beautiful);
    next.apply(scene);
    queueMicrotask(() => setField(next));
    onProbes?.(next);
    return () => {
      onProbes?.(null);
      if (scene.environment === next.texture) scene.environment = null;
      next.dispose();
    };
  }, [get, onProbes, quality]);
  const skyScene = useMemo(() => domes ? createSkyScene() : null, [domes]);
  useEffect(() => () => skyScene?.dispose(), [skyScene]);
  useEffect(() => {
    if (!field || !skyScene || !domes) return;
    const day = sky.daylight > 0.04;
    const dome = domes.environment;
    const uniforms = dome.material.uniforms;
    uniforms.sunPosition!.value.set(...sky.direction).multiplyScalar(100);
    uniforms.turbidity!.value = LOOK.sky.turbidity; uniforms.rayleigh!.value = LOOK.sky.rayleigh;
    uniforms.mieCoefficient!.value = LOOK.sky.mie; uniforms.mieDirectionalG!.value = LOOK.sky.mieDirection;
    dome.scale.setScalar(450000);
    if (day) skyScene.scene.add(dome); else skyScene.scene.remove(dome);
    skyScene.scene.background = new Color(sky.zenith);
    tint(skyScene.top, sky.zenith, day ? LOOK.sky.skyFillDay : LOOK.sky.skyFillNight);
    tint(skyScene.ground, sky.ground, LOOK.sky.groundFill);
    field.setSky({ scene: skyScene.scene, intensity: day ? LOOK.sky.environmentDay : LOOK.sky.environmentNight, daylight: sky.daylight });
    invalidate();
  }, [domes, field, invalidate, sky, skyScene]);
  useFrame((_, dt) => {
    if (!field) return;
    const { scene } = get();
    if (field.tick(Math.min(dt, 0.05), scene)) invalidate();
    field.apply(scene);
    scene.environmentIntensity = field.intensity;
  });
  const x = (bounds.minX + bounds.maxX) / 2;
  const y = (bounds.minY + bounds.maxY) / 2;
  const z = (bounds.minZ + bounds.maxZ) / 2;
  const radius = Math.max(5, Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, bounds.maxZ - bounds.minZ) / 2) * LOOK.shadow.radiusPad;
  // After dusk the same shadowed light becomes the moon: cool, dim, still drawing shapes on the lawn.
  const moonlit = sky.altitude <= 0;
  const toLight = moonlit ? moonDirection(northDeg) : sky.direction;
  const position: [number, number, number] = [x + toLight[0] * radius * 3, y + toLight[1] * radius * 3, z + toLight[2] * radius * 3];
  const lightLux = moonlit ? LOOK.moon.lux * nightFade(sky.daylight) : sky.sunLux;
  useLayoutEffect(() => {
    const gl = get().gl;
    const light = sun.current;
    if (!light) return;
    light.target.position.set(x, y, z);
    light.target.updateMatrixWorld();
    light.shadow.camera.updateProjectionMatrix();
    // Storeys left out of the picture still cast their shadows.
    light.shadow.camera.layers.enable(CULLED_LAYER);
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    field?.stale(LOOK.probe.settleMs);
    invalidate();
  }, [field, get, invalidate, hours, northDeg, quality, radius, revision, x, y, z]);
  // three.js keeps a shadow picture at the size it was first made: a finish with sharper shadows needs a new one.
  useEffect(() => {
    const light = sun.current;
    if (!light?.shadow.map) return;
    light.shadow.map.dispose();
    light.shadow.map = null;
    get().gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [get, invalidate, quality]);
  const sunPosition = useMemo(() => sky.direction.map((value) => value * 100) as [number, number, number], [sky]);
  const skyDome = useMemo(() => domes ? <primitive object={domes.world} dispose={null} scale={450000} material-uniforms-sunPosition-value={sunPosition} material-uniforms-turbidity-value={LOOK.sky.turbidity} material-uniforms-rayleigh-value={LOOK.sky.rayleigh} material-uniforms-mieCoefficient-value={LOOK.sky.mie} material-uniforms-mieDirectionalG-value={LOOK.sky.mieDirection} /> : null, [domes, sunPosition]);
  return (
    <>
      <color attach="background" args={[sky.fog]} />
      <fog attach="fog" args={[sky.fog, LOOK.sky.fogNear, LOOK.sky.fogFar]} />
      {sky.daylight > 0.04 ? skyDome : null}
      <ExploreNightSky quality={quality} northDeg={northDeg} />
      <hemisphereLight args={[sky.zenith, sky.ground, sky.fillLux]} />
      <directionalLight ref={sun} position={position} color={moonlit ? LOOK.moon.color : sky.sunColor} intensity={lightLux} castShadow shadow-mapSize={[shadowMapSize(quality), shadowMapSize(quality)]} shadow-bias={LOOK.shadow.bias} shadow-normalBias={LOOK.shadow.normalBias} shadow-radius={LOOK.shadow.radius[quality]}>
        <orthographicCamera attach="shadow-camera" args={[-radius, radius, radius, -radius, 0.1, radius * 7]} />
      </directionalLight>
    </>
  );
});

/**
 * The whole lighting of a page drawn without a GPU: a flat sky colour, a fill
 * from above and below, and a soft sun for form. No shadows, no baked sky.
 */
export const LiteLighting = memo(function LiteLighting({ bounds, northDeg }: { bounds: HouseBounds; northDeg: number }) {
  const hours = useExploreStore((state) => state.timeOfDay);
  const sky = useMemo(() => skyFromTime(hours, northDeg), [hours, northDeg]);
  const radius = Math.max(5, Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, bounds.maxZ - bounds.minZ) / 2);
  const moonlit = sky.altitude <= 0;
  const toLight = moonlit ? moonDirection(northDeg) : sky.direction;
  const at: [number, number, number] = [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2, (bounds.minZ + bounds.maxZ) / 2];
  const position: [number, number, number] = [at[0] + toLight[0] * radius * 3, at[1] + toLight[1] * radius * 3, at[2] + toLight[2] * radius * 3];
  const day = Math.max(0.12, Math.min(1, sky.daylight));
  return (
    <>
      <color attach="background" args={[sky.fog]} />
      <fog attach="fog" args={[sky.fog, LOOK.sky.fogNear, LOOK.sky.fogFar]} />
      <hemisphereLight args={[sky.zenith, sky.ground, LOOK.lite.fill * day]} />
      <directionalLight position={position} color={moonlit ? LOOK.moon.color : sky.sunColor} intensity={LOOK.lite.sun * (moonlit ? 0.25 : day)} />
    </>
  );
});

/** drei's Lightformer look: an unlit panel whose colour carries its strength. */
function tint(mesh: Mesh, color: string, intensity: number) {
  ((mesh.material as ShaderMaterial).uniforms.color!.value as Color).set(color).multiplyScalar(intensity);
}

/** Stable physical point-light slots fade out before moving to a different fixture. */
export interface LampPoolHandle {
  tick(dt: number, now: number): void;
  resetClock(): void;
  /** Light the lamps nearest the camera at once, without fading (a picture is taken from somewhere else). */
  snap(): void;
}

export const ExploreLampPool = forwardRef<LampPoolHandle, { lights: readonly RenderLight[]; quality: ExploreQuality; interactions?: ExploreInteractions }>(function ExploreLampPool({ lights, quality, interactions }, ref) {
  const count = interactions ? Math.max(2, maxLamps(quality)) : maxLamps(quality);
  const root = useRef<Group>(null);
  const pool = useRef({ slots: Array.from({ length: count }, () => ({ assigned: -1, wanted: -1 })), position: [0, 0, 0] as [number, number, number] });
  const nextRetarget = useRef(0);
  const interactionRevision = useRef(-1);
  const invalidate = useThree((state) => state.invalidate);
  const camera = useThree((state) => state.camera);
  const time = useExploreStore((state) => state.timeOfDay);
  const sky = useMemo(() => skyFromTime(time, 0), [time]);
  useEffect(() => { nextRetarget.current = 0; invalidate(); }, [lights, time, invalidate]);
  const tick = useCallback((dt: number, now: number, instant = false) => {
    const { slots, position } = pool.current;
    const revision = interactions?.revision ?? -1;
    if (interactionRevision.current !== revision) { interactionRevision.current = revision; nextRetarget.current = 0; }
    const strength = lampStrength(useExploreStore.getState().timeOfDay);
    if (instant || now >= nextRetarget.current) {
      position[0] = camera.position.x; position[1] = camera.position.y; position[2] = camera.position.z;
      // Captured rooms already carry the window's light; a stand-in lamp would only add a false glint on the glass.
      const nearest = assignLightPool(lights, position, count, (index) => {
        const light = lights[index]!;
        return light.source === "window" ? sky.daylight > .05 && !probeSize(quality) :
          (interactions?.lightStrength(light.elementId, strength) ?? strength) > 0;
      });
      // Preserve slots for lamps that remain in the nearest set.
      const remaining = new Set(nearest);
      for (const slot of slots) if (remaining.has(slot.assigned)) { slot.wanted = slot.assigned; remaining.delete(slot.assigned); } else slot.wanted = -1;
      for (const index of remaining) { const slot = slots.find((entry) => entry.wanted < 0); if (slot) slot.wanted = index; }
      nextRetarget.current = now + LOOK.lamps.retargetMs;
    }
    let changing = false;
    for (let i = 0; i < count; i += 1) {
      const light = root.current?.children[i] as PointLight | undefined;
      const slot = slots[i]!;
      if (!light) continue;
      let spec = lights[slot.assigned];
      if (spec) light.color.set(spec.source === "window" && sky.altitude < LOOK.sun.warmAltitude ? sky.sunColor : spec.color);
      const factor = spec?.source === "window" ? LOOK.windows.candela * sky.daylight : LOOK.lamps.candela * (interactions?.lightStrength(spec?.elementId, strength) ?? strength);
      const target = slot.assigned === slot.wanted && spec ? spec.intensity * factor : 0;
      light.intensity += (target - light.intensity) * (1 - Math.exp(-LOOK.lamps.fadeLambda * Math.min(dt, 0.05)));
      if (instant) light.intensity = 0;
      if (slot.assigned !== slot.wanted && light.intensity < 0.03) {
        slot.assigned = slot.wanted;
        spec = lights[slot.assigned];
        if (spec) { light.position.fromArray(spec.position); light.color.set(spec.source === "window" && sky.altitude < LOOK.sun.warmAltitude ? sky.sunColor : spec.color); light.distance = spec.distance; }
        changing = true;
      }
      if (instant) light.intensity = spec ? spec.intensity * (spec.source === "window" ? LOOK.windows.candela * sky.daylight : LOOK.lamps.candela * (interactions?.lightStrength(spec?.elementId, strength) ?? strength)) : 0;
      if (Math.abs(light.intensity - target) > 0.03 || slot.assigned !== slot.wanted) changing = true;
    }
    if (changing) invalidate();
  }, [camera, count, invalidate, interactions, lights, quality, sky]);
  useImperativeHandle(ref, () => ({ tick, resetClock: () => { nextRetarget.current = 0; }, snap: () => tick(0, performance.now(), true) }), [tick]);
  useFrame((_, dt) => tick(dt, performance.now()));
  return <group ref={root}>{Array.from({ length: count }, (_, index) => <pointLight key={index} intensity={0} decay={2} castShadow={false} />)}</group>;
});
