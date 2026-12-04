import { Camera, Mesh, Raycaster, Vector2, Vector3, type Intersection } from "three";
import { pointInPolygon, polygonCentroid } from "@/core/geometry/polygons";
import type { HouseModel } from "@/core/model/types";
import { useEditorStore } from "@/editor/store";
import { isComposerTarget, isTypingTarget } from "@/editor/shell/keybindings";
import { createWheelGestureReader, wheelPixels } from "@/editor/canvas/wheel-gesture";
import { pickInWalkthrough } from "../../pick";
import { livePose } from "../../live-pose";
import { inStickZone, notifyWalkStick, readStick, releaseStick, walkStick } from "../../walk-stick";
import { useExploreStore } from "../../store";
import type { ExploreHit, ExploreLight, ExploreNavTarget, ExplorePose } from "../../contracts";
import { applyWalkthroughClick, cancelOpenTape } from "../../ui/walkthrough-tools";
import { lookupTriangle } from "../assemble";
import type { SceneAssembly } from "../scene-assembly";
import { LOOK } from "../look";
import { lampStrength } from "../sun";
import { interactionSurface, type InteractionSurface } from "../interaction-surface";
import type { ExploreAction } from "../interactions";
import { angleDelta, clampPitch, damp } from "./angles";
import { easeInOut } from "./glide";
import { canStandAt, releaseFurniturePassThrough } from "./collision";
import { FurnitureNavigation } from "./furniture";
import { dropToWalk, moveWalker, stepWalker, type WalkerPose, type WalkerWish } from "./step";
import { resolveNavTarget, type NavPose } from "./targets";
import type { WalkWorld } from "./world";
import { sampleWalkHeight, type HeightQuery, type HeightSample } from "./height";
import { findWalkLanding } from "./landing";

export interface NavigationHouse { model: HouseModel; walk: WalkWorld; assembly: SceneAssembly; build?: { lights: readonly ExploreLight[] } }
export interface InteractionHint { hit: ExploreHit; action: ExploreAction; mesh: Mesh; localPoint: Vector3 }
/** A cut blinks instead of gliding: the view dims, the camera moves, the view comes back. */
interface Glide { from: NavPose; to: NavPose; elapsed: number; duration: number; collision: boolean; cut: boolean }
/** What last moved the view, so a hint can say "click", "tap" or "press E". */
export type WalkInput = "mouse" | "touch" | "keys";
/** Two taps this close in time and place are one double-tap. */
const DOUBLE_TAP_MS = 400;
const DOUBLE_TAP_PX = 28;
/** The view may drift this much between the two taps of a double. */
const SAME_VIEW_RAD = 0.05;
/** What a tap can walk to. */
const WALKABLE = ["floor", "site", "stair"];
const LOOK_DRAG_PX = 5;
const isProp = (hit: ExploreHit | null) => hit?.layer === "furniture" || hit?.layer === "fixture";
const MOVEMENT = new Set(["w", "a", "s", "d", "arrowup", "arrowleft", "arrowdown", "arrowright", "shift", " ", "control", "q"]);
/** Browsers refuse to capture the mouse again for over a second after Esc let it go. */
const CAPTURE_COOLDOWN_MS = 2000;

/** Camera state stays outside React, with store publication limited to five times a second. */
/** Farther than this the crosshair is on the scenery, not on something worth a tape. */
const TAPE_REACH_M = 80;

export class ExploreNavigation {
  readonly pose: WalkerPose = { x: 0, eyeY: LOOK.walk.eye, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, feetY: 0, levelId: null, roomId: null };
  private readonly ray = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly normal = new Vector3();
  private readonly intersections: Intersection[] = [];
  private readonly keys = new Set<string>();
  private readonly pointers = new Map<number, { x: number; y: number; startX: number; startY: number; dragged: boolean }>();
  private readonly wish: WalkerWish = { forward: 0, strafe: 0, up: 0, run: false };
  private readonly slideOptions = { levelId: null as string | null, outdoors: true, bodyRadius: LOOK.walk.radius };
  private readonly furniture = new FurnitureNavigation();
  private readonly readWheel = createWheelGestureReader();
  private readonly heightQuery: HeightQuery = { xMm: 0, yMm: 0, feetMm: 0, levels: [], rooms: [], stairs: [] };
  private readonly heightSample: HeightSample = { feetY: 0, levelId: null, roomId: null, stair: false, blocked: false };
  private glide: Glide | null = null;
  private targetYaw = 0;
  private targetPitch = 0;
  private lastPose = 0;
  private wasActive = false;
  private lastLook = 0;
  /** A first tap that may still become half of a double-tap: what it picked is taken back if a second tap follows, and what it switched is not switched again. */
  private pendingTap: { x: number; y: number; at: number; timer: number; interacted: boolean; hit: ExploreHit | null; levelId: string | null; yaw: number; pitch: number } | null = null;
  /** What the captured mouse last switched and when, so a double click on one lamp switches it once while another lamp still answers. */
  private lockedSwitch: { id: string; at: number } | null = null;
  private captureRequested = false;
  /** The camera has stood somewhere in the house: before that, a move only places it. */
  private placed = false;
  /** Keep an indoor position while an intermediate building has no floor to stand on. */
  private missingFloor: { pose: WalkerPose; elevationMm: number | undefined } | null = null;
  private pointerLockUnavailable = false;
  private releasedAt = -Infinity;
  private disposed = false;
  private active = true;
  private surfaceAnchor: { assembly: SceneAssembly; id: string; surface: InteractionSurface | null } | null = null;
  private pickedMesh: Mesh | null = null;
  private collisionSource: NavigationHouse | null = null;
  private collisionWorld: WalkWorld | null = null;
  private pointerAt: { x: number; y: number } | null = null;
  private refusedClick: { x: number; y: number } | null = null;
  /** The finger in the stick's corner of the view: a tap until it moves, then the thumb stick. */
  private stickFinger: { id: number; x: number; y: number; walking: boolean } | null = null;
  private mode = useExploreStore.getState().navMode;
  private input: WalkInput = "mouse";
  /** Darkens the view while a cut moves the camera; sits over the picture and under the controls. */
  private readonly veil: HTMLDivElement;
  private veilShown = 0;
  private unsubscribe: () => void;

