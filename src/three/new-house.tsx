"use client";

import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useScenePrepared } from "./ready";
import { Group, Mesh, MeshBasicMaterial, type Object3D } from "three";
import type { ThreeEvent } from "@react-three/fiber";
import { useThree } from "@react-three/fiber";
import { claddingLibrary, type CladdingLibrary, type MaterialKey } from "@hearth/look";
import { buildScene, defaultLook, disposeScene, prepareScene, updateScene, type MeshData, type Part, type Scene } from "@hearth/scene";
import type { HouseModel } from "@/core/model/types";
import { exteriorFacesOf, roofCoveringsOf } from "./look/exterior";
import { scheduleHoverCommit } from "./hover-coalesce";
import { useSelectableActions } from "./selectable";
import { sceneAgentEmissive, scenePaintFor, type SceneAgentKind, type ScenePaint } from "./scene-paint";
import { useDocumentTheme } from "@/editor/use-document-theme";
import { useEditorStore } from "@/editor/store";
import type { CompiledHouse } from "@/editor/compiled-house";

/**
 * The house the compiler made, drawn by `packages/scene` in the app's own canvas: the same sky, lawn, sun, shadows and camera as the old view, with this where its levels were.
 * What it does of the old view's job: the storey on show (a floor tab shows that floor, without its lid, and All shows the house), the layers and elements the person hid, a click to
 * select and a hover (found by the importer's id maps, back to the old element), a highlight over what is selected, and the finishes of the old house on its walls and roofs. What it does not
 * yet is in docs/rebuild/step5-exterior-view.md.
 */

/**
 * What lights an element up, as the old view does it: a glow of a colour and a strength (`sceneAgentEmissive`: what the assistant just added or changed, what the person selected, what the
 * pointer is over), drawn as a translucent veil of that colour laid on the same geometry. One material for each colour and strength.
 */
const glows = new Map<string, MeshBasicMaterial>();
function glowMaterial(emissive: string, intensity: number): MeshBasicMaterial {
  const key = `${emissive}|${intensity}`;
  let material = glows.get(key);
  if (!material) {
    material = new MeshBasicMaterial({ color: emissive, transparent: true, opacity: Math.min(0.7, intensity * 1.1), depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    glows.set(key, material);
  }
  return material;
}

export type View = { storey: string | null; hideArchitecture: boolean; hideStructure: boolean; hiddenOld: ReadonlySet<string>; oldIdOf: (source: string) => string | null };

/** The veil over every shown mesh of the elements in `glow`, by old id. */
export function veilOf(scene: Scene, compiled: CompiledHouse, view: View, glow: ReadonlyMap<string, { emissive: string; intensity: number }>): Group {
  const group = new Group();
  group.name = "glow";
  if (glow.size === 0) return group;
  for (const mesh of scene.meshes.values()) {
    const data = mesh.userData as MeshData;
    if (data.kind === "plinth" || data.kind === "frame") continue;
    let lit: { emissive: string; intensity: number } | undefined;
    for (const source of data.source) {
      const old = compiled.oldIdOf(source);
      lit = old ? glow.get(old) : undefined;
      if (lit) break;
    }
    if (!lit) continue;
    const over = new Mesh(mesh.geometry, glowMaterial(lit.emissive, lit.intensity));
    over.visible = shows(data, view);
    over.matrixAutoUpdate = false;
    over.renderOrder = 2;
    group.add(over);
  }
  return group;
}

/** The cladding library of this renderer, once it has loaded (null before). */
export function useCladdingLibrary(enabled: boolean): CladdingLibrary | null {
  const gl = useThree((s) => s.gl);
  const [library, setLibrary] = useState<CladdingLibrary | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void claddingLibrary(gl).then((l) => {
      if (live) setLibrary(l);
    });
    return () => {
      live = false;
    };
  }, [gl, enabled]);
  return enabled ? library : null;
}

/** The finishes of the old house, by the old element a part came from. */
function finishesOf(compiled: CompiledHouse) {
  const faces = exteriorFacesOf(compiled.house);
  const coverings = roofCoveringsOf(compiled.house);
  const source = (part: { source: readonly string[] }): string | null => part.source.find((s) => s.startsWith("walls/") || s.startsWith("roofs/")) ?? null;
  const old = (part: { source: readonly string[] }): string | null => {
    const s = source(part);
    return s ? compiled.oldIdOf(s) : null;
  };
  return { faces, coverings, old };
}

/** What each part of the building is clad in: the old house's finishes where it has them (by the old element a part came from), the scene's own default otherwise. */
export function lookOf(compiled: CompiledHouse): (part: Part) => MaterialKey | undefined {
  const { faces, coverings, old } = finishesOf(compiled);
  return (part) => {
    const id = old(part);
    if (id && part.outdoors) {
      const face = faces.get(id);
      if (face) return face.key as MaterialKey;
    }
    if (id && (part.role === "roof" || part.role === "roofFlat")) {
      const covering = coverings.get(id);
      if (covering) return covering as MaterialKey;
    }
    return defaultLook(part);
  };
}

