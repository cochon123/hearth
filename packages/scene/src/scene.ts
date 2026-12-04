/**
 * The scene: one three.js mesh for each part of each product of the resolved building, in a group, with the product's id as its name and, in `userData`, `{id, key, kind, role, source}`:
 * the id and the key of the product, and the document entities it comes from (`walls/<id>`, `openings/<id>`, `spaces/<id>`, ...), which is what a click on the mesh is turned into.
 *
 * `buildScene` makes the whole of it. `updateScene` is given the keys that changed (`Compiled.changed` of the compiler) and replaces the meshes of those keys and no others: a mesh
 * of a product that did not change is the very same object, geometry and all.
 */
import { BufferGeometry, Color, Float32BufferAttribute, Group, Material, Mesh, MeshStandardMaterial } from "three";
import { PLINTH, glassMaterial, withOutdoorGroup, withPlanarUv, withSkinGroup, type CladdingLibrary, type MaterialKey } from "@hearth/look";
import type { ResolvedBuilding } from "@hearth/compiler";
import { FAMILIES, surroundings, type Part, type Role } from "./families";
import { DEFAULT_PALETTE, materialsOf, type Palette } from "./palette";

export interface MeshData {
  id: string;
  key: string;
  storey: string;
  kind: string;
  role: Role;
  source: string[];
}

export interface Scene {
  /** The looks the scene is drawn in (cladding, roofing, glass), where the caller brought them; null: the flat paint of the palette. */
  looks: CladdingLibrary | null;
  /** The look of every kind of surface that has one, by its key: what `prepareScene` waits for. */
  used: Map<string, MaterialKey>;
  /** The painted soffit and fascia under a roof's covering. */
  soffit: MeshStandardMaterial;
  group: Group;
  /** Every mesh by id. */
  meshes: Map<string, Mesh>;
  /** The ids of the meshes made of each key. */
  byKey: Map<string, Set<string>>;
  materials: Record<Role, MeshStandardMaterial>;
  /** What the scene was built with: `updateScene` makes new meshes the same way. */
  options: SceneOptions;
  /** What each wall and crown was dressed for by the walls round it (see `surroundings`), as of the building the scene was last made of. */
  surroundings: Map<string, string>;
}

export interface SceneOptions {
  palette?: Partial<Palette>;
  /**
   * The looks of the surfaces seen from outside: the cladding of the outside faces of the walls and slab edges, the covering of the roofs, real glass. The scene builds meshes and
   * materials and has no renderer, so whoever draws it brings the library (`claddingLibrary` of the look package, made with their renderer) and waits for `prepareScene`.
   */
  looks?: CladdingLibrary;
  /** What a surface is clad in, where the caller knows (the finishes of the document, when the compiler paints them); the default is `defaultLook`. */
  look?: (part: Part) => MaterialKey | undefined;
}

/** What each kind of surface is clad in when nobody says: smooth render outside, shingles on a pitched roof, gravel on a flat one. */
export function defaultLook(part: Part): MaterialKey | undefined {
  if (part.role === "plinth") return { look: PLINTH.look };
  if (part.outdoors) return { look: "render-smooth" };
  if (part.role === "roof") return { look: "roof-shingle" };
  if (part.role === "roofFlat") return { look: "roof-gravel" };
  return undefined;
}

function meshOf(part: Part, scene: Scene, options: SceneOptions): Mesh {
  let geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(part.geo.positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(part.geo.normals, 3));
  let material: Material | Material[] = scene.materials[part.role];
  const key = scene.looks ? (options.look ?? defaultLook)(part) : undefined;
  if (key && scene.looks) {
    if (part.outdoors) {
      // The faces that look outdoors take the cladding; ends, tops and the faces inside keep the flat paint.
      const grouped = withOutdoorGroup(geometry, part.outdoors);
      if (grouped) {
        geometry.dispose();
        geometry = grouped;
        material = [scene.looks.get(key), scene.materials[part.role]];
        scene.used.set(`${key.look}|${key.color ?? ""}`, key);
      }
    } else if (part.role === "plinth") {
      geometry = withPlanarUv(geometry);
      material = scene.looks.get(key);
      scene.used.set(`${key.look}|${key.color ?? ""}`, key);
    } else if (part.role === "roof" || part.role === "roofFlat") {
      geometry = withPlanarUv(withSkinGroup(geometry));
      material = [scene.looks.get(key), scene.soffit];
      scene.used.set(`${key.look}|${key.color ?? ""}`, key);
    }
  }
  const mesh = new Mesh(geometry, material);
  mesh.name = part.id;
  const data: MeshData = { id: part.id, key: part.key, storey: part.storey, kind: part.kind, role: part.role, source: part.source };
  mesh.userData = data;
  // a scene is static between edits: nothing moves it on its own
  mesh.matrixAutoUpdate = false;
  return mesh;
}