  constructor(private readonly camera: Camera, private readonly canvas: HTMLCanvasElement, private readonly wrapper: HTMLElement, private readonly house: () => NavigationHouse | null, private readonly invalidate: () => void, private readonly reducedMotion: () => boolean) {
    this.ray.firstHitOnly = true;
    canvas.style.touchAction = "none";
    this.veil = document.createElement("div");
    this.veil.setAttribute("aria-hidden", "true");
    this.veil.dataset.hearthWalkVeil = "";
    Object.assign(this.veil.style, { position: "absolute", inset: "0", pointerEvents: "none", background: LOOK.glide.cut.color, opacity: "0", visibility: "hidden" });
    canvas.after(this.veil);
    this.refreshCursor();
    canvas.addEventListener("pointerdown", this.onDown);
    canvas.addEventListener("mousedown", this.onMouseDown);
    canvas.addEventListener("pointermove", this.onMove);
    canvas.addEventListener("pointerleave", this.onLeave);
    canvas.addEventListener("pointerup", this.onUp);
    canvas.addEventListener("pointercancel", this.onCancel);
    canvas.addEventListener("dblclick", this.onDoubleClick);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    canvas.addEventListener("contextmenu", this.onContextMenu);
    document.addEventListener("mousemove", this.onLockedMove);
    document.addEventListener("pointerlockchange", this.onPointerLockChange);
    document.addEventListener("pointerlockerror", this.onPointerLockError);
    wrapper.addEventListener("keydown", this.onKeyDown, true);
    window.addEventListener("keyup", this.onKeyUp, true);
    window.addEventListener("blur", this.onBlur);
    wrapper.addEventListener("focusout", this.onBlur);
    useEditorStore.getState().setHover(null);
    this.unsubscribe = useExploreStore.subscribe((state, previous) => {
      if (state.empty !== previous.empty) {
        const house = this.house();
        if (state.empty) this.furniture.hide();
        else if (house) {
          const landing = this.furniture.restore(house.walk, this.pose);
          if (landing) {
            this.pose.x = landing.x; this.pose.z = landing.z;
            this.pose.vx = 0; this.pose.vz = 0;
            this.glide = null;
            this.camera.position.set(this.pose.x, this.pose.eyeY, this.pose.z);
            this.resetClock();
          }
        }
      }
      if (state.navRequest !== previous.navRequest && state.navRequest) this.navigate(state.navRequest.target);
      if (state.navMode !== previous.navMode) {
        this.glide = null;
        const house = this.house();
        if (state.navMode === "walk" && this.mode !== "walk" && house) Object.assign(this.pose, dropToWalk(this.pose, this.walkWorld(house)));
        this.mode = state.navMode;
      }
      if (state.mouseLook !== previous.mouseLook) {
        if (state.mouseLook === "drag" && document.pointerLockElement === this.canvas) this.releaseMouse();
        this.refreshCursor();
      }
      if (state.tool !== previous.tool) {
        // A tap made with the old tool must not finish itself under the new one.
        this.dropPendingTap();
        this.refreshCursor();
        // The tape keeps the captured mouse: the crosshair is its pointer while walking. Notes are placed by hand.
        if (state.tool === "note") this.releaseMouse();
      }
      this.invalidate();
    });
  }

  private walkWorld(house: NavigationHouse): WalkWorld {
    if (this.collisionSource !== house) {
      this.collisionSource = house;
      this.collisionWorld = { ...house.walk, colliders: { ...house.walk.colliders, walls: [...house.walk.colliders.walls, ...house.assembly.doorColliders] } };
    }
    return this.furniture.world(this.collisionWorld!, !useExploreStore.getState().empty);
  }

  /** Revalidate an indoor position once, when a replacement building is ready. */
  reconcileWalk(previous: WalkWorld): void {
    const house = this.house();
    const p = this.pose;
    if (!house || !this.placed || this.mode !== "walk") return;
    const world = this.walkWorld(house);
    let oldElevationMm = previous.levels.find(item => item.id === p.levelId)?.elevationMm;
    const missing = this.missingFloor;
    if (missing) {
      this.missingFloor = null;
      // Moving to another spot while the floor is gone takes precedence.
      if (p.x === missing.pose.x && p.z === missing.pose.z) {
        if (!world.floors.length) { this.missingFloor = missing; return; }
        Object.assign(p, { ...missing.pose, yaw: p.yaw, pitch: p.pitch });
        oldElevationMm = missing.elevationMm;
      }
    }
    if (!p.levelId) return;
    if (!world.floors.length) {
      this.missingFloor = { pose: { ...p, vx: 0, vz: 0 }, elevationMm: oldElevationMm };
      this.glide = null;
      this.setPose({ x: p.x, z: p.z, y: world.groundY + LOOK.walk.eye, yaw: p.yaw, pitch: p.pitch, levelId: null, mode: "walk" });
      this.resetClock();
      return;
    }
    const level = world.levels.find(item => item.id === p.levelId);
    const feetMm = p.feetY * 1000 + (level && oldElevationMm !== undefined ? level.elevationMm - oldElevationMm : 0);
    const at = { x: p.x * 1000, y: p.z * 1000 };
    const height = sampleWalkHeight({ ...world, xMm: at.x, yMm: at.y, feetMm, levelId: p.levelId });
    const options = { levelId: p.levelId, outdoors: false, bodyRadius: LOOK.walk.radius };
    const roomRemoved = p.roomId !== null && !world.rooms.some(room => room.id === p.roomId);
    if (!height.blocked && height.levelId === p.levelId && (!roomRemoved || height.roomId) && canStandAt(p, world.colliders, options)) {
      if (level?.elevationMm !== oldElevationMm) {
        this.glide = null;
        p.feetY = height.feetY;
        p.eyeY = p.feetY + LOOK.walk.eye;
      }
      p.roomId = height.roomId;
      return;
    }

    // A changed floor or a new obstruction can make the old spot unusable.
    // Search the old room first, then nearby rooms on the same storey.
    const rooms = world.rooms.map(room => {
      const center = polygonCentroid(room.polygon);
      return { room, distance: pointInPolygon(at, room.polygon) ? 0 : Math.hypot(center.x - at.x, center.y - at.y) };
    }).sort((a, b) => Number(b.room.id === p.roomId) - Number(a.room.id === p.roomId)
      || Number(b.room.levelId === p.levelId) - Number(a.room.levelId === p.levelId)
      || a.distance - b.distance);
    this.glide = null;
    this.dropPendingTap();
    for (const { room } of rooms) {
      const landing = findWalkLanding(p, world, room.levelId, room.polygon);
      const floor = world.levels.find(item => item.id === room.levelId);
      if (!landing || !floor) continue;
      this.setPose({ ...landing, y: floor.elevationMm / 1000 + LOOK.walk.eye, yaw: p.yaw, pitch: p.pitch, levelId: room.levelId, mode: "walk" });
      p.roomId = room.id;
      this.resetClock();
      return;
    }
    const outside = resolveNavTarget(house.model, world, { kind: "entrance" });
    if (outside) this.setPose(outside);
    else this.setPose({ x: p.x, z: p.z, y: world.groundY + LOOK.walk.eye, yaw: p.yaw, pitch: p.pitch, levelId: null, mode: "walk" });
    this.resetClock();
  }