/** What each product that is clad is clad in, by key: two versions of a house are compared by this to find a wall whose finish changed though the wall did not. */
const signatures = new WeakMap<CompiledHouse, Map<string, string>>();
function signaturesOf(compiled: CompiledHouse): Map<string, string> {
  let hit = signatures.get(compiled);
  if (!hit) {
    const { faces, coverings, old } = finishesOf(compiled);
    hit = new Map();
    const b = compiled.building;
    for (const product of [...b.walls, ...b.crowns, ...b.roofs]) {
      const id = old(product);
      hit.set(product.key, id ? JSON.stringify([faces.get(id)?.key ?? null, coverings.get(id) ?? null]) : "");
    }
    signatures.set(compiled, hit);
  }
  return hit;
}

const scenes = new WeakMap<CompiledHouse, Scene>();
/** Development only (see the marker the view sets for a bench): how many versions of the house the view has drawn. */
let drawnVersions = 0;

/**
 * The scene of a compiled house. One made from the previous house by compiling only what changed is that house's scene with only those meshes replaced (and the ones whose finish
 * changed), in place, so an edit costs what it changed and not the size of the house; anything else is built whole. Asked again for the same house it gives the same scene.
 */
export function sceneFor(compiled: CompiledHouse, library: CladdingLibrary): Scene {
  const hit = scenes.get(compiled);
  if (hit) return hit;
  const parent = compiled.parent;
  const kept = parent ? scenes.get(parent) : undefined;
  let scene: Scene;
  if (parent && kept && compiled.changed && kept.looks === library) {
    scenes.delete(parent);
    const changed = new Set(compiled.changed);
    const before = signaturesOf(parent), now = signaturesOf(compiled);
    for (const [key, sign] of now) if (before.get(key) !== sign) changed.add(key);
    // what is made from here on is clad as this house says
    kept.options = { ...kept.options, look: lookOf(compiled) };
    scene = updateScene(kept, compiled.building, changed);
  } else {
    scene = buildScene(compiled.building, { looks: library, look: lookOf(compiled) });
  }
  // glass lets the sun through (the old view's windows throw the shape of their frames on the floor, not a sheet of shadow)
  scene.group.traverse((o) => {
    o.castShadow = o.userData.role !== "glass";
    o.receiveShadow = true;
  });
  scenes.set(compiled, scene);
  return scene;
}

/** Which parts show: the storey on show without its roof, or all of them; less the layers and the elements the person hid. */
export function shows(
  data: MeshData,
  view: { storey: string | null; hideArchitecture: boolean; hideStructure: boolean; hiddenOld: ReadonlySet<string>; oldIdOf: (source: string) => string | null },
): boolean {
  const structural = data.kind === "post" || data.kind === "beam";
  if (structural ? view.hideStructure : view.hideArchitecture) return false;
  if (view.storey !== null && (data.storey !== view.storey || data.kind === "roof" || data.kind === "roof-edge")) return false;
  for (const source of data.source) {
    const old = view.oldIdOf(source);
    if (old && view.hiddenOld.has(old)) return false;
  }
  return true;
}

