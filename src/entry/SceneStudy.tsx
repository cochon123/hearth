"use client";

import { useEffect, useRef } from "react";
import { ACESFilmicToneMapping, Box3, Color, DirectionalLight, HemisphereLight, PCFShadowMap, PerspectiveCamera, PMREMGenerator, Scene as ThreeScene, SRGBColorSpace, Vector3, WebGLRenderer } from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { ResolvedBuilding } from "@hearth/compiler";
import { claddingLibrary } from "@hearth/look";
import { buildScene, defaultLook, prepareScene } from "@hearth/scene";

declare global {
  interface Window {
    __SCENE_STUDY__?: { ready: boolean; meshes: number; triangles: number; error?: string };
  }
}

/**
 * `/scene-study?house=slice&looks=1`: reads `/dev/scene-<house>.json` (see packages/scene/scripts/dump-building.ts),
 * builds the scene with or without the look package's library, and draws it from the south-east.
 */
export function SceneStudy() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const query = new URLSearchParams(location.search);
    const house = query.get("house") ?? "slice";
    const looks = query.get("looks") !== "0";
    const cladding = query.get("cladding");
    let alive = true;
    const renderer = new WebGLRenderer({ canvas: element, antialias: true });
    renderer.setPixelRatio(1);
    renderer.setSize(1280, 800, false);
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    const world = new ThreeScene();
    world.background = new Color("#cfe0ee");
    // A soft sky to reflect in the glass.
    world.environment = new PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    world.environmentIntensity = 0.5;
    world.add(new HemisphereLight("#d6e6f5", "#8c9a78", 1.1));
    const sun = new DirectionalLight("#fff4e0", 2.4);
    sun.castShadow = true;
    world.add(sun, sun.target);
    const camera = new PerspectiveCamera(36, 1280 / 800, 0.5, 1200);
    void (async () => {
      try {
        const building = (await (await fetch(`/dev/scene-${house}.json`)).json()) as ResolvedBuilding;
        const library = looks ? await claddingLibrary(renderer) : undefined;
        const scene = buildScene(building, library ? { looks: library, ...(cladding ? { look: (part) => (part.outdoors ? { look: cladding as never } : defaultLook(part)) } : {}) } : {});
        scene.group.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
        world.add(scene.group);
        const box = new Box3().setFromObject(scene.group);
        const centre = box.getCenter(new Vector3()), size = box.getSize(new Vector3());
        const reach = Math.max(size.x, size.y * 0.8, size.z) * 1.7 + 4;
        camera.position.set(centre.x + reach * 0.62, centre.y + reach * 0.5, centre.z + reach * 0.78);
        camera.lookAt(centre);
        sun.position.set(centre.x - reach * 0.4, centre.y + reach * 0.9, centre.z + reach * 0.6);
        sun.target.position.copy(centre);
        sun.shadow.mapSize.set(2048, 2048);
        const cam = sun.shadow.camera;
        cam.left = -reach; cam.right = reach; cam.top = reach; cam.bottom = -reach; cam.near = 1; cam.far = reach * 4;
        cam.updateProjectionMatrix();
        const draw = () => { if (alive) renderer.render(world, camera); };
        draw();
        await prepareScene(scene);
        draw();
        let triangles = 0;
        for (const mesh of scene.meshes.values()) triangles += mesh.geometry.getAttribute("position").count / 3;
        window.__SCENE_STUDY__ = { ready: true, meshes: scene.meshes.size, triangles };
      } catch (error) {
        window.__SCENE_STUDY__ = { ready: false, meshes: 0, triangles: 0, error: String(error) };
      }
    })();
    return () => { alive = false; renderer.dispose(); };
  }, []);
  return <canvas ref={canvas} width={1280} height={800} style={{ width: 1280, height: 800, display: "block" }} />;
}
