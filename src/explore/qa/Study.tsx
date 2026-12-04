"use client";

import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { NoToneMapping, PCFShadowMap, SRGBColorSpace, Vector3 } from "three";
type Orbit = ComponentRef<typeof OrbitControls>;
import { createMaterialLibrary } from "../textures";
import { assemblePieces, disposeBatch } from "../render/assemble";
import { SceneAssembly } from "../render/scene-assembly";
import { ExploreLighting, ExploreLampPool, type LampPoolHandle } from "../render/lighting";
import { nightAmount } from "../render/sun";
import { ExplorePost } from "../render/post";
import { ExploreView } from "../render/ExploreView";
import { useExploreStore } from "../store";
import { useEditorStore } from "@/editor/store";
import { buildSampleHouse } from "@/systems/sample";
import { TooltipProvider } from "@/components/ui/tooltip";
import { STUDIES, studyScene } from "./scenes";
import type { ExploreLight, ExploreQuality } from "../contracts";

function Scene({ id, context, quality }: { id: string; context: boolean; quality: ExploreQuality }) {
  const get = useThree(state => state.get);
  const invalidate = useThree(state => state.invalidate);
  const advance = useThree(state => state.advance);
  const controls = useRef<Orbit>(null);
  const assemblyRef = useRef<SceneAssembly | null>(null);
  const lampPool = useRef<LampPoolHandle>(null);
  const [lights, setLights] = useState<ExploreLight[]>([]);
  const [target, setTarget] = useState<[number, number, number]>([0, .7, 0]);
  useEffect(() => {
    let alive = true;
    const { gl, scene, camera } = get();
    const built = studyScene(id, context, quality);
    const center = built.bounds.getCenter(new Vector3());
    const size = built.bounds.getSize(new Vector3());
    const span = Math.max(size.x, size.y, size.z, .15);
    const ceiling = /ceiling|pendant|detector|fan$/.test(id);
    const direction = new Vector3(.9, ceiling ? -.5 : .55, id === "exterior-light" ? -1.5 : 1.5).normalize();
    camera.position.copy(center).addScaledVector(direction, span * 1.85);
    camera.near = .005;
    camera.updateProjectionMatrix();
    camera.lookAt(center);
    const centerTuple: [number, number, number] = [center.x, center.y, center.z];
    queueMicrotask(() => { if (alive) { setTarget(centerTuple); setLights(built.lights); } });
    controls.current?.target.copy(center);
    controls.current?.update();
    const batches = assemblePieces(built.pieces);
    const library = createMaterialLibrary({ renderer: gl, quality });
    let assembly: SceneAssembly | null = null;
    void library.prepare(batches.map(b => b.materialKey)).then(() => {
      if (!alive) return;
      assembly = new SceneAssembly(batches, library, quality);
      assemblyRef.current = assembly;
      assembly.setLampGlow(nightAmount(useExploreStore.getState().timeOfDay));
      scene.add(assembly.group);
      gl.shadowMap.needsUpdate = true;
      (window as Window & { __HEARTH_STUDY__?: unknown }).__HEARTH_STUDY__ = { id, context, quality, pieces: built.pieces.length, triangles: batches.reduce((n, b) => n + b.geometry.getAttribute("position").count / 3, 0), ready: true, render: () => { for (let i = 0; i < 120; i++) lampPool.current?.tick(1 / 60, performance.now() + i * 1000 / 60); lampPool.current?.resetClock(); advance(performance.now(), true); advance(performance.now(), true); gl.getContext().finish(); } };
      invalidate();
    }).catch(error => { if (alive) console.error("Study materials", error); });
    return () => { alive = false; assemblyRef.current = null; delete (window as Window & { __HEARTH_STUDY__?: unknown }).__HEARTH_STUDY__; assembly?.dispose(); batches.forEach(disposeBatch); library.dispose(); };
  }, [id, context, quality, get, invalidate, advance]);
  useFrame(() => assemblyRef.current?.setLampGlow(nightAmount(useExploreStore.getState().timeOfDay)));
  return <>
    <ExploreLighting bounds={{ minX: -5, minY: 0, minZ: -5, maxX: 5, maxY: 5, maxZ: 5 }} northDeg={0} quality={quality} revision={STUDIES.findIndex(s => s.id === id) + (context ? 1000 : 0)} />
    <ExploreLampPool ref={lampPool} key={quality} lights={lights} quality={quality} />
    <OrbitControls ref={controls} target={target} makeDefault enableDamping={false} />
    <ExplorePost quality={quality} />
  </>;
}

export default function Study({ house = false }: { house?: boolean }) {
  const [id, setId] = useState(STUDIES[0]!.id);
  const [context, setContext] = useState(true);
  const [quality, setQuality] = useState<ExploreQuality>("beautiful");
  const index = STUDIES.findIndex(s => s.id === id);
  const time = useExploreStore(s => s.timeOfDay);
  useEffect(() => { if (house) useEditorStore.getState().loadModel({ ...buildSampleHouse(), id: "house_visual_study" }); }, [house]);
  return <main className="fixed inset-0 bg-background text-foreground">
    {house ? <TooltipProvider><ExploreView /></TooltipProvider> : <Canvas frameloop="demand" dpr={1.5} shadows={{ type: PCFShadowMap }} camera={{ fov: 42 }} gl={{ antialias: true, alpha: false }} onCreated={({ gl }) => { gl.outputColorSpace = SRGBColorSpace; gl.toneMapping = NoToneMapping; gl.toneMappingExposure = .85; gl.shadowMap.autoUpdate = false; }}>
      <Scene id={id} context={context} quality={quality} />
    </Canvas>}
    <div className="absolute top-3 left-3 right-3 flex flex-wrap gap-3 items-center rounded-xl bg-background/90 p-3 border shadow-lg text-sm">
      <span>Explore study · {index + 1}/{STUDIES.length}</span>
      <button onClick={() => setId(STUDIES[(index + STUDIES.length - 1) % STUDIES.length]!.id)}>Previous</button>
      <select aria-label="Element" value={id} onChange={e => setId(e.target.value)}>{STUDIES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
      <button onClick={() => setId(STUDIES[(index + 1) % STUDIES.length]!.id)}>Next</button>
      <label><input type="checkbox" checked={context} onChange={e => setContext(e.target.checked)} /> In a room</label>
      <select aria-label="Quality" value={quality} onChange={e => { setQuality(e.target.value as ExploreQuality); useExploreStore.getState().setQuality(e.target.value as ExploreQuality); }}><option>smooth</option><option>beautiful</option></select>
      <select aria-label="Daylight" value={time} onChange={e => useExploreStore.getState().setTimeOfDay(Number(e.target.value))}>{[9, 12, 18.5, 21].map(t => <option key={t} value={t}>{t === 18.5 ? "18:30" : `${t}:00`}</option>)}</select>
      <a href={house ? "/explore-study" : "/explore-study/house"}>{house ? "Individual elements" : "Walk through the house"}</a>
    </div>
  </main>;
}