export function NewHouse({
  compiled,
  library,
  model,
  storey,
  hideArchitecture,
  hideStructure,
  hiddenElementIds,
  selection,
  agentHighlights,
  onSelect,
  onHover,
}: {
  compiled: CompiledHouse;
  library: CladdingLibrary;
  model: HouseModel;
  /** The storey on show, or null for the whole house. */
  storey: string | null;
  hideArchitecture: boolean;
  hideStructure: boolean;
  hiddenElementIds: ReadonlySet<string>;
  selection: ReadonlySet<string>;
  /** What the assistant just added, changed or pointed at, by old id. */
  agentHighlights: ReadonlyMap<string, SceneAgentKind>;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const get = useThree((s) => s.get);
  const invalidate = useThree((s) => s.invalidate);
  const actions = useSelectableActions();
  const scene = useMemo(() => sceneFor(compiled, library), [compiled, library]);
  const scenePrepared = useScenePrepared();
  useEffect(() => {
    let live = true;
    void prepareScene(scene).then(() => {
      if (!live) return;
      scenePrepared();
      invalidate();
      // development only: what a bench or a test waits for before it takes a picture of this view
      // (`drawn` counts the versions of the house this view has drawn: the house's own timestamp is not one, an edit on the history leaves it)
      if (process.env.NODE_ENV !== "production") (window as unknown as { __HEARTH_NEW_EXTERIOR__?: unknown }).__HEARTH_NEW_EXTERIOR__ = { ready: true, meshes: scene.meshes.size, updatedAt: compiled.house.updatedAt, drawn: (drawnVersions += 1) };
    }, () => undefined);
    return () => {
      live = false;
    };
  }, [scene, compiled, invalidate, scenePrepared]);
  // A scene is cleared a moment after it was replaced or left, not at once: the view has drawn its successor by then, and React's own double run of effects in development (mount,
  // leave, mount again, on the same scene) finds it whole.
  const [leaving] = useState(() => new Map<Scene, number>());
  useEffect(() => {
    const timer = leaving.get(scene);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      leaving.delete(scene);
    }
    return () => {
      leaving.set(scene, window.setTimeout(() => {
        leaving.delete(scene);
        disposeScene(scene);
        // A scene that has been cleared must not be handed out again: the next time this house is drawn (3D opened again after the plan or the walkthrough) it is built whole, not found empty.
        if (scenes.get(compiled) === scene) scenes.delete(compiled);
      }, 300));
    };
  }, [scene, compiled, leaving]);

  // what shows
  useLayoutEffect(() => {
    const view = { storey, hideArchitecture, hideStructure, hiddenOld: hiddenElementIds, oldIdOf: compiled.oldIdOf };
    for (const mesh of scene.meshes.values()) mesh.visible = shows(mesh.userData as MeshData, view);
    // shadows are baked on demand: the sun sees this change too
    get().gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [scene, compiled, storey, hideArchitecture, hideStructure, hiddenElementIds, get, invalidate]);

  // what is lit: the person's selection and what the assistant touched, and (apart, so that moving the pointer remakes nothing else) what the pointer is over
  const paint = scenePaintFor(useDocumentTheme());
  const view = useMemo<View>(() => ({ storey, hideArchitecture, hideStructure, hiddenOld: hiddenElementIds, oldIdOf: compiled.oldIdOf }), [storey, hideArchitecture, hideStructure, hiddenElementIds, compiled]);
  const veil = useMemo(() => {
    const glow = new Map<string, { emissive: string; intensity: number }>();
    for (const id of new Set([...selection, ...agentHighlights.keys()])) glow.set(id, sceneAgentEmissive(paint, agentHighlights.get(id), selection.has(id), false));
    return veilOf(scene, compiled, view, glow);
  }, [scene, compiled, view, selection, agentHighlights, paint]);
  useLayoutEffect(() => {
    invalidate();
  }, [veil, invalidate]);

  const oldOf = (object: Object3D): string | null => {
    // A part that is set aside (its layer, a floor not shown) is not there to be picked: the pointer goes on to what is behind it.
    if (!object.visible) return null;
    const data = object.userData as Partial<MeshData>;
    for (const source of data.source ?? []) {
      const old = compiled.oldIdOf(source);
      if (old) return old;
    }
    return null;
  };

  return (
    <group
      onClick={(e: ThreeEvent<MouseEvent>) => {
        // a drag that turned the house is not a click on it, and only the left button selects (the right opens the menu)
        if (e.delta > 4 || (e.nativeEvent as unknown as { button?: number }).button) return;
        const id = oldOf(e.object);
        if (!id) return;
        e.stopPropagation();
        onSelect(id);
      }}
      onPointerDown={(e: ThreeEvent<PointerEvent>) => {
        if (e.button !== 2) return;
        const id = oldOf(e.object);
        if (!id) return;
        e.stopPropagation();
        actions.beginElementMenu(id, e.clientX, e.clientY);
      }}
      onPointerOver={(e: ThreeEvent<PointerEvent>) => {
        const id = oldOf(e.object);
        if (!id) return;
        e.stopPropagation();
        scheduleHoverCommit(onHover, id);
      }}
      onPointerOut={() => scheduleHoverCommit(onHover, null)}
      userData={{ systemId: "architecture", newExterior: model.id }}
    >
      <primitive object={scene.group} />
      <primitive object={veil} />
      <HoverGlow scene={scene} compiled={compiled} view={view} paint={paint} lit={selection} />
    </group>
  );
}

/** The veil over what the pointer is over: the one place that follows the pointer, so that the rest of the view is not made again with it. */
function HoverGlow({ scene, compiled, view, paint, lit }: { scene: Scene; compiled: CompiledHouse; view: View; paint: ScenePaint; lit: ReadonlySet<string> }) {
  const hoverId = useEditorStore((s) => s.hoverId);
  const invalidate = useThree((s) => s.invalidate);
  const veil = useMemo(() => {
    const glow = new Map<string, { emissive: string; intensity: number }>();
    // an element already lit by selection shows that, which is the stronger
    if (hoverId && !lit.has(hoverId)) glow.set(hoverId, sceneAgentEmissive(paint, undefined, false, true));
    return veilOf(scene, compiled, view, glow);
  }, [scene, compiled, view, paint, hoverId, lit]);
  useLayoutEffect(() => {
    invalidate();
  }, [veil, invalidate]);
  return <primitive object={veil} />;
}