function add(scene: Scene, part: Part, options: SceneOptions): void {
  const mesh = meshOf(part, scene, options);
  scene.meshes.set(part.id, mesh);
  scene.group.add(mesh);
  const ids = scene.byKey.get(part.key);
  if (ids) ids.add(part.id);
  else scene.byKey.set(part.key, new Set([part.id]));
}

export function buildScene(building: ResolvedBuilding, options: SceneOptions = {}): Scene {
  const materials = materialsOf({ ...DEFAULT_PALETTE, ...options.palette });
  // Brought a library, the scene's glass is the real thing: nearly clear, the sky mirrored on it.
  if (options.looks) materials.glass = glassMaterial(1, "#1c3a4a", true);
  const scene: Scene = {
    looks: options.looks ?? null,
    used: new Map(),
    soffit: new MeshStandardMaterial({ color: new Color("#e8e3d9"), roughness: 0.75 }),
    group: new Group(),
    meshes: new Map(),
    byKey: new Map(),
    materials,
    options,
    surroundings: surroundings(building),
  };
  scene.group.name = building.name;
  for (const family of FAMILIES) for (const part of family.parts(building)) add(scene, part, options);
  return scene;
}

/** Resolves when every look the scene is drawn in has its picture on the GPU: until then its surfaces show their plain colour, and ask for no more than a redraw when it comes. */
export function prepareScene(scene: Scene): Promise<void> {
  return scene.looks ? scene.looks.prepare([...scene.used.values()]) : Promise.resolve();
}

/** Make the scene that of `building`, given the keys whose products changed since the building it was made of. The scene is changed in place and returned. */
export function updateScene(scene: Scene, building: ResolvedBuilding, changedKeys: ReadonlySet<string>): Scene {
  // A wall whose neighbour changed can have a different outside though it did not change itself (its cladding, its plinth): it is made again too.
  const now = surroundings(building);
  const changed = new Set(changedKeys);
  for (const [key, sign] of now) if (scene.surroundings.get(key) !== sign) changed.add(key);
  for (const key of scene.surroundings.keys()) if (!now.has(key)) changed.add(key);
  scene.surroundings = now;
  for (const key of changed) {
    const ids = scene.byKey.get(key);
    if (!ids) continue;
    for (const id of ids) {
      const mesh = scene.meshes.get(id)!;
      scene.group.remove(mesh);
      mesh.geometry.dispose();
      scene.meshes.delete(id);
    }
    scene.byKey.delete(key);
  }
  if (changed.size === 0) return scene;
  for (const family of FAMILIES) for (const part of family.parts(building, changed)) add(scene, part, scene.options);
  return scene;
}

export function disposeScene(scene: Scene): void {
  for (const mesh of scene.meshes.values()) mesh.geometry.dispose();
  // the glass of the look package is shared by every scene: the scene does not own it
  for (const [role, m] of Object.entries(scene.materials)) if (!(scene.looks && role === "glass")) m.dispose();
  scene.soffit.dispose();
  scene.meshes.clear();
  scene.byKey.clear();
  scene.group.clear();
}

export interface SceneStats {
  meshes: number;
  triangles: number;
  vertices: number;
}

export function sceneStats(scene: Scene): SceneStats {
  let vertices = 0;
  for (const mesh of scene.meshes.values()) vertices += mesh.geometry.getAttribute("position").count;
  return { meshes: scene.meshes.size, triangles: vertices / 3, vertices };
}

/** The scene as plain data in id order: what two scenes are compared by (their meshes, their ids, their keys, roles and sources, and every number of their vertices). */
export function describeScene(scene: Scene): { id: string; data: MeshData; positions: number[]; normals: number[] }[] {
  return [...scene.meshes.values()]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((m) => ({ id: m.name, data: m.userData as MeshData, positions: Array.from(m.geometry.getAttribute("position").array), normals: Array.from(m.geometry.getAttribute("normal").array) }));
}