  /** Called once after shader preparation; the first view is an aerial approach. */
  enter(): void {
    const house = this.house();
    if (!house) return;
    const overview = resolveNavTarget(house.model, this.walkWorld(house), { kind: "overview" });
    if (overview) this.setPose(overview);
    const selection = useEditorStore.getState().selection[0];
    const requested = useExploreStore.getState().navRequest?.target;
    // The opening approach from the sky always glides.
    this.navigate(requested ?? (selection ? { kind: "element", elementId: selection } : { kind: "entrance" }), LOOK.glide.intro, false);
    if (this.active) this.wrapper.focus({ preventScroll: true });
  }

  /** A replacement can remove the floor under the camera or the destination of an approach. */
  followHouse(): void {
    const house = this.house();
    if (!house) return;
    const world = this.walkWorld(house);
    const missing = (id: string | null) => id !== null && !world.levels.some((level) => level.id === id);
    if (!missing(this.pose.levelId) && !(this.glide && missing(this.glide.to.levelId))) return;
    this.glide = null;
    this.dropPendingTap();
    this.pose.levelId = null;
    this.pose.roomId = null;
    if (this.mode === "walk") Object.assign(this.pose, dropToWalk(this.pose, world));
    this.syncXray(true);
  }

  /** Glide to `target`; with `blink`, a move that cannot be walked in a straight line blinks there instead. */
  navigate(target: ExploreNavTarget, seconds: number = LOOK.glide.seconds, blink = true): void {
    const house = this.house();
    if (!house) return;
    const to = resolveNavTarget(house.model, this.walkWorld(house), target, LOOK.walk.eye, this.pose.levelId, this.pose);
    if (!to) return;
    // Gliding through walls and floors reads as a glitch: a move that cannot be walked in a straight line blinks instead.
    // The first move into the house has nothing to blink from.
    const cut = blink && this.placed && !this.clearPath(house, to);
    this.startGlide(to, cut ? LOOK.glide.cut.seconds : seconds, false, cut);
  }

  /** The straight line from here to there stays on one storey and passes no wall (doorways are gaps in the walls). */
  private clearPath(house: NavigationHouse, to: NavPose): boolean {
    const p = this.pose;
    if (this.mode !== "walk" || to.mode !== "walk" || p.levelId !== to.levelId) return false;
    const walls = house.walk.colliders.walls;
    const levelId = p.levelId ?? house.walk.groundLevelId;
    return !walls.some((wall) => wall.levelId === levelId && segmentsCross(p.x, p.z, to.x, to.z, wall.ax, wall.az, wall.bx, wall.bz));
  }

  /** "Click", "Tap" or "Press E": how the person would set off what is under their pointer. */
  get interactionVerb(): string {
    if (document.pointerLockElement === this.canvas) return "Click";
    return this.input === "touch" ? "Tap" : this.input === "keys" ? "Press E" : "Click";
  }

  /** Architect captures the mouse for looking; Simple looks by dragging, as a finger does. */
  private capturesMouse(): boolean {
    return useExploreStore.getState().mouseLook === "capture" && typeof this.canvas.requestPointerLock === "function" && !this.pointerLockUnavailable;
  }

  /** An open hand over the view says it can be dragged; it closes while it drags. */
  private refreshCursor(): void {
    const tool = useExploreStore.getState().tool;
    const dragging = [...this.pointers.values()].some((pointer) => pointer.dragged);
    this.canvas.style.cursor = tool !== "select" ? "crosshair" : useExploreStore.getState().mouseLook === "drag" ? (dragging ? "grabbing" : "grab") : "";
  }

  private showVeil(amount: number): void {
    const shown = Math.round(amount * 100) / 100;
    if (shown === this.veilShown) return;
    this.veilShown = shown;
    this.veil.style.opacity = String(shown);
    this.veil.style.visibility = shown > 0 ? "visible" : "hidden";
  }

  /** Simulated dev frames must not delay normal pose publication afterwards. */
  resetClock(): void { this.lastPose = 0; this.lastLook = 0; }

  /** The destination is known before the camera reaches its storey. */
  get destinationLevelId(): string | null { return this.glide?.to.levelId ?? null; }

  /** Put the x-ray back where the person stands (after a picture staged it elsewhere). */
  syncXray(instant = false): void {
    const house = this.house();
    if (!house) return;
    const state = useExploreStore.getState();
    const levelId = this.pose.levelId ?? useEditorStore.getState().activeLevelId;
    const incoming = this.destinationLevelId;
    house.assembly.setXray(state.xray, levelId, incoming);
    state.setXrayLevels(incoming && incoming !== levelId ? [levelId, incoming] : [levelId]);
    if (instant) house.assembly.tick(LOOK.xray.fadeSeconds);
  }

