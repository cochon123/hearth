import {
  AddEquation, AdditiveBlending, BufferGeometry, Color, CustomBlending, DstColorFactor, EdgesGeometry, Group,
  LineBasicMaterial, LineSegments, Material, Mesh, MeshLambertMaterial, Vector3, MeshStandardMaterial, OneFactor, ShaderMaterial, Texture, ZeroFactor,
} from "three";
import { materialKeyString, type ExploreQuality, type XraySpec } from "../contracts";
import type { ExploreMaterialLibrary } from "../textures";
import { extractTriangleRanges, isFurnitureBatch, type MergedBatch } from "./assemble";
import { acceleratedRaycast } from "./bvh";
import { LOOK } from "./look";
import { ExploreInteractions } from "./interactions";
import type { WallCollider } from "./controls/collision";
import type { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { createMirrors } from "./mirrors";
import { applyProbeShader } from "./probes";
import { liteMaterial } from "@hearth/look";

export { liteMaterial };

/** Surfaces whose colour and glow the walkthrough tints (props fade to grey, lamps light up). */
type Tinted = MeshStandardMaterial | MeshLambertMaterial;
const isTinted = (material: Material): material is Tinted => material instanceof MeshStandardMaterial || material instanceof MeshLambertMaterial;

/** Storeys left out of the camera's picture live here; the sun's shadow camera sees this layer too. */
export const CULLED_LAYER = 1;

interface BatchDraw {
  batch: MergedBatch;
  root: Group;
  mesh: Mesh;
  material: Material;
  solidMaterial: Material;
  edges: LineSegments | null;
  focus: Group;
  color: Color | null;
  opacity: number;
  fade: number;
  opened: number;
  /** Left undrawn because it is too many storeys from where the person stands. */
  culled: boolean;
}
/**
 * `lift` brightens the lit surface instead of adding light over it, so a
 * picked wall keeps its true colour while the person chooses a new one.
 */
export interface SurfaceGlow { elementId: string; surface?: string; color: string; strength: number; lift?: boolean }

const GLOW_VERTEX = "varying vec3 n; varying vec3 v; void main(){ vec4 p=modelViewMatrix*vec4(position,1.); n=normalize(normalMatrix*normal); v=normalize(-p.xyz); gl_Position=projectionMatrix*p; }";
const GLOW_RIM = "float rim=pow(1.-abs(dot(normalize(n),normalize(v))),2.);";

function glowMaterial(glow: SurfaceGlow): ShaderMaterial {
  const uniforms = { tint: { value: new Color(glow.color) }, strength: { value: glow.strength } };
  const shared = { uniforms, vertexShader: GLOW_VERTEX, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  if (!glow.lift) {
    return new ShaderMaterial({
      ...shared, blending: AdditiveBlending,
      fragmentShader: `varying vec3 n; varying vec3 v; uniform vec3 tint; uniform float strength; void main(){ ${GLOW_RIM} gl_FragColor=vec4(tint,strength*(.09+.45*rim)); }`,
    });
  }
  // result = surface × (1 + tint × amount): brighter, same hue.
  return new ShaderMaterial({
    ...shared, blending: CustomBlending, blendEquation: AddEquation,
    blendSrc: DstColorFactor, blendDst: OneFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
    fragmentShader: `varying vec3 n; varying vec3 v; uniform vec3 tint; uniform float strength; void main(){ ${GLOW_RIM} gl_FragColor=vec4(tint*strength*(.35+.6*rim),1.); }`,
  });
}

/** Owns only renderer resources; shared library textures stay with the library. */
export class SceneAssembly {
  readonly group = new Group();
  readonly doorColliders: WallCollider[] = [];
  private readonly doorDraws = new Map<string, { draw: BatchDraw; collider: WallCollider; doorId: string; movable: boolean }>();
  readonly pickMeshes: Mesh[] = [];
  readonly batchesByMesh = new Map<Mesh, MergedBatch>();
  private readonly draws: BatchDraw[] = [];
  private readonly overlays = new Group();
  private readonly mirrors: Reflector[] = [];
  private readonly materials = new Map<string, Material>();
  private readonly cache = new Map<string, { geometry: BufferGeometry; edges: EdgesGeometry }>();
  private readonly colliderA = new Vector3();
  private readonly colliderB = new Vector3();
  private readonly grey = new Color(LOOK.xray.desat);
  private focusToken = "";
  private xray: XraySpec = { on: false, layers: [], wallOpacity: 0.16, scope: "all" };
  private levelId: string | null = null;
  private incomingLevelId: string | null = null;
  private glow = -1;
  /** Storeys bottom to top, worked out from the geometry on first use. */
  private levelOrder: string[] | null = null;
  private cullKey = "";
  /** Walls were still fading at the last tick. A swinging door leaves the rooms' light as it was. */
  xrayFading = false;

  constructor(readonly batches: readonly MergedBatch[], library: ExploreMaterialLibrary, quality: ExploreQuality = "beautiful", readonly interactions = new ExploreInteractions(), readonly lite = false) {
    this.group.name = "Hearth Explore house";
    // Batches carry their world transform in their vertices; only door leaves move.
    this.group.matrixAutoUpdate = false;
    for (const batch of batches) {
      const root = new Group();
      // Draws with the same finish and fade state can share uniforms. Lamps
      // stay independent because the person can switch each one separately.
      const lamp = ["emissive-warm", "lampshade"].includes(batch.materialKey.look);
      const key = JSON.stringify([materialKeyString(batch.materialKey), batch.levelId, batch.ghost, batch.prop, lamp ? batch.id : null]);
      let material = this.materials.get(key);
      if (!material) {
        material = lite ? liteMaterial(library.get(batch.materialKey)) : library.get(batch.materialKey).clone();
        if (!lite) applyProbeShader(material);
        this.materials.set(key, material);
      }
      const mesh = new Mesh(batch.geometry, material);
      mesh.raycast = acceleratedRaycast;
      mesh.castShadow = batch.castShadow;
      mesh.receiveShadow = batch.receiveShadow;
      mesh.renderOrder = batch.transparent ? 3 : 0;
      // AO needs solid architecture in the depth pass.
      mesh.userData.treatAsOpaque = !batch.transparent;
      root.add(mesh);
      if (batch.materialKey.look === "mirror" && quality !== "smooth") root.add(...createMirrors(batch, this.mirrors));
      const edges = batch.outline ? new LineSegments(new EdgesGeometry(batch.geometry, 35), new LineBasicMaterial({ color: LOOK.xray.edge, transparent: true, depthWrite: false })) : null;
      if (edges) { edges.visible = false; edges.renderOrder = 4; root.add(edges); }
      const focus = new Group();
      root.add(focus);
      const draw: BatchDraw = { batch, root, mesh, material, solidMaterial: library.get(batch.materialKey), edges, focus, opacity: material.opacity, color: isTinted(material) ? material.color.clone() : null, fade: 0, opened: 0, culled: false };
      if (!batch.motion) {
        // Nothing to recompute for a static piece: each frame's matrix walk skips it.
        for (const node of [root, mesh, focus]) node.matrixAutoUpdate = false;
        if (edges) edges.matrixAutoUpdate = false;
      }
      this.draws.push(draw);
      if (batch.motion && !this.doorDraws.has(batch.motion.id)) {
        const m = batch.motion;
        const movable = m.yaw !== 0 || m.slide.some(value => value !== 0);
        const interactions = this.interactions, doorId = batch.ranges[0]!.elementId;
        const collider: WallCollider = {
          ax: m.pivot[0], az: m.pivot[2], bx: m.tip[0], bz: m.tip[2], radius: LOOK.walk.radius + .026, levelId: batch.levelId!,
          // Read intent directly so a push releases the doorway before the next movement frame.
          // A sliding door's fixed pane remains solid; moving leaves block only when shut.
          get enabled() { return !movable || (!interactions.doors.get(doorId) && draw.opened === 0); },
        };
        this.doorColliders.push(collider);
        this.doorDraws.set(m.id, { draw, collider, doorId, movable });
      }
      this.group.add(root);
      this.pickMeshes.push(mesh);
      this.batchesByMesh.set(mesh, batch);
    }
    this.group.add(this.overlays);
    this.group.updateMatrixWorld(true);
  }

  private geometryFor(batch: MergedBatch, id: string, surface?: string) {
    const key = `${batch.id}:${id}:${surface ?? "*"}`;
    let value = this.cache.get(key);
    if (!value) {
      const ranges = batch.ranges.filter((range) => range.elementId === id && (!surface || range.surface === surface));
      const geometry = extractTriangleRanges(batch.geometry, ranges);
      if (!geometry) return null;
      value = { geometry, edges: new EdgesGeometry(geometry, 30) };
      this.cache.set(key, value);
    }
    return value;
  }

  /** Glow uses a piece's triangles, so selecting a wall never tints its neighbours. */
  setHighlights(glows: readonly SurfaceGlow[]): void {
    this.clearOverlays();
    for (const glow of glows) for (const draw of this.draws) {
      if (!draw.root.visible) continue;
      const geometry = this.geometryFor(draw.batch, glow.elementId, glow.surface);
      if (!geometry) continue;
      const mesh = new Mesh(geometry.geometry, glowMaterial(glow));
      mesh.renderOrder = 7;
      mesh.raycast = () => {};
      mesh.userData.levelId = draw.batch.levelId;
      const edges = new LineSegments(geometry.edges, new LineBasicMaterial({ color: glow.color, transparent: true, opacity: glow.strength * 0.5, depthWrite: false }));
      edges.renderOrder = 8;
      edges.userData.levelId = draw.batch.levelId;
      if (draw.batch.motion) for (const overlay of [mesh, edges]) {
        overlay.userData.doorMotion = draw.batch.motion.id;
        overlay.matrixAutoUpdate = false;
        overlay.matrix.copy(draw.root.matrix);
      }
      this.overlays.add(mesh, edges);
    }
  }

  setXray(xray: XraySpec, levelId: string | null, incomingLevelId: string | null = null): void {
    this.xray = xray;
    this.levelId = levelId;
    this.incomingLevelId = incomingLevelId;
    const token = (xray.focusIds ?? []).join("|");
    if (token === this.focusToken) return;
    this.focusToken = token;
    for (const draw of this.draws) {
      draw.focus.clear();
      if (!draw.batch.ghost) continue;
      for (const id of xray.focusIds ?? []) {
        const cached = this.geometryFor(draw.batch, id);
        if (cached) draw.focus.add(new Mesh(cached.geometry, draw.solidMaterial));
      }
    }
  }

  /** Returns true while door motion or x-ray fading needs another demand frame. */
  /**
   * Indoors, storeys far above or below are behind floors and ceilings: they
   * cost draws and show nothing. They stay drawn outside, and for the storeys
   * a window or a stairwell can show.
   */
  private cull(levelId: string | null, indoors: boolean): void {
    const key = indoors && levelId ? levelId : "";
    if (key === this.cullKey) return;
    this.cullKey = key;
    if (!this.levelOrder) {
      const lowest = new Map<string, number>();
      for (const batch of this.batches) {
        if (!batch.levelId) continue;
        if (!batch.geometry.boundingBox) batch.geometry.computeBoundingBox();
        const y = batch.geometry.boundingBox!.min.y;
        lowest.set(batch.levelId, Math.min(lowest.get(batch.levelId) ?? Infinity, y));
      }
      this.levelOrder = [...lowest].sort((a, b) => a[1] - b[1]).map(([id]) => id);
    }
    const at = key ? this.levelOrder.indexOf(key) : -1;
    for (const draw of this.draws) {
      const index = draw.batch.levelId ? this.levelOrder.indexOf(draw.batch.levelId) : -1;
      draw.culled = at >= 0 && index >= 0 && Math.abs(index - at) > (this.lite ? LOOK.lite.storeysDrawn : LOOK.walk.storeysDrawn);
      // Off the camera's layer, on the sun's: far storeys are not drawn, but still
      // cast their shadows, so crossing to another storey never re-bakes the shadow map.
      draw.mesh.layers.set(draw.culled ? CULLED_LAYER : 0);
    }
  }

  tick(dt: number, reducedMotion = false, body?: { x: number; z: number; levelId: string | null; roomId?: string | null }): boolean {
    let fading = false, xray = false;
    this.cull(body?.levelId ?? null, !!body?.roomId && !this.xray.on);
    for (const draw of this.draws) {
      const motion = draw.batch.motion;
      if (motion) {
        const target = this.interactions.doors.get(draw.batch.ranges[0]!.elementId) ? 1 : 0;
        const before = draw.opened;
        const next = reducedMotion ? target : before + Math.sign(target - before) * Math.min(Math.abs(target - before), dt / .45);
        if (next !== before) {
          this.moveDoor(draw, next);
          // A closing leaf waits for the person to leave its sweep.
          const collider = this.doorDraws.get(motion.id)!;
          this.updateDoorCollider(draw, collider.collider);
          if (target < before && body && (!body.levelId || body.levelId === draw.batch.levelId) && nearDoor(body, collider.collider)) {
            this.moveDoor(draw, before);
            this.updateDoorCollider(draw, collider.collider);
          }
          fading ||= before !== draw.opened;
        }
      }
      // Scope chooses which storeys fade, never which storeys exist. Site
      // objects (no storey) keep their normal appearance in "This floor".
      const inScope = this.xray.scope === "all" || (draw.batch.levelId !== null && (draw.batch.levelId === this.levelId || draw.batch.levelId === this.incomingLevelId));
      const target = this.xray.on && inScope ? 1 - this.xray.wallOpacity : 0;
      draw.fade += Math.sign(target - draw.fade) * Math.min(Math.abs(target - draw.fade), dt / LOOK.xray.fadeSeconds);
      xray ||= target !== draw.fade;
      if (draw.batch.ghost) {
        const transparent = draw.solidMaterial.transparent || draw.fade > 0;
        if (draw.material.transparent !== transparent) {
          draw.material.transparent = transparent;
          draw.material.needsUpdate = true;
        }
        // Structure needs the members behind ghosted walls; solid visits retain their depth and AO.
        const structureGhost = this.xray.layers.includes("structure") && draw.fade > 0;
        draw.material.depthWrite = draw.solidMaterial.depthWrite && !structureGhost;
        draw.mesh.userData.treatAsOpaque = !draw.batch.transparent && !structureGhost;
        draw.material.opacity = draw.opacity * (1 - draw.fade);
        draw.mesh.visible = draw.fade < 1;
        if (draw.edges) {
          draw.edges.visible = draw.fade > 0;
          (draw.edges.material as LineBasicMaterial).opacity = draw.fade * 0.32;
        }
        draw.focus.visible = draw.fade > 0;
      }
      if (draw.batch.prop && draw.color && isTinted(draw.material)) {
        draw.material.color.copy(draw.color).lerp(this.grey, LOOK.xray.desatMix * draw.fade);
      }
    }
    for (const overlay of this.overlays.children) {
      const motion = overlay.userData.doorMotion as string | undefined;
      if (motion) overlay.matrix.copy(this.doorDraws.get(motion)!.draw.root.matrix);
    }
    this.group.updateMatrixWorld();
    this.xrayFading = xray;
    return fading || xray;
  }

  /**
   * Walking toward a shut door opens it a few steps ahead, so a door never
   * stops a walk the way a wall does. `travelM` covers the whole movement on slow frames.
   */
  pushDoors(body: { x: number; z: number; levelId: string | null }, dirX: number, dirZ: number, travelM = 0): boolean {
    const heading = Math.hypot(dirX, dirZ);
    if (heading === 0) return false;
    const ux = dirX / heading, uz = dirZ / heading;
    let opened = false;
    for (const { draw, collider, doorId, movable } of this.doorDraws.values()) {
      if (!movable || !collider.enabled) continue;
      if (body.levelId && body.levelId !== draw.batch.levelId) continue;
      const dx = collider.bx - collider.ax, dz = collider.bz - collider.az;
      const span = Math.hypot(dx, dz);
      if (span === 0) continue;
      // How far the body stands off the leaf, and how squarely it walks at it.
      const off = ((body.x - collider.ax) * -dz + (body.z - collider.az) * dx) / span;
      const toward = (ux * dz - uz * dx) / span * Math.sign(off);
      if (toward < DOOR_HEAD_ON) continue;
      const travel = Math.abs(off) / toward;
      if (travel - collider.radius / toward > Math.max(DOOR_OPEN_AHEAD_M, travelM)) continue;
      // Where the walk meets the doorway, give or take the body's width.
      const along = ((body.x + ux * travel - collider.ax) * dx + (body.z + uz * travel - collider.az) * dz) / span;
      if (along < -collider.radius || along > span + collider.radius) continue;
      this.interactions.openDoor(doorId);
      opened = true;
    }
    return opened;
  }

  private moveDoor(draw: BatchDraw, opened: number): void {
    const m = draw.batch.motion!;
    draw.opened = opened;
    const t = opened * opened * (3 - 2 * opened);
    const yaw = m.yaw * t, c = Math.cos(yaw), s = Math.sin(yaw);
    draw.root.rotation.y = yaw;
    draw.root.position.set(m.pivot[0] - c * m.pivot[0] - s * m.pivot[2] + m.slide[0] * t,
      m.slide[1] * t, m.pivot[2] + s * m.pivot[0] - c * m.pivot[2] + m.slide[2] * t);
    draw.root.updateMatrixWorld(true);
  }

  private updateDoorCollider(draw: BatchDraw, collider: WallCollider): void {
    const m = draw.batch.motion!;
    const a = this.colliderA.fromArray(m.pivot).applyMatrix4(draw.root.matrixWorld);
    const b = this.colliderB.fromArray(m.tip).applyMatrix4(draw.root.matrixWorld);
    collider.ax = a.x; collider.az = a.z; collider.bx = b.x; collider.bz = b.z;
  }

  isPickable(mesh: Mesh): boolean { return mesh.visible && mesh.parent?.visible === true && mesh.layers.isEnabled(0); }

  /**
   * Every picture the house's surfaces use, once each. Uploading them before the
   * person walks means the first look at a room never waits on a texture.
   */
  textures(): Texture[] {
    const seen = new Set<Texture>();
    for (const material of this.materials.values()) {
      for (const key of ["map", "normalMap", "aoMap", "roughnessMap", "metalnessMap", "emissiveMap"] as const) {
        const texture = (material as unknown as Record<string, Texture | null | undefined>)[key];
        if (texture) seen.add(texture);
      }
    }
    return [...seen];
  }

  /** Selection and AI highlights; a plain picture of the house leaves them out. */
  setHighlightsVisible(visible: boolean): void { this.overlays.visible = visible; }

  /** Hide chairs, beds and tables so the rooms read as empty. Fixtures stay. */
  setFurnitureVisible(visible: boolean): void {
    for (const draw of this.draws) {
      if (!isFurnitureBatch(draw.batch)) continue;
      draw.root.visible = visible;
    }
  }

  /** Bulbs brighten with the same night factor as the nearby physical lights. */
  setLampGlow(night: number): void {
    const token = night + this.interactions.revision * 2;
    if (token === this.glow) return;
    this.glow = token;
    for (const draw of this.draws) {
      const look = draw.batch.materialKey.look;
      if ((look === "emissive-warm" || look === "lampshade") && isTinted(draw.material)) {
        draw.material.emissive.set("#ffcf91");
        const automatic = LOOK.lamps.dayGlow + (LOOK.lamps.glow - LOOK.lamps.dayGlow) * night;
        const strength = this.interactions.lightStrength(draw.batch.ranges[0]?.elementId, automatic / LOOK.lamps.glow);
        draw.material.emissiveIntensity = strength * LOOK.lamps.glow * (look === "lampshade" ? 0.25 : 1);
      }
    }
  }

  private clearOverlays() {
    for (const child of this.overlays.children) {
      const material = (child as Mesh).material;
      if (material instanceof Material) material.dispose();
    }
    this.overlays.clear();
  }

  dispose(): void {
    this.clearOverlays();
    for (const mirror of this.mirrors) { mirror.dispose(); mirror.geometry.dispose(); }
    for (const draw of this.draws) {
      draw.edges?.geometry.dispose();
      (draw.edges?.material as LineBasicMaterial | undefined)?.dispose();
    }
    for (const value of this.cache.values()) { value.geometry.dispose(); value.edges.dispose(); }
    this.cache.clear();
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
    this.group.removeFromParent();
    this.group.clear();
  }
}

/** How far ahead of touching a shut leaf a walk toward it opens it. */
const DOOR_OPEN_AHEAD_M = 0.75;
/** Below this cosine between the walk and the way through, the walk is passing the door by. */
const DOOR_HEAD_ON = 0.3;

function nearDoor(body: { x: number; z: number }, wall: WallCollider): boolean {
  const dx = wall.bx - wall.ax, dz = wall.bz - wall.az;
  const t = Math.max(0, Math.min(1, ((body.x - wall.ax) * dx + (body.z - wall.az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(body.x - wall.ax - dx * t, body.z - wall.az - dz * t) < wall.radius + .03;
}