  /** Pause a retained view without losing its camera or pending approach. */
  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (!active) this.releaseMouse();
    else this.wrapper.focus({ preventScroll: true });
    this.wasActive = false;
    this.resetClock();
  }

  private setPose(to: NavPose) {
    const p = this.pose;
    p.x = to.x; p.eyeY = to.y; p.z = to.z; p.yaw = to.yaw; p.pitch = to.pitch;
    p.levelId = to.levelId; p.feetY = to.y - LOOK.walk.eye; p.vx = 0; p.vz = 0;
    this.placed = true;
    p.roomId = null;
    this.targetYaw = p.yaw; this.targetPitch = p.pitch;
  }

  private startGlide(to: NavPose, seconds: number, collision: boolean, cut = false) {
    // A move that starts now outranks a tap that was waiting for its second half.
    this.dropPendingTap();
    const p = this.pose;
    const instant = this.reducedMotion() || seconds <= 0;
    if (instant) { this.setPose(to); this.mode = to.mode; useExploreStore.getState().setNavMode(to.mode); this.glide = null; }
    else {
      // A new glide starts with no residual walking velocity.
      p.vx = 0; p.vz = 0;
      this.glide = { from: { x: p.x, y: p.eyeY, z: p.z, yaw: p.yaw, pitch: p.pitch, levelId: p.levelId, mode: this.mode }, to, duration: seconds, elapsed: 0, collision, cut };
    }
    this.syncXray(instant || seconds <= LOOK.xray.fadeSeconds);
    this.invalidate();
  }

  /** Returns a real element/surface, never a merged mesh or an overlay. */
  /** What lies under the pointer (the crosshair when left out). A tape stops at glass and never reaches the scenery. */
  pick(clientX?: number, clientY?: number, tape = false): ExploreHit | null {
    this.pickedMesh = null;
    const house = this.house();
    if (!house) return null;
    house.assembly.group.updateMatrixWorld();
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(clientX === undefined ? 0 : ((clientX - rect.left) / rect.width) * 2 - 1, clientY === undefined ? 0 : -((clientY - rect.top) / rect.height) * 2 + 1);
    this.camera.updateMatrixWorld();
    this.ray.setFromCamera(this.ndc, this.camera);
    this.intersections.length = 0;
    this.ray.intersectObjects(house.assembly.pickMeshes, false, this.intersections);
    for (const hit of this.intersections) {
      const mesh = hit.object as Mesh;
      if (!house.assembly.isPickable(mesh)) continue;
      const batch = house.assembly.batchesByMesh.get(mesh);
      if (!batch || hit.faceIndex == null) continue;
      const range = lookupTriangle(batch.ranges, hit.faceIndex);
      if (!range) continue;
      // A clear pane is not the person's intended wall/furniture context, but a tape ends on it.
      if (range.layer === "glass" && !tape) continue;
      if (tape && hit.distance > TAPE_REACH_M) return null;
      if (hit.face) this.normal.copy(hit.face.normal).transformDirection(mesh.matrixWorld);
      this.pickedMesh = mesh;
      return { elementId: range.elementId, surface: range.surface, layer: range.layer, point: [hit.point.x, hit.point.y, hit.point.z], normal: [this.normal.x, this.normal.y, this.normal.z], distanceM: hit.distance };
    }
    return null;
  }

  /** Reuse the real picking path: walls and glass block reaching objects behind them. */
  interactionHint(): InteractionHint | null {
    const state = useExploreStore.getState();
    if (!this.active || state.comparing || state.tool !== "select") return null;
    const house = this.house();
    if (!house) return null;
    const locked = document.pointerLockElement === this.canvas;
    // Walking by the keys, the middle of the view is where the person is looking.
    const at = locked || this.input === "keys" ? null : this.pointerAt;
    if (!locked && !at && this.input !== "keys") return null;
    const hit = this.pick(at?.x, at?.y, true);
    if (this.input !== "keys" && isProp(hit)) return null;
    const action = house.assembly.interactions.action(house.model, house.build?.lights ?? [], hit, lampStrength(state.timeOfDay));
    const mesh = this.pickedMesh;
    if (!hit || !action || !mesh) { this.surfaceAnchor = null; return null; }
    return { hit, action, mesh, localPoint: mesh.worldToLocal(new Vector3(...hit.point)) };
  }

  /** Hold the same surface plane while the pointer moves across an object. */
  interactionSurface(hint: InteractionHint): InteractionSurface | null {
    const house = this.house();
    if (!house) return null;
    if (this.surfaceAnchor?.assembly !== house.assembly || this.surfaceAnchor.id !== hint.hit.elementId) {
      this.surfaceAnchor = { assembly: house.assembly, id: hint.hit.elementId,
        surface: interactionSurface(house.assembly, house.model, hint.hit.elementId, hint.mesh, this.camera.position) };
    }
    return this.surfaceAnchor.surface;
  }

  /** Sets off what is under the pointer; returns what it was, or null when there was nothing to set off. */
  private interact(hint: InteractionHint | null = this.interactionHint()): string | null {
    const house = this.house();
    if (!hint || !house) return null;
    house.assembly.interactions.activate(hint.action, lampStrength(useExploreStore.getState().timeOfDay));
    this.invalidate();
    return hint.hit.elementId;
  }

  private walkThere(clientX: number, clientY: number) {
    const hit = this.pick(clientX, clientY);
    if (!hit || !WALKABLE.includes(hit.layer ?? "")) return;
    this.startGlide({ x: hit.point[0], y: hit.point[1] + LOOK.walk.eye, z: hit.point[2], yaw: this.pose.yaw, pitch: this.pose.pitch, levelId: this.pose.levelId, mode: "walk" }, LOOK.glide.seconds, true);
  }

  private moveBy(dx: number, dz: number, dt = 1 / 60) {
    const house = this.house();
    if (!house) return;
    const p = this.pose;
    if (this.mode === "fly") { p.x += dx; p.z += dz; return; }
    if (house.assembly.pushDoors(p, dx, dz, Math.hypot(dx, dz))) this.invalidate();
    const world = this.walkWorld(house);
    // A wheel notch or pinch can travel farther than a single walking tick.
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (LOOK.walk.radius * 0.45)));
    for (let i = 0; i < steps; i++) moveWalker(p, dx / steps, dz / steps, dt / steps, world);
  }

  tick(dt: number, now: number): boolean {
    // Frames drawn while the house is prepared must not walk or publish the camera at the origin (that would change storey and drop a selection).
    if (!this.active || (!this.placed && !this.glide)) return false;
    const house = this.house();
    if (!house) return false;
    const world = this.walkWorld(house);
    const p = this.pose;
    let active = false;
    if (this.glide) {
      const glide = this.glide;
      glide.elapsed += dt;
      const t = Math.min(1, glide.elapsed / glide.duration);
      // A cut holds still while the view darkens, then stands at the end while it clears.
      const e = glide.cut ? (t < LOOK.glide.cut.jumpAt ? 0 : 1) : easeInOut(t);
      const x = glide.from.x + (glide.to.x - glide.from.x) * e;
      const z = glide.from.z + (glide.to.z - glide.from.z) * e;
      if (glide.cut) {
        p.x = x; p.z = z;
        if (e === 1) p.levelId = glide.to.levelId;
      } else if (glide.collision) {
        this.moveBy(x - p.x, z - p.z, dt);
        if (Math.hypot(p.x - x, p.z - z) > 0.02) this.glide = null;
      } else {
        if (glide.from.mode === "walk" && glide.to.mode === "walk" && glide.from.levelId === glide.to.levelId && house.assembly.pushDoors(p, x - p.x, z - p.z, Math.hypot(x - p.x, z - p.z))) this.invalidate();
        p.x = x; p.z = z;
      }
      if (!glide.collision) {
        p.eyeY = glide.from.y + (glide.to.y - glide.from.y) * e;
        p.feetY = p.eyeY - LOOK.walk.eye;
      }
      p.yaw = glide.from.yaw + angleDelta(glide.from.yaw, glide.to.yaw) * e;
      p.pitch = glide.from.pitch + (glide.to.pitch - glide.from.pitch) * e;
      this.targetYaw = p.yaw; this.targetPitch = p.pitch;
      if (t >= 1 || !this.glide) {
        if (!glide.collision) p.levelId = glide.to.levelId;
        this.placed = true;
        this.glide = null;
        this.mode = glide.to.mode;
        useExploreStore.getState().setNavMode(this.mode);
      }
      active = true;
    } else {
      const wish = this.wish;
      const stick = this.stickFinger?.walking ? walkStick : null;
      wish.forward = Number(this.keys.has("w") || this.keys.has("arrowup")) - Number(this.keys.has("s") || this.keys.has("arrowdown"));
      if (stick) wish.forward = Math.max(-1, Math.min(1, wish.forward + stick.forward * LOOK.walk.stick.pace));
      wish.strafe = Number(this.keys.has("d")) - Number(this.keys.has("a"));
      // ← and → turn, so looking around never needs the mouse or trackpad
      // (laptops often switch the trackpad off while a key is held).
      const turn = Number(this.keys.has("arrowleft")) - Number(this.keys.has("arrowright"));
      if (turn !== 0) this.targetYaw += turn * LOOK.walk.turnRate * dt;
      if (stick && stick.turn !== 0) this.targetYaw += stick.turn * LOOK.walk.turnRate * LOOK.walk.stick.turnPace * dt;
      wish.up = Number(this.keys.has(" ")) - Number(this.keys.has("control") || this.keys.has("q"));
      wish.run = this.keys.has("shift") || (stick?.run ?? false);
      const oldY = p.eyeY;
      if (this.mode === "walk" && (wish.forward !== 0 || wish.strafe !== 0)) {
        const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
        if (house.assembly.pushDoors(p, fx * wish.forward - fz * wish.strafe, fz * wish.forward + fx * wish.strafe)) this.invalidate();
      }
      stepWalker(p, wish, dt, world, this.mode, p);
      p.yaw = damp(p.yaw, this.targetYaw, LOOK.walk.lookDamp, dt);
      p.pitch = damp(p.pitch, this.targetPitch, LOOK.walk.lookDamp, dt);
      // A thumb held on the stick keeps the frames coming, even pressed against a wall.
      active = (stick !== null && (stick.forward !== 0 || stick.turn !== 0)) || Math.abs(p.vx) + Math.abs(p.vz) > 0.002 || wish.up !== 0 || Math.abs(oldY - p.eyeY) > 0.0002 || Math.abs(p.yaw - this.targetYaw) + Math.abs(p.pitch - this.targetPitch) > 0.0001;
    }
    this.showVeil(this.glide?.cut ? cutVeil(Math.min(1, this.glide.elapsed / this.glide.duration)) : 0);
    this.slideOptions.levelId = p.levelId; this.slideOptions.outdoors = p.levelId === null;
    releaseFurniturePassThrough(p, world.colliders, this.slideOptions);
    this.camera.position.set(p.x, p.eyeY, p.z);
    if (!this.glide && this.mode === "walk") {
      const query = this.heightQuery;
      query.xMm = p.x * 1000; query.yMm = p.z * 1000; query.feetMm = p.feetY * 1000;
      query.levels = house.walk.levels; query.rooms = house.walk.rooms; query.stairs = house.walk.stairs;
      query.floors = house.walk.floors; query.levelId = p.levelId;
      query.groundY = house.walk.groundY; query.groundTriangles = house.walk.groundTriangles;
      const height = sampleWalkHeight(query, LOOK.walk.storeyReach, this.heightSample);
      p.levelId = height.levelId; p.roomId = height.roomId;
    } else if (this.glide) p.roomId = null;
    // Update surfaces before this frame is drawn, independently of the slower
    // pose publication used by chat and the HUD.
    this.syncXray();
    this.camera.rotation.set(p.pitch, p.yaw, 0, "YXZ");
    livePose.x = p.x; livePose.z = p.z; livePose.yaw = p.yaw;
    if (now - this.lastPose >= 1000 / LOOK.walk.poseHz || (this.wasActive && !active) || useExploreStore.getState().pose?.levelId !== p.levelId) {
      this.lastPose = now;
      const pose: ExplorePose = { position: [p.x, p.eyeY, p.z], yaw: p.yaw, pitch: p.pitch, levelId: p.levelId, roomId: p.roomId };
      const state = useExploreStore.getState();
      const previous = state.pose;
      if (!previous || previous.position.some((value, i) => Math.abs(value - pose.position[i]!) > 0.0001) || previous.yaw !== pose.yaw || previous.pitch !== pose.pitch || previous.levelId !== pose.levelId || previous.roomId !== pose.roomId) state.setPose(pose);
      if (p.levelId && useEditorStore.getState().activeLevelId !== p.levelId) useEditorStore.getState().setLevel(p.levelId);
    }
    if (now - this.lastLook >= 1000 / LOOK.walk.lookHz) {
      this.lastLook = now;
      const hit = this.pick();
      const previous = useExploreStore.getState().lookingAt;
      if (hit?.elementId !== previous?.elementId || hit?.surface !== previous?.surface ||
        (hit && previous && hit.point.some((value, index) => Math.abs(value - previous.point[index]!) > 0.03))) useExploreStore.getState().setLookingAt(hit);
    }
    this.wasActive = active;
    this.refreshTapeHover();
    return active;
  }

  private onDown = (event: PointerEvent) => {
    if (!this.active) return;
    this.wrapper.focus({ preventScroll: true });
    this.input = event.pointerType === "touch" ? "touch" : "mouse";
    if (event.pointerType === "mouse" && document.pointerLockElement === this.canvas) {
      if (useExploreStore.getState().tool === "measure") {
        // Aim with the crosshair and keep walking: left drops an end, right takes the open tape back.
        const hit = event.button === 0 ? this.pick(undefined, undefined, true) : null;
        if (hit) this.selectHit(hit);
        else if (event.button === 2 && cancelOpenTape()) this.invalidate();
        return;
      }
      // A light switch at the crosshair answers the click; the mouse stays for looking. A second click on the same one right after is half of a double click and does nothing; another one still answers.
      if (event.button === 0) {
        const hint = this.interactionHint();
        const now = performance.now();
        const again = hint && this.lockedSwitch?.id === hint.hit.elementId && now - this.lockedSwitch.at < DOUBLE_TAP_MS;
        if (again) return;
        const id = this.interact(hint);
        if (id) { this.lockedSwitch = { id, at: now }; return; }
        this.selectHit(this.pick());
      }
      this.releaseMouse();
      return;
    }
    if (event.pointerType === "mouse" && event.button === 0 && useExploreStore.getState().tool === "measure" && this.house() && this.capturesMouse()) {
      // A refusal must not eat the first end of the tape.
      this.captureMouse({ x: event.clientX, y: event.clientY });
      return;
    }
    this.canvas.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, dragged: event.button !== 0 });
    // A second finger before the first has moved makes a two-finger gesture, not a walk.
    if (this.stickFinger && !this.stickFinger.walking) this.stickFinger = null;
    else if (event.pointerType === "touch" && !this.stickFinger && this.onStickCorner(event.clientX, event.clientY) && this.othersLooking(event.pointerId)) {
      this.stickFinger = { id: event.pointerId, x: event.clientX, y: event.clientY, walking: false };
    }
  };
  private captureMouse(tapeStart: { x: number; y: number } | null = null) {
    this.captureRequested = true;
    this.refusedClick = tapeStart;
    try {
      const request = this.canvas.requestPointerLock();
      // Older browsers report success/failure only through document events.
      void request?.then(() => {
        if ((this.disposed || !this.captureRequested) && document.pointerLockElement === this.canvas) document.exitPointerLock();
      }).catch(this.onPointerLockError);
    } catch {
      this.onPointerLockError();
    }
  }
  /** The lower right corner of the view, around where the stick rests for the right thumb. */
  private onStickCorner(clientX: number, clientY: number): boolean {
    const box = this.canvas.getBoundingClientRect();
    return inStickZone(clientX - box.left, clientY - box.top, box.width, box.height, LOOK.walk.stick.zone);
  }
  /** No other finger is down, or the others are already looking around: the left thumb may look while the right one walks. */
  private othersLooking(id: number): boolean {
    for (const [other, pointer] of this.pointers) if (other !== id && !pointer.dragged) return false;
    return true;
  }
  /** Moves the stick finger; false when the finger is not on the stick. */
  private moveStick(event: PointerEvent): boolean {
    const finger = this.stickFinger;
    if (!finger || finger.id !== event.pointerId) return false;
    const dx = event.clientX - finger.x; const dy = event.clientY - finger.y;
    if (!finger.walking) {
      // Until it has moved, the finger may still be a tap (pick) or half of a double-tap (go there).
      if (Math.hypot(dx, dy) < LOOK.walk.stick.startPx) return true;
      finger.walking = true;
      this.pointers.delete(event.pointerId);
      this.glide = null;
      walkStick.held = true; walkStick.originX = finger.x; walkStick.originY = finger.y;
    }
    readStick(dx, dy, LOOK.walk.stick);
    notifyWalkStick();
    this.invalidate();
    return true;
  }
  private dropStick(): boolean {
    const walking = this.stickFinger?.walking ?? false;
    this.stickFinger = null;
    if (walking) { releaseStick(); notifyWalkStick(); }
    return walking;
  }
  private refreshTapeHover() {
    const explore = useExploreStore.getState();
    if (explore.tool !== "measure" || !explore.measureFrom) {
      if (explore.tool !== "measure" && explore.measureHover) explore.setMeasureHover(null);
      return;
    }
    const locked = document.pointerLockElement === this.canvas;
    const at = this.pointerAt;
    const hit = this.pick(locked || !at ? undefined : at.x, locked || !at ? undefined : at.y, true);
    const previous = explore.measureHover;
    if (hit?.elementId === previous?.elementId && hit && previous && hit.point.every((value, index) => Math.abs(value - previous.point[index]!) < 0.002)) return;
    explore.setMeasureHover(hit);
    this.invalidate();
  }
  private followTape(event: PointerEvent) {
    this.pointerAt = { x: event.clientX, y: event.clientY };
    this.refreshTapeHover();
  }
  private onMove = (event: PointerEvent) => {
    if (!this.active) return;
    this.pointerAt = { x: event.clientX, y: event.clientY };
    if (event.pointerType === "mouse" || event.pointerType === "pen") this.input = "mouse";
    this.invalidate();
    if (this.moveStick(event)) return;
    if (this.placing()) {
      this.followTape(event);
      const held = this.pointers.get(event.pointerId);
      if (held) {
        held.x = event.clientX;
        held.y = event.clientY;
      }
      return;
    }
    if (document.pointerLockElement === this.canvas) return;
    const pointer = this.pointers.get(event.pointerId);
    if (pointer) {
      let dx = event.clientX - pointer.x; let dy = event.clientY - pointer.y;
      pointer.x = event.clientX; pointer.y = event.clientY;
      // A finger resting on the stick before it walks is not half of a two-finger gesture.
      const resting = this.stickFinger && this.pointers.has(this.stickFinger.id) ? 1 : 0;
      if (this.pointers.size - resting > 1) {
        for (const item of this.pointers.values()) item.dragged = true;
        const yaw = this.pose.yaw;
        this.moveBy((Math.cos(yaw) * dx + Math.sin(yaw) * dy) * 0.008, (-Math.sin(yaw) * dx + Math.cos(yaw) * dy) * 0.008);
      } else {
        if (!pointer.dragged) {
          dx = event.clientX - pointer.startX;
          dy = event.clientY - pointer.startY;
          if (Math.hypot(dx, dy) < LOOK_DRAG_PX) return;
          pointer.dragged = true;
          this.dropPendingTap();
          this.refreshCursor();
        }
        this.targetYaw -= dx * LOOK.walk.lookSens;
        this.targetPitch = clampPitch(this.targetPitch - dy * LOOK.walk.lookSens, LOOK.walk.pitchDeg);
      }
      this.glide = null;
      this.invalidate();
    }
  };
  private onLockedMove = (event: MouseEvent) => {
    if (!this.active || document.pointerLockElement !== this.canvas || !this.captureRequested) return;
    this.targetYaw -= event.movementX * LOOK.walk.lookSens;
    this.targetPitch = clampPitch(this.targetPitch - event.movementY * LOOK.walk.lookSens, LOOK.walk.pitchDeg);
    this.glide = null;
    this.invalidate();
  };
  private onPointerLockChange = () => {
    const locked = document.pointerLockElement === this.canvas;
    if (locked && (!this.captureRequested || this.disposed)) { this.releaseMouse(); return; }
    if (!locked) { this.captureRequested = false; this.releasedAt = performance.now(); }
    else this.refusedClick = null;
    this.keys.clear(); this.pointers.clear();
    this.pose.vx = 0; this.pose.vz = 0;
    if (locked) this.glide = null;
    useExploreStore.getState().setPointerLocked(locked);
    this.invalidate();
  };
  private onPointerLockError = () => {
    this.captureRequested = false;
    // A refusal just after a release is the browser's pause, not a missing feature: the next click captures again.
    // Treating it as permanent left the mouse free for the rest of the visit, to wander out of the view.
    if (performance.now() - this.releasedAt < CAPTURE_COOLDOWN_MS) { this.refusedClick = null; return; }
    this.pointerLockUnavailable = true;
    const click = this.refusedClick; this.refusedClick = null;
    if (!click || !this.active || useExploreStore.getState().tool !== "measure") return;
    this.pointerAt = click;
    const hit = this.pick(click.x, click.y, true);
    if (hit) this.selectHit(hit);
  };
  private releaseMouse() {
    this.captureRequested = false;
    for (const id of this.pointers.keys()) if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
    // A walking thumb has left `pointers` but the canvas still holds it.
    const stickId = this.stickFinger?.id;
    if (stickId !== undefined && this.canvas.hasPointerCapture(stickId)) this.canvas.releasePointerCapture(stickId);
    this.keys.clear(); this.pointers.clear(); this.dropStick();
    this.pose.vx = 0; this.pose.vz = 0;
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    useExploreStore.getState().setPointerLocked(false);
    this.invalidate();
  }
  private placing(): boolean {
    const tool = useExploreStore.getState().tool;
    return tool === "measure" || tool === "note";
  }
  private selectHit(hit: ExploreHit | null) {
    const house = this.house();
    if (hit && house && applyWalkthroughClick(house.walk.visit, hit)) {
      this.invalidate();
      return;
    }
    pickInWalkthrough(hit?.elementId.startsWith("site:") ? null : hit);
    this.invalidate();
  }
  private onUp = (event: PointerEvent) => {
    const pointer = this.pointers.get(event.pointerId);
    this.pointers.delete(event.pointerId);
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    // Letting go of the stick stops the walk; a finger that never moved goes on as a tap.
    if (this.stickFinger?.id === event.pointerId && this.dropStick()) { this.invalidate(); return; }
    // A click that is capturing the mouse (or was captured) was already handled on press.
    if (this.captureRequested || document.pointerLockElement === this.canvas) return;
    if (this.placing()) {
      if (event.button === 0) {
        this.pointerAt = { x: event.clientX, y: event.clientY };
        const measuring = useExploreStore.getState().tool === "measure";
        const hit = this.pick(event.clientX, event.clientY, measuring);
        if (hit || !measuring) this.selectHit(hit);
      }
      this.invalidate();
      return;
    }
    if (pointer?.dragged) this.refreshCursor();
    if (!pointer || pointer.dragged) return;
    this.pointerAt = { x: event.clientX, y: event.clientY };
    if (event.button !== 0) { this.selectHit(this.pick(event.clientX, event.clientY)); this.invalidate(); return; }
    const hit = this.pick(event.clientX, event.clientY);
    if (isProp(hit)) {
      this.dropPendingTap();
      this.selectHit(hit);
      return;
    }
    if (event.pointerType === "mouse" && this.house() && this.capturesMouse()) {
      if (useExploreStore.getState().picked) pickInWalkthrough(null);
      this.captureMouse();
      return;
    }
    // The second tap of a double: go there. What the first tap showed is taken back, and an object it switched stays as the first tap left it.
    const first = this.pendingTap;
    const now = performance.now();
    if (first && now - first.at < DOUBLE_TAP_MS && Math.hypot(event.clientX - first.x, event.clientY - first.y) < DOUBLE_TAP_PX && this.sameView(first)) {
      this.dropPendingTap();
      if (first.hit && useExploreStore.getState().picked?.elementId === first.hit.elementId) pickInWalkthrough(null);
      if (!first.interacted) this.walkThere(event.clientX, event.clientY);
      this.invalidate();
      return;
    }
    this.dropPendingTap();
    // A switch or a lamp under the finger or the click turns the light on or off rather than picking it.
    if (this.interact()) {
      this.holdTap(event, true, null);
      this.invalidate();
      return;
    }
    // What was tapped shows at once. A tap on floor may still be half of a double-tap, so for a moment the card lets a second tap through to the view.
    this.selectHit(hit);
    if (hit && WALKABLE.includes(hit.layer ?? "")) this.holdTap(event, false, hit);
    this.invalidate();
  };
  /** Remember a tap for a moment, so a second one close to it can be told from a new tap. */
  private holdTap(event: PointerEvent, interacted: boolean, hit: ExploreHit | null) {
    const timer = window.setTimeout(() => this.dropPendingTap(), DOUBLE_TAP_MS);
    const p = this.pose;
    this.pendingTap = { x: event.clientX, y: event.clientY, at: performance.now(), timer, interacted, hit, levelId: p.levelId, yaw: p.yaw, pitch: p.pitch };
    if (!interacted) useExploreStore.getState().setSettlingTap(true);
  }
  /** The person is still on the floor and looking the way they were when the waiting tap was made, so a tap at the same spot is the same place. */
  private sameView(tap: NonNullable<ExploreNavigation["pendingTap"]>): boolean {
    const p = this.pose;
    return p.levelId === tap.levelId && Math.abs(angleDelta(tap.yaw, p.yaw)) < SAME_VIEW_RAD && Math.abs(p.pitch - tap.pitch) < SAME_VIEW_RAD;
  }
  private dropPendingTap() {
    const tap = this.pendingTap;
    if (!tap) return;
    window.clearTimeout(tap.timer);
    this.pendingTap = null;
    useExploreStore.getState().setSettlingTap(false);
  }
  private onLeave = () => { this.pointerAt = null; this.invalidate(); };
  /** Only the cancelled finger stops: losing the looking finger keeps the thumb walking. */
  private onCancel = (event: PointerEvent) => {
    this.pointers.delete(event.pointerId);
    if (this.stickFinger?.id === event.pointerId && this.dropStick()) this.invalidate();
  };
  /** Going there is decided on the second tap (see `onUp`), the same for a mouse and a finger. */
  private onDoubleClick = (event: MouseEvent) => { event.preventDefault(); };
  /** A wheel notch steps forward or back; on a trackpad two fingers look around and a pinch walks. */
  private onWheel = (event: WheelEvent) => {
    if (!this.active) return;
    event.preventDefault(); this.glide = null;
    this.pointerAt = { x: event.clientX, y: event.clientY };
    const gesture = this.readWheel(event);
    if (gesture === "swipe") {
      this.targetYaw += wheelPixels(event.deltaX, event.deltaMode) * LOOK.walk.swipeSens;
      this.targetPitch = clampPitch(this.targetPitch + wheelPixels(event.deltaY, event.deltaMode) * LOOK.walk.swipeSens, LOOK.walk.pitchDeg);
      this.invalidate();
      return;
    }
    const amount = gesture === "pinch" ? -event.deltaY * LOOK.walk.pinchStep : -Math.sign(event.deltaY) * LOOK.walk.wheelStep;
    this.moveBy(-Math.sin(this.pose.yaw) * amount, -Math.cos(this.pose.yaw) * amount);
    this.invalidate();
  };
  private onContextMenu = (event: Event) => event.preventDefault();
  // The press already chose where focus goes. Firefox would otherwise pull it back
  // from the message box after a pick, so the next letters would walk instead.
  private onMouseDown = (event: MouseEvent) => { if (this.active) event.preventDefault(); };
  private onKeyDown = (event: KeyboardEvent) => {
    if (!this.active) return;
    if (event.key === "Escape" && (this.captureRequested || document.pointerLockElement === this.canvas)) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (document.pointerLockElement === this.canvas && cancelOpenTape()) this.invalidate();
      else this.releaseMouse();
      return;
    }
    if (isTypingTarget(event.target) || isComposerTarget(event.target) || event.metaKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest('button, a, [role="slider"], [role="switch"], [role="radio"], [role="tab"], [role="combobox"]')) return;
    const key = event.key.toLowerCase();
    if (key === "e" && !event.ctrlKey) {
      event.preventDefault(); event.stopImmediatePropagation();
      this.input = "keys";
      if (!event.repeat) this.interact();
      return;
    }
    if (!MOVEMENT.has(key) || (event.ctrlKey && key !== "control")) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (key !== "shift" && key !== "control") this.input = "keys";
    this.keys.add(key); this.glide = null; this.invalidate();
  };
  private onKeyUp = (event: KeyboardEvent) => { this.keys.delete(event.key.toLowerCase()); };
  private onBlur = () => { this.releaseMouse(); };

  dispose(): void {
    this.disposed = true;
    this.dropPendingTap();
    this.releaseMouse();
    this.veil.remove();
    this.canvas.style.cursor = "";
    this.unsubscribe();
    this.canvas.removeEventListener("pointerdown", this.onDown);
    this.canvas.removeEventListener("mousedown", this.onMouseDown);
    this.canvas.removeEventListener("pointermove", this.onMove);
    this.canvas.removeEventListener("pointerleave", this.onLeave);
    this.canvas.removeEventListener("pointerup", this.onUp);
    this.canvas.removeEventListener("pointercancel", this.onCancel);
    this.canvas.removeEventListener("dblclick", this.onDoubleClick);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("contextmenu", this.onContextMenu);
    document.removeEventListener("mousemove", this.onLockedMove);
    document.removeEventListener("pointerlockchange", this.onPointerLockChange);
    document.removeEventListener("pointerlockerror", this.onPointerLockError);
    this.wrapper.removeEventListener("keydown", this.onKeyDown, true);
    window.removeEventListener("keyup", this.onKeyUp, true);
    window.removeEventListener("blur", this.onBlur);
    this.wrapper.removeEventListener("focusout", this.onBlur);
    useEditorStore.getState().setHover(null);
  }
}

/** Do the open segments a–b and c–d cross? Touching at an end does not count. */
export function segmentsCross(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): boolean {
  const d1 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx);
  const d2 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
  const d3 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const d4 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** How dark a cut is at `t` (0–1): quickly down, a beat at its darkest, then slowly back. */
export function cutVeil(t: number): number {
  const { jumpAt } = LOOK.glide.cut;
  const down = jumpAt * 0.8;
  if (t <= 0 || t >= 1) return 0;
  if (t < down) return easeInOut(t / down);
  if (t < jumpAt) return 1;
  return 1 - easeInOut((t - jumpAt) / (1 - jumpAt));
}
