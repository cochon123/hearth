// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoxGeometry, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Vector3 } from "three";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import type { ExploreLight } from "../contracts";
import { useExploreStore } from "../store";
import { walkStick } from "../walk-stick";
import { assemblePieces, disposeBatch } from "./assemble";
import { buildBatchBvh } from "./bvh";
import { SceneAssembly } from "./scene-assembly";
import { ExploreNavigation } from "./controls/navigation";
import { canStandAt } from "./controls/collision";
import { LOOK } from "./look";
import { DEFAULT_XRAY } from "../contracts";
import { readDressingPick } from "@hearth/look/props/dressing-selection";
import { buildVisitProps } from "@hearth/scene";
import { furnishingFixture } from "../props/fixtures";
import { buildOpenings } from "../build/openings";
import { Pieces } from "../build/mesh";
import { createFinishResolver } from "@/systems/finishes/resolve";
import { compiledFor, walkWorldOf, wallsAroundRooms } from "../build/compiled-sync";

const editor = vi.hoisted(() => ({ selection: [] as string[], activeLevelId: "ground", select: vi.fn(), setLevel: vi.fn(), setHover: vi.fn(), agentHighlights: [], clearAgentHighlights: vi.fn() }));
vi.mock("@/editor/store", () => ({ useEditorStore: { getState: () => editor } }));

describe("walkthrough input and publication", () => {
  let navigation: ExploreNavigation;
  let wrapper: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let lockedElement: Element | null;
  let clean: () => void;
  let model: HouseModel;
  let reducedMotion: boolean;
  let assembly: SceneAssembly;
  let camera: PerspectiveCamera;
  let lights: ExploreLight[];
  const frames = (seconds: number) => { for (let i = 0; i < Math.ceil(seconds * 60); i++) navigation.tick(1 / 60, 10000 + i * 1000 / 60); navigation.resetClock(); navigation.tick(0, 20000); };
  const pointer = (type: string, id: number, x: number, y: number, touch = false) => {
    const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true });
    Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: touch ? "touch" : "mouse" } });
    canvas.dispatchEvent(event);
  };
  /** Architect's mouse: a click captures it for looking. */
  const enableMouseCapture = () => {
    useExploreStore.getState().setMouseLook("capture");
    canvas.requestPointerLock = vi.fn(() => {
      lockedElement = canvas;
      document.dispatchEvent(new Event("pointerlockchange"));
    }) as unknown as HTMLCanvasElement["requestPointerLock"];
    document.exitPointerLock = vi.fn(() => {
      lockedElement = null;
      document.dispatchEvent(new Event("pointerlockchange"));
    });
  };

  /** A tap on floor waits this long to learn whether it is half of a double-tap. */
  const later = () => vi.advanceTimersByTime(500);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    vi.clearAllMocks(); editor.selection = []; editor.activeLevelId = "ground";
    lockedElement = null;
    Object.defineProperty(document, "pointerLockElement", { configurable: true, get: () => lockedElement });
    useExploreStore.getState().resetVisit(); useExploreStore.getState().setNavMode("walk");
    reducedMotion = false;
    lights = [];
    model = createEmptyHouse();
    model.levels = [{ id: "ground", name: "Ground", elevationMm: 0, heightMm: 3000, order: 0 }];
    model.elements.room = { id: "room", kind: "room", systemId: "architecture", levelId: "ground", roomType: "living", polygon: [{ x: -5000, y: -5000 }, { x: 5000, y: -5000 }, { x: 5000, y: 5000 }, { x: -5000, y: 5000 }] };
    model = wallsAroundRooms(model, { centred: true });
    const batches = assemblePieces([{ elementId: "room", levelId: "ground", surface: "floor", layer: "floor", material: { look: "wood-oak" }, geometry: new PlaneGeometry(10, 10).rotateX(-Math.PI / 2), castShadow: false, receiveShadow: true }]);
    for (const batch of batches) buildBatchBvh(batch.geometry);
    const material = new MeshStandardMaterial();
    assembly = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} });
    assembly.group.updateMatrixWorld(true);
    wrapper = document.createElement("div"); wrapper.tabIndex = 0;
    canvas = document.createElement("canvas"); wrapper.append(canvas); document.body.append(wrapper);
    canvas.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) });
    canvas.setPointerCapture = () => {}; canvas.hasPointerCapture = () => false;
    camera = new PerspectiveCamera(68, 800 / 600, 0.06, 100);
    navigation = new ExploreNavigation(camera, canvas, wrapper, () => ({ model, walk: walkWorldOf(model), assembly, build: { lights } }), vi.fn(), () => reducedMotion);
    navigation.navigate({ kind: "point", at: { x: 0, y: 0, levelId: "ground" }, lookAt: { x: 0, y: -2500, levelId: "ground", heightMm: 0 } }, 0.1);
    frames(0.2);
    clean = () => { navigation.dispose(); assembly.dispose(); material.dispose(); for (const batch of batches) disposeBatch(batch); wrapper.remove(); };
  });
  afterEach(() => { vi.useRealTimers(); clean(); useExploreStore.getState().setMouseLook("drag"); useExploreStore.getState().resetVisit(); useExploreStore.getState().setXray(DEFAULT_XRAY); Reflect.deleteProperty(document, "pointerLockElement"); Reflect.deleteProperty(document, "exitPointerLock"); });

  const upperFloor = () => {
    model.levels.push({ id: "upper", name: "Upper", elevationMm: 3000, heightMm: 3000, order: 1 });
    model.elements.upperRoom = { id: "upperRoom", kind: "room", systemId: "architecture", levelId: "upper", roomType: "hall", polygon: [{ x: -5000, y: -5000 }, { x: 5000, y: -5000 }, { x: 5000, y: 5000 }, { x: -5000, y: 5000 }] };
    model = wallsAroundRooms(model, { centred: true });
  };

  it("picks the generated floor plant rather than the room behind it", () => {
    const built = buildVisitProps(compiledFor(model), "ground", { finishes: createFinishResolver(model), quality: "smooth" });
    const pot = built.pieces.find(piece => readDressingPick(piece.elementId)?.label === "Floor plant" && piece.surface === "body")!;
    expect(pot).toBeDefined();
    pot.geometry.computeBoundingBox();
    const at = pot.geometry.boundingBox!.getCenter(new Vector3());
    const batches = assemblePieces([...built.pieces, { elementId: "room", levelId: "ground", surface: "floor", layer: "floor",
      material: { look: "wood-oak" }, geometry: new PlaneGeometry(10, 10).rotateX(-Math.PI / 2), castShadow: false, receiveShadow: true }]);
    const original = assembly;
    const material = new MeshStandardMaterial();
    assembly = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} });
    try {
      camera.position.copy(at).add(new Vector3(0.4, 1.35, 0.4));
      camera.lookAt(at);
      const hit = navigation.pick();
      expect(hit?.elementId).toBe(pot.elementId);
      expect(readDressingPick(hit!.elementId)).toMatchObject({ roomId: "room", kind: "plant", label: "Floor plant" });
    } finally {
      assembly.dispose();
      assembly = original;
      material.dispose();
      batches.forEach(disposeBatch);
    }
  });

  it("cancels a move onto a storey the current house no longer holds", () => {
    upperFloor();
    navigation.navigate({ kind: "point", at: { x: 0, y: 0, levelId: "upper" } }, 1);
    expect(navigation.destinationLevelId).toBe("upper");
    model = { ...model, levels: model.levels.filter((level) => level.id !== "upper"), elements: Object.fromEntries(Object.entries(model.elements).filter(([, el]) => el.levelId !== "upper")) };
    navigation.followHouse();
    frames(1.2);
    expect(navigation.destinationLevelId).toBeNull();
    expect(navigation.pose.levelId).toBe("ground");
  });

  it("walks through hidden furniture, lets the body exit when shown, and blocks returning by wheel", () => {
    model.elements.table = { ...furnishingFixture("coffee-table"), id: "table", levelId: "ground", position: { x: 0, y: -2000 }, widthMm: 2000, depthMm: 2000, heightMm: 600 };
    useExploreStore.getState().setEmpty(true);
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true }));
    frames(1);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w", bubbles: true }));
    window.dispatchEvent(new Event("blur"));
    const inside = { x: navigation.pose.x, z: navigation.pose.z };
    expect(inside.z).toBeLessThan(-1);
    expect(inside.z).toBeGreaterThan(-3);
    useExploreStore.getState().setEmpty(false);
    navigation.tick(0, 30000);
    expect({ x: navigation.pose.x, z: navigation.pose.z }).toEqual(inside);
    // The table's far edge is at z = -3: once clear of it, the body cannot come back in.
    const clear = -3 - LOOK.walk.radius + 1e-9;
    for (let i = 0; i < 5; i++) canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
    expect(navigation.pose.z).toBeLessThan(clear);
    for (let i = 0; i < 10; i++) canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true }));
    expect(navigation.pose.z).toBeLessThanOrEqual(clear);
  });

  it("turns on ← and →, so walking never needs the mouse", () => {
    const yaw = navigation.pose.yaw, start = { x: navigation.pose.x, z: navigation.pose.z };
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    frames(0.5);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowLeft", bubbles: true }));
    expect(navigation.pose.yaw).toBeGreaterThan(yaw + 0.5);
    expect(Math.hypot(navigation.pose.x - start.x, navigation.pose.z - start.z)).toBeLessThan(0.01);
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    frames(0.5);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
    frames(0.5);
    expect(navigation.pose.yaw).toBeCloseTo(yaw, 1);
  });

  it("looks around on a two-finger swipe and walks on a pinch", () => {
    const yaw = navigation.pose.yaw, z = navigation.pose.z;
    for (let i = 0; i < 10; i++) canvas.dispatchEvent(new WheelEvent("wheel", { deltaX: -20, deltaY: 0, bubbles: true }));
    frames(0.5);
    expect(navigation.pose.yaw).toBeLessThan(yaw - 0.2);
    expect(navigation.pose.z).toBeCloseTo(z);
    const facing = navigation.pose.yaw;
    const before = { x: navigation.pose.x, z: navigation.pose.z };
    for (let i = 0; i < 10; i++) canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -4, ctrlKey: true, bubbles: true }));
    const walked = { x: navigation.pose.x - before.x, z: navigation.pose.z - before.z };
    expect(Math.hypot(walked.x, walked.z)).toBeGreaterThan(0.8);
    // Forward is the way the camera faces.
    expect(-Math.sin(facing) * walked.x - Math.cos(facing) * walked.z).toBeGreaterThan(0);
  });

  it("immediately teleports an enclosed camera when furniture is shown and keeps the view stable afterwards", () => {
    useExploreStore.getState().setEmpty(true);
    model.elements.cabinet = { ...furnishingFixture("wardrobe"), id: "cabinet", levelId: "ground", widthMm: 2000, depthMm: 2000, heightMm: 2300 };
    const eyeY = navigation.pose.eyeY, yaw = navigation.pose.yaw;
    useExploreStore.getState().setEmpty(false);
    const landed = { x: navigation.pose.x, z: navigation.pose.z };
    expect(Math.hypot(landed.x, landed.z)).toBeGreaterThan(1 + LOOK.walk.radius);
    expect(camera.position.toArray()).toEqual([landed.x, eyeY, landed.z]);
    frames(0.2);
    expect(navigation.pose).toMatchObject({ ...landed, yaw });
    expect(navigation.pose.eyeY).toBeCloseTo(eyeY);
    expect(useExploreStore.getState().pose?.position[0]).toBeCloseTo(landed.x);
    expect(useExploreStore.getState().pose?.position[1]).toBeCloseTo(eyeY);
    expect(useExploreStore.getState().pose?.position[2]).toBeCloseTo(landed.z);
  });

  it("honours the latest destination requested before the house finishes opening", () => {
    upperFloor();
    useExploreStore.getState().requestNav({ kind: "room", roomId: "room" });
    useExploreStore.getState().requestNav({ kind: "room", roomId: "upperRoom" });
    navigation.enter();
    frames(5);
    expect(navigation.pose.levelId).toBe("upper");
    expect(navigation.pose.roomId).toBe("upperRoom");
  });

  it("keeps the same view when a rebuilt house still supports the walker", () => {
    const previous = walkWorldOf(model);
    const pose = { ...navigation.pose };
    upperFloor();
    navigation.reconcileWalk(previous);
    expect(navigation.pose).toEqual(pose);
  });

  it("finds a clear indoor position when the walker's room and storey disappear", () => {
    const previous = walkWorldOf(model);
    upperFloor();
    model.levels = model.levels.filter(level => level.id === "upper");
    model.elements = Object.fromEntries(Object.entries(model.elements).filter(([, el]) => el.levelId === "upper"));
    navigation.reconcileWalk(previous);
    frames(0.2);
    expect(navigation.pose).toMatchObject({ levelId: "upper", roomId: "upperRoom", eyeY: 3 + LOOK.walk.eye });
    expect(canStandAt(navigation.pose, walkWorldOf(model).colliders, { levelId: "upper", outdoors: false, bodyRadius: LOOK.walk.radius })).toBe(true);
  });

  it("restores the same indoor position after a temporary empty building", () => {
    const previous = walkWorldOf(model);
    const original = model;
    const pose = { ...navigation.pose };
    model = { ...original, elements: {} };
    const empty = walkWorldOf(model);
    navigation.reconcileWalk(previous);
    frames(0.2);
    expect(navigation.pose).toMatchObject({ x: pose.x, z: pose.z, levelId: null, eyeY: empty.groundY + LOOK.walk.eye });
    model = original;
    navigation.reconcileWalk(empty);
    frames(0.2);
    expect(navigation.pose).toMatchObject({ x: pose.x, z: pose.z, levelId: pose.levelId, roomId: pose.roomId, vx: 0, vz: 0 });
    expect(navigation.pose.feetY).toBeCloseTo(pose.feetY, 9);
    expect(navigation.pose.eyeY).toBeCloseTo(pose.eyeY, 9);
  });

  it.each(["button", "slider", "switch"])("leaves keyboard input to a focused %s", (role) => {
    const control = document.createElement(role === "button" ? "button" : "div");
    if (role !== "button") control.setAttribute("role", role);
    wrapper.append(control);
    const key = new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true });
    control.dispatchEvent(key);
    frames(0.5);
    expect(key.defaultPrevented).toBe(false);
    expect(navigation.pose.z).toBeCloseTo(0);
  });

  it("prepares both X-ray floors before moving and publishes the new floor on the arrival frame", () => {
    upperFloor();
    useExploreStore.getState().setXray({ on: true });
    const setXray = vi.spyOn(assembly, "setXray");
    const before = useExploreStore.getState().pose;
    navigation.navigate({ kind: "room", roomId: "upperRoom" });
    expect(setXray).toHaveBeenLastCalledWith(useExploreStore.getState().xray, "ground", "upper");
    expect(useExploreStore.getState().xrayLevelIds).toEqual(["ground", "upper"]);
    navigation.tick(1 / 60, 20016);
    expect(useExploreStore.getState().pose).toBe(before);
    navigation.tick(1.2, 20032);
    expect(setXray).toHaveBeenLastCalledWith(useExploreStore.getState().xray, "upper", null);
    expect(useExploreStore.getState().pose?.levelId).toBe("upper");
    expect(useExploreStore.getState().xrayLevelIds).toEqual(["upper"]);
    const scope = useExploreStore.getState().xrayLevelIds;
    navigation.tick(1 / 60, 20048);
    expect(useExploreStore.getState().xrayLevelIds).toBe(scope);
  });

  it("drops a cancelled or superseded destination from the X-ray scope", () => {
    upperFloor();
    const setXray = vi.spyOn(assembly, "setXray");
    navigation.navigate({ kind: "room", roomId: "upperRoom" });
    navigation.navigate({ kind: "room", roomId: "room" });
    expect(useExploreStore.getState().xrayLevelIds).toEqual(["ground"]);
    navigation.navigate({ kind: "room", roomId: "upperRoom" });
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true }));
    navigation.tick(1 / 60, 20016);
    expect(navigation.destinationLevelId).toBeNull();
    expect(setXray).toHaveBeenLastCalledWith(useExploreStore.getState().xray, "ground", null);
    expect(useExploreStore.getState().xrayLevelIds).toEqual(["ground"]);
  });

  it("applies X-ray before drawing an instant floor move", () => {
    upperFloor(); reducedMotion = true;
    useExploreStore.getState().setXray({ on: true });
    const setXray = vi.spyOn(assembly, "setXray"), tick = vi.spyOn(assembly, "tick");
    navigation.navigate({ kind: "room", roomId: "upperRoom" });
    expect(setXray).toHaveBeenLastCalledWith(useExploreStore.getState().xray, "upper", null);
    expect(tick).toHaveBeenLastCalledWith(LOOK.xray.fadeSeconds);
    expect(useExploreStore.getState().xrayLevelIds).toEqual(["upper"]);
  });

  it.each([false, true])("arrives clear of walls on another floor without a later sideways correction (reduced motion: %s)", (instant) => {
    reducedMotion = instant;
    model.levels.push({ id: "upper", name: "Upper", elevationMm: 3000, heightMm: 3000, order: 1 });
    model.elements.upperRoom = { id: "upperRoom", kind: "room", systemId: "architecture", levelId: "upper", roomType: "hall", polygon: [{ x: -5000, y: -5000 }, { x: 5000, y: -5000 }, { x: 5000, y: 5000 }, { x: -5000, y: 5000 }] };
    model.elements.wall = { id: "wall", kind: "wall", systemId: "architecture", levelId: "upper", a: { x: -3000, y: 0 }, b: { x: 3000, y: 0 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "partition" };
    model = wallsAroundRooms(model, { centred: true });
    useExploreStore.getState().requestNav({ kind: "room", roomId: "upperRoom" });
    if (!instant) navigation.tick(2, 30000);
    const landed = { x: navigation.pose.x, z: navigation.pose.z };
    expect(canStandAt(landed, walkWorldOf(model).colliders, { levelId: "upper", outdoors: false, bodyRadius: LOOK.walk.radius })).toBe(true);
    navigation.tick(1 / 60, 30100);
    expect(navigation.pose.levelId).toBe("upper");
    expect(navigation.pose.x).toBeCloseTo(landed.x, 8);
    expect(navigation.pose.z).toBeCloseTo(landed.z, 8);
    frames(0.3);
    expect(navigation.pose.x).toBeCloseTo(landed.x, 8);
    expect(navigation.pose.z).toBeCloseTo(landed.z, 8);
  });

  it("captures on the first click, looks without dragging, and selects at the crosshair on the release click", () => {
    enableMouseCapture();
    pointer("pointerdown", 1, 50, 50); pointer("pointerup", 1, 50, 50);
    expect(document.pointerLockElement).toBe(canvas);
    expect(useExploreStore.getState().pointerLocked).toBe(true);
    expect(editor.select).not.toHaveBeenCalled();
    const yaw = navigation.pose.yaw;
    const move = new MouseEvent("mousemove", { bubbles: true });
    Object.defineProperties(move, { movementX: { value: 40 }, movementY: { value: 0 } });
    document.dispatchEvent(move);
    frames(0.3);
    expect(navigation.pose.yaw).toBeLessThan(yaw);
    const pick = vi.spyOn(navigation, "pick");
    pointer("pointerdown", 2, 799, 1); pointer("pointerup", 2, 799, 1);
    expect(pick).toHaveBeenLastCalledWith();
    expect(useExploreStore.getState().picked).toMatchObject({ elementId: "room", surface: "floor" });
    expect(editor.select).toHaveBeenCalledExactlyOnceWith(["room"]);
    expect(document.pointerLockElement).toBeNull();
    expect(useExploreStore.getState().pointerLocked).toBe(false);
  });

  it.each([
    ["capture", "furniture", false],
    ["drag", "fixture", false],
    ["capture", "fixture", true],
  ] as const)("picks %s-mode %s with a still press and looks with a drag (touch: %s)", (mouseLook, layer, touch) => {
    if (mouseLook === "capture") enableMouseCapture();
    const hit = { elementId: "object", layer, point: [0, 1, -2] as [number, number, number], distanceM: 2 };
    vi.spyOn(navigation, "pick").mockReturnValue(hit);
    const yaw = navigation.pose.yaw;
    pointer("pointerdown", 1, 300, 200, touch);
    pointer("pointermove", 1, 302, 201, touch);
    pointer("pointerup", 1, 302, 201, touch);
    frames(0.2);
    expect(editor.select).toHaveBeenCalledExactlyOnceWith(["object"]);
    expect(useExploreStore.getState().picked).toEqual(hit);
    expect(document.pointerLockElement).toBeNull();
    expect(navigation.pose.yaw).toBe(yaw);
    pointer("pointerdown", 2, 300, 200, touch);
    pointer("pointermove", 2, 365, 201, touch);
    pointer("pointerup", 2, 365, 201, touch);
    frames(0.3);
    expect(navigation.pose.yaw).toBeLessThan(yaw);
    expect(editor.select).toHaveBeenCalledTimes(1);
    expect(document.pointerLockElement).toBeNull();
  });

  it("refreshes the looking point while moving across the same surface", () => {
    const hit = { elementId: "room", surface: "floor" as const, point: [0, 0, 0] as [number, number, number], distanceM: 2 };
    const pick = vi.spyOn(navigation, "pick").mockReturnValue(hit);
    navigation.tick(0, 30000);
    const moved = { ...hit, point: [2, 0, 1] as [number, number, number] };
    pick.mockReturnValue(moved);
    navigation.tick(0, 31000);
    expect(useExploreStore.getState().lookingAt).toBe(moved);
  });

  it("does not pick or publish a hover highlight when the mouse moves", () => {
    editor.setHover.mockClear();
    const pick = vi.spyOn(navigation, "pick");
    pointer("pointermove", 1, 400, 300);
    expect(pick).not.toHaveBeenCalled();
    expect(editor.setHover).not.toHaveBeenCalled();
    expect(editor.select).not.toHaveBeenCalled();
  });

  it("releases on Esc and stops held movement without selecting", () => {
    enableMouseCapture();
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    expect(document.pointerLockElement).toBe(canvas);
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true }));
    frames(0.2);
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    const z = navigation.pose.z;
    frames(0.3);
    expect(navigation.pose.z).toBeCloseTo(z);
    expect(document.pointerLockElement).toBeNull();
    expect(useExploreStore.getState().pointerLocked).toBe(false);
    expect(editor.select).not.toHaveBeenCalled();
  });

  it("releases on focus loss and cleanup", () => {
    enableMouseCapture();
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    expect(document.pointerLockElement).toBe(canvas);
    window.dispatchEvent(new Event("blur"));
    expect(document.pointerLockElement).toBeNull();
    pointer("pointerdown", 2, 400, 300);
    navigation.dispose();
    expect(document.pointerLockElement).toBeNull();
    expect(useExploreStore.getState().pointerLocked).toBe(false);
  });

  it("pauses hidden views, releases held input, and resumes at the same position", () => {
    enableMouseCapture();
    pointer("pointerdown", 1, 400, 300);
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true }));
    frames(0.2);
    navigation.setActive(false);
    const pose = { ...navigation.pose };
    const published = useExploreStore.getState().pose;
    editor.setLevel.mockClear();
    frames(2);
    expect(navigation.pose).toEqual(pose);
    expect(useExploreStore.getState().pose).toBe(published);
    expect(editor.setLevel).not.toHaveBeenCalled();
    expect(document.pointerLockElement).toBeNull();
    expect(useExploreStore.getState().pointerLocked).toBe(false);
    const key = new KeyboardEvent("keydown", { key: "w", bubbles: true, cancelable: true });
    wrapper.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
    pointer("pointerdown", 2, 400, 300);
    expect(document.pointerLockElement).toBeNull();
    navigation.setActive(true);
    expect(document.activeElement).toBe(wrapper);
    frames(0.2);
    expect(navigation.pose.z).toBeCloseTo(pose.z);
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true }));
    frames(0.5);
    expect(navigation.pose.z).toBeLessThan(pose.z - 0.5);
  });

  it("keeps touch gestures available when mouse capture is supported", () => {
    enableMouseCapture();
    pointer("pointerdown", 1, 400, 300, true); pointer("pointerup", 1, 400, 300, true);
    later();
    expect(canvas.requestPointerLock).not.toHaveBeenCalled();
    expect(useExploreStore.getState().picked?.elementId).toBe("room");
  });

  it("leaves focus where a pick put it instead of letting the press take it back", () => {
    const press = new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true });
    canvas.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  });

  it("falls back to drag and click when mouse capture is refused", async () => {
    canvas.requestPointerLock = vi.fn(() => Promise.reject(new Error("Unavailable")));
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    await Promise.resolve(); await Promise.resolve();
    later();
    pointer("pointerdown", 2, 400, 300); pointer("pointerup", 2, 400, 300);
    later();
    expect(useExploreStore.getState().picked?.elementId).toBe("room");
    expect(useExploreStore.getState().pointerLocked).toBe(false);
  });

  it("in Simple looks by dragging the mouse, picks on a click and walks on a double-click, never taking the mouse", () => {
    enableMouseCapture();
    useExploreStore.getState().setMouseLook("drag");
    expect(canvas.style.cursor).toBe("grab");
    const yaw = navigation.pose.yaw;
    pointer("pointerdown", 1, 400, 300); pointer("pointermove", 1, 460, 300);
    expect(canvas.style.cursor).toBe("grabbing");
    pointer("pointerup", 1, 460, 300);
    frames(0.5);
    expect(canvas.requestPointerLock).not.toHaveBeenCalled();
    expect(navigation.pose.yaw).not.toBeCloseTo(yaw, 2);
    expect(canvas.style.cursor).toBe("grab");
    expect(useExploreStore.getState().picked).toBeNull();
    pointer("pointerdown", 2, 400, 450); pointer("pointerup", 2, 400, 450);
    later();
    expect(useExploreStore.getState().picked?.elementId).toBe("room");
    expect(document.pointerLockElement).toBeNull();
    const at = { x: navigation.pose.x, z: navigation.pose.z };
    pointer("pointerdown", 3, 400, 450); pointer("pointerup", 3, 400, 450);
    pointer("pointerdown", 4, 400, 450); pointer("pointerup", 4, 400, 450);
    frames(1.5);
    expect(Math.hypot(navigation.pose.x - at.x, navigation.pose.z - at.z)).toBeGreaterThan(0.5);
  });

  it("switches a light with a click or a tap on it instead of picking it, and names the hand in use", () => {
    const action = { kind: "light" as const, ids: ["lamp"], label: "Turn on" };
    vi.spyOn(navigation, "interactionHint").mockReturnValue({ action, hit: { elementId: "lamp", point: [0, 1, -1], normal: [0, 0, 1], distanceM: 1 }, mesh: assembly.pickMeshes[0]!, localPoint: new Vector3() });
    const lamp = () => assembly.interactions.lights.get("lamp");
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    const first = lamp();
    expect(first).toBeTypeOf("boolean");
    expect(useExploreStore.getState().picked).toBeNull();
    expect(navigation.interactionVerb).toBe("Click");
    later();
    pointer("pointerdown", 2, 400, 300, true); pointer("pointerup", 2, 400, 300, true);
    expect(lamp()).toBe(!first);
    expect(navigation.interactionVerb).toBe("Tap");
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true }));
    expect(navigation.interactionVerb).toBe("Press E");
  });

  describe("one tap or two", () => {
    const tap = (id: number, x: number, y: number, touch: boolean) => { pointer("pointerdown", id, x, y, touch); pointer("pointerup", id, x, y, touch); };
    for (const touch of [false, true]) {
      const kind = touch ? "finger" : "mouse";
      it(`${kind}: a single tap on the floor shows what it picked at once, and the card cannot catch a second tap until the double-tap time is over`, () => {
        tap(1, 400, 450, touch);
        expect(useExploreStore.getState().picked).toMatchObject({ elementId: "room", surface: "floor" });
        expect(useExploreStore.getState().settlingTap).toBe(true);
        vi.advanceTimersByTime(399);
        expect(useExploreStore.getState().settlingTap).toBe(true);
        vi.advanceTimersByTime(2);
        expect(useExploreStore.getState().settlingTap).toBe(false);
        expect(useExploreStore.getState().picked).toMatchObject({ elementId: "room" });
      });

      for (const gap of [80, 250, 350, 390]) {
        it(`${kind}: a double tap ${gap} ms apart on the floor walks there and takes back what the first tap showed`, () => {
          const start = navigation.pose.z;
          tap(1, 400, 450, touch);
          expect(useExploreStore.getState().picked).not.toBeNull();
          vi.advanceTimersByTime(gap);
          tap(2, 402, 452, touch);
          expect(useExploreStore.getState().picked).toBeNull();
          expect(useExploreStore.getState().settlingTap).toBe(false);
          later();
          expect(useExploreStore.getState().picked).toBeNull();
          frames(1.5);
          expect(Math.abs(navigation.pose.z - start)).toBeGreaterThan(0.5);
        });
      }

      it(`${kind}: a double tap on a lamp switches it once`, () => {
        const action = { kind: "light" as const, ids: ["lamp"], label: "Turn on" };
        vi.spyOn(navigation, "interactionHint").mockReturnValue({ action, hit: { elementId: "lamp", point: [0, 1, -1], normal: [0, 0, 1], distanceM: 1 }, mesh: assembly.pickMeshes[0]!, localPoint: new Vector3() });
        const lamp = () => assembly.interactions.lights.get("lamp");
        tap(1, 400, 300, touch);
        const once = lamp();
        vi.advanceTimersByTime(350);
        tap(2, 400, 300, touch);
        later();
        expect(lamp()).toBe(once);
        expect(useExploreStore.getState().picked).toBeNull();
        // Later, a tap is a new gesture and switches it again.
        tap(3, 400, 300, touch);
        expect(lamp()).toBe(!once);
      });
    }

    it("a slow second tap is two single taps: the first is shown, the second picks again", () => {
      tap(1, 400, 450, false);
      later();
      expect(useExploreStore.getState().picked?.elementId).toBe("room");
      useExploreStore.getState().setPicked(null);
      const z = navigation.pose.z;
      tap(2, 400, 450, false);
      expect(useExploreStore.getState().picked?.elementId).toBe("room");
      later();
      frames(0.5);
      expect(navigation.pose.z).toBeCloseTo(z, 2);
    });

    it("two taps in different places are two picks, not a walk", () => {
      tap(1, 400, 450, false);
      const z = navigation.pose.z;
      tap(2, 600, 300, false);
      expect(useExploreStore.getState().picked?.elementId).toBe("room");
      frames(0.5);
      expect(navigation.pose.z).toBeCloseTo(z, 2);
    });

    it("choosing the tape right after a tap on the floor drops that tap at once, so it is neither the tape's first end nor half of a double-tap", () => {
      tap(1, 400, 450, false);
      vi.advanceTimersByTime(100);
      useExploreStore.getState().setTool("measure");
      // Nothing waits any more: the cancellation is immediate, not after the window.
      expect(useExploreStore.getState().settlingTap).toBe(false);
      expect(useExploreStore.getState().measureFrom).toBeNull();
      expect(useExploreStore.getState().annotations).toHaveLength(0);
      // A second tap inside what would have been the window is a first end of its own.
      vi.advanceTimersByTime(100);
      const z = navigation.pose.z;
      tap(2, 402, 452, false);
      expect(useExploreStore.getState().measureFrom).not.toBeNull();
      frames(0.5);
      expect(navigation.pose.z).toBeCloseTo(z, 2);
    });

    it("a floor change asked for after a tap is not replaced by a second tap close to the first", () => {
      upperFloor();
      tap(1, 400, 450, false);
      vi.advanceTimersByTime(50);
      navigation.navigate({ kind: "room", roomId: "upperRoom" });
      expect(useExploreStore.getState().settlingTap).toBe(false);
      vi.advanceTimersByTime(145);
      tap(2, 402, 452, false);
      frames(2);
      expect(navigation.pose.levelId).toBe("upper");
      expect(navigation.pose.eyeY).toBeGreaterThan(2);
    });

    it("two taps are a double only when the floor and the view are the same", () => {
      upperFloor();
      tap(1, 400, 450, false);
      // The person turns the view a little before the second tap: it is a new tap, not the second half of one.
      pointer("pointerdown", 7, 300, 200); pointer("pointermove", 7, 380, 200); pointer("pointerup", 7, 380, 200);
      frames(0.5);
      const z = navigation.pose.z;
      tap(2, 402, 452, false);
      frames(0.5);
      expect(navigation.pose.z).toBeCloseTo(z, 2);
      expect(useExploreStore.getState().picked).not.toBeNull();
    });

    it("Architect, mouse captured: a double click on a lamp switches it once and keeps the mouse", () => {
      enableMouseCapture();
      const action = { kind: "light" as const, ids: ["lamp"], label: "Turn on" };
      vi.spyOn(navigation, "interactionHint").mockReturnValue({ action, hit: { elementId: "lamp", point: [0, 1, -1], normal: [0, 0, 1], distanceM: 1 }, mesh: assembly.pickMeshes[0]!, localPoint: new Vector3() });
      const lamp = () => assembly.interactions.lights.get("lamp");
      pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
      expect(document.pointerLockElement).toBe(canvas);
      pointer("pointerdown", 2, 400, 300); pointer("pointerup", 2, 400, 300);
      const once = lamp();
      expect(once).toBeTypeOf("boolean");
      vi.advanceTimersByTime(150);
      pointer("pointerdown", 3, 400, 300); pointer("pointerup", 3, 400, 300);
      expect(lamp()).toBe(once);
      expect(document.pointerLockElement).toBe(canvas);
      // A later click is a new gesture.
      vi.advanceTimersByTime(500);
      pointer("pointerdown", 4, 400, 300); pointer("pointerup", 4, 400, 300);
      expect(lamp()).toBe(!once);
    });

    it("Architect, mouse captured: a click on a different lamp right after the first still switches it", () => {
      enableMouseCapture();
      const action = { kind: "light" as const, ids: ["lamp"], label: "Turn on" };
      const hint = (id: string) => ({ action: { ...action, ids: [id] }, hit: { elementId: id, point: [0, 1, -1] as [number, number, number], normal: [0, 0, 1] as [number, number, number], distanceM: 1 }, mesh: assembly.pickMeshes[0]!, localPoint: new Vector3() });
      const look = vi.spyOn(navigation, "interactionHint");
      pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
      expect(document.pointerLockElement).toBe(canvas);
      look.mockReturnValue(hint("lampA"));
      pointer("pointerdown", 2, 400, 300); pointer("pointerup", 2, 400, 300);
      const a = assembly.interactions.lights.get("lampA");
      expect(a).toBeTypeOf("boolean");
      vi.advanceTimersByTime(150);
      look.mockReturnValue(hint("lampB"));
      pointer("pointerdown", 3, 400, 300); pointer("pointerup", 3, 400, 300);
      expect(assembly.interactions.lights.get("lampB")).toBeTypeOf("boolean");
      expect(assembly.interactions.lights.get("lampA")).toBe(a);
      // The same lamp again, quickly, is still half of a double click.
      vi.advanceTimersByTime(100);
      const b = assembly.interactions.lights.get("lampB");
      pointer("pointerdown", 4, 400, 300); pointer("pointerup", 4, 400, 300);
      expect(assembly.interactions.lights.get("lampB")).toBe(b);
    });
  });

  it("blinks to another floor instead of gliding through the ceiling", () => {
    upperFloor();
    const veil = wrapper.querySelector<HTMLElement>("[data-hearth-walk-veil]")!;
    expect(veil.style.visibility).toBe("hidden");
    const start = navigation.pose.eyeY;
    navigation.navigate({ kind: "room", roomId: "upperRoom" });
    navigation.tick(0.15, 20016);
    // The view darkens where the person stands...
    expect(Number(veil.style.opacity)).toBeGreaterThan(0.5);
    expect(navigation.pose.eyeY).toBe(start);
    // ...the camera moves while it is dark...
    navigation.tick(0.15, 20032);
    expect(Number(veil.style.opacity)).toBeGreaterThan(0.9);
    expect(navigation.pose.eyeY).toBeGreaterThan(start + 2);
    // ...and the view clears on the new floor.
    navigation.tick(0.5, 20048);
    expect(veil.style.opacity).toBe("0");
    expect(veil.style.visibility).toBe("hidden");
    expect(navigation.pose.levelId).toBe("upper");
  });

  it("blinks past a wall but glides across an open room", () => {
    model.elements.wall = { id: "wall", kind: "wall", systemId: "architecture", levelId: "ground", a: { x: -5000, y: -1000 }, b: { x: 5000, y: -1000 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "partition" };
    const veil = wrapper.querySelector<HTMLElement>("[data-hearth-walk-veil]")!;
    navigation.navigate({ kind: "point", at: { x: 2000, y: 2500, levelId: "ground" } });
    navigation.tick(0.2, 20016);
    expect(veil.style.opacity).toBe("0");
    expect(navigation.pose.z).toBeGreaterThan(0.05);
    navigation.tick(1.2, 20032);
    navigation.navigate({ kind: "point", at: { x: 0, y: -3000, levelId: "ground" } });
    navigation.tick(0.2, 20048);
    expect(Number(veil.style.opacity)).toBeGreaterThan(0.5);
    navigation.tick(1, 20064);
    expect(navigation.pose.z).toBeCloseTo(-3, 1);
    expect(veil.style.opacity).toBe("0");
  });

  it("uses a tap for the tape instead of selecting", () => {
    useExploreStore.getState().setTool("measure");
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    expect(useExploreStore.getState().picked).toBeNull();
    expect(useExploreStore.getState().measureFrom).toMatchObject({ elementId: "room", surface: "floor" });
    expect(editor.select).toHaveBeenCalledWith([]);
    pointer("pointermove", 1, 500, 280);
    expect(useExploreStore.getState().measureHover?.elementId).toBe("room");
    pointer("pointerdown", 2, 400, 300); pointer("pointerup", 2, 400, 300);
    expect(useExploreStore.getState().annotations).toHaveLength(1);
    expect(useExploreStore.getState().annotations[0]).toMatchObject({ type: "measure" });
    expect(useExploreStore.getState().picked).toBeNull();
  });

  it("does not start or finish a tape with the other mouse button", () => {
    useExploreStore.getState().setTool("measure");
    const click = (type: string, button: number) => {
      const event = new MouseEvent(type, { clientX: 400, clientY: 300, button, bubbles: true });
      Object.defineProperties(event, { pointerId: { value: 9 }, pointerType: { value: "mouse" } });
      canvas.dispatchEvent(event);
    };
    click("pointerdown", 2); click("pointerup", 2);
    expect(useExploreStore.getState().measureFrom).toBeNull();
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    expect(useExploreStore.getState().measureFrom).toBeTruthy();
    click("pointerdown", 2); click("pointerup", 2);
    expect(useExploreStore.getState().annotations).toHaveLength(0);
    expect(useExploreStore.getState().measureFrom).toBeTruthy();
  });

  it("keeps the stretching tape on the pointer after the view moves", () => {
    useExploreStore.getState().setTool("measure");
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    const before = useExploreStore.getState().measureHover?.point?.slice();
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true }));
    frames(0.6);
    const after = useExploreStore.getState().measureHover?.point;
    expect(before).toBeTruthy();
    expect(after).toBeTruthy();
    expect(after!.some((value, index) => Math.abs(value - before![index]!) > 0.05)).toBe(true);
  });

  const mouse = (type: string, id: number, x: number, y: number, button: number) => {
    const event = new MouseEvent(type, { clientX: x, clientY: y, button, bubbles: true });
    Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: "mouse" } });
    canvas.dispatchEvent(event);
  };

  it("measures with the crosshair while the mouse stays captured and the person walks", () => {
    enableMouseCapture();
    useExploreStore.getState().setTool("measure");
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    expect(document.pointerLockElement).toBe(canvas);
    expect(useExploreStore.getState().measureFrom).toBeNull();
    pointer("pointerdown", 2, 10, 10); pointer("pointerup", 2, 10, 10);
    const from = useExploreStore.getState().measureFrom;
    expect(from).toMatchObject({ elementId: "room", surface: "floor" });
    expect(document.pointerLockElement).toBe(canvas);
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true }));
    frames(0.6);
    const hover = useExploreStore.getState().measureHover!;
    expect(Math.hypot(hover.point[0] - from!.point[0], hover.point[2] - from!.point[2])).toBeGreaterThan(0.5);
    expect(document.pointerLockElement).toBe(canvas);
    pointer("pointerdown", 3, 790, 590); pointer("pointerup", 3, 790, 590);
    expect(useExploreStore.getState().annotations).toHaveLength(1);
    expect(useExploreStore.getState().annotations[0]).toMatchObject({ type: "measure" });
    expect(useExploreStore.getState().measureFrom).toBeNull();
    expect(useExploreStore.getState().tool).toBe("measure");
    expect(document.pointerLockElement).toBe(canvas);
  });

  it("takes an open tape back with right click or Esc, then Esc lets the mouse go", () => {
    enableMouseCapture();
    useExploreStore.getState().setTool("measure");
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    pointer("pointerdown", 2, 400, 300);
    expect(useExploreStore.getState().measureFrom).toBeTruthy();
    mouse("pointerdown", 3, 400, 300, 2);
    expect(useExploreStore.getState().measureFrom).toBeNull();
    expect(document.pointerLockElement).toBe(canvas);
    expect(useExploreStore.getState().annotations).toHaveLength(0);
    pointer("pointerdown", 4, 400, 300);
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(useExploreStore.getState().measureFrom).toBeNull();
    expect(document.pointerLockElement).toBe(canvas);
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.pointerLockElement).toBeNull();
    expect(useExploreStore.getState().tool).toBe("measure");
  });

  it("captures again after a refusal that comes right after Esc let the mouse go", async () => {
    let now = 50_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    enableMouseCapture();
    const capture = canvas.requestPointerLock;
    const refuse = vi.fn(() => Promise.reject(new Error("The user has exited the lock before this request was completed.")));
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    expect(document.pointerLockElement).toBe(canvas);
    // The browser itself lets go on Esc, then refuses a click back in 1.5 s later.
    document.exitPointerLock();
    now += 1500;
    canvas.requestPointerLock = refuse as unknown as HTMLCanvasElement["requestPointerLock"];
    pointer("pointerdown", 2, 400, 300); pointer("pointerup", 2, 400, 300);
    await Promise.resolve(); await Promise.resolve();
    expect(document.pointerLockElement).toBeNull();
    canvas.requestPointerLock = capture;
    pointer("pointerdown", 3, 400, 300); pointer("pointerup", 3, 400, 300);
    expect(document.pointerLockElement).toBe(canvas);
    expect(useExploreStore.getState().pointerLocked).toBe(true);
    // Long after a release, a refusal means capture is not there: drag to look from then on.
    document.exitPointerLock();
    now += 5000;
    canvas.requestPointerLock = refuse as unknown as HTMLCanvasElement["requestPointerLock"];
    pointer("pointerdown", 4, 400, 300); pointer("pointerup", 4, 400, 300);
    await Promise.resolve(); await Promise.resolve();
    pointer("pointerdown", 5, 400, 300); pointer("pointerup", 5, 400, 300);
    expect(refuse).toHaveBeenCalledTimes(2);
  });

  it("still places the first end when the captured mouse is refused", async () => {
    canvas.requestPointerLock = vi.fn(() => Promise.reject(new Error("Unavailable")));
    useExploreStore.getState().setTool("measure");
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    await Promise.resolve(); await Promise.resolve();
    expect(useExploreStore.getState().measureFrom).toMatchObject({ elementId: "room" });
    pointer("pointerdown", 2, 500, 400); pointer("pointerup", 2, 500, 400);
    expect(useExploreStore.getState().annotations).toHaveLength(1);
  });

  it("picks a floor on a tap, ignores a drag, and publishes the surface context", () => {
    pointer("pointerdown", 1, 400, 300); pointer("pointerup", 1, 400, 300);
    later();
    expect(useExploreStore.getState().picked).toMatchObject({ elementId: "room", surface: "floor" });
    expect(editor.select).toHaveBeenCalledWith(["room"]);
    pointer("pointerdown", 2, 400, 300); pointer("pointermove", 2, 450, 300); pointer("pointerup", 2, 450, 300);
    expect(editor.select).toHaveBeenCalledTimes(1);
    frames(0.3);
    expect(useExploreStore.getState().pose?.roomId).toBe("room");
    expect(useExploreStore.getState().lookingAt?.surface).toBe("floor");
  });

  it("walks on a floor double-tap and supports two-finger movement", () => {
    const start = navigation.pose.z;
    for (const id of [1, 2]) { pointer("pointerdown", id, 400, 300, true); pointer("pointerup", id, 400, 300, true); }
    frames(1.5);
    expect(navigation.pose.z).toBeLessThan(start - 1);
    const before = navigation.pose.x;
    pointer("pointerdown", 3, 350, 300, true); pointer("pointerdown", 4, 450, 300, true);
    pointer("pointermove", 3, 400, 300, true); pointer("pointermove", 4, 500, 300, true);
    pointer("pointerup", 3, 400, 300, true); pointer("pointerup", 4, 500, 300, true);
    expect(navigation.pose.x).toBeGreaterThan(before + 0.5);
  });

  const doorAt = (distance = 2) => {
    model.elements.wall = { id: "wall", kind: "wall", systemId: "architecture", levelId: "ground", a: { x: -5000, y: -distance * 1000 }, b: { x: 5000, y: -distance * 1000 }, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "partition" };
    model.elements.door = { id: "door", kind: "door", systemId: "architecture", levelId: "ground", wallId: "wall", offsetMm: 4600, widthMm: 800, heightMm: 2100, doorType: "single", swing: "left" };
    const pieces = new Pieces();
    buildOpenings({ model, level: model.levels[0]!, finishes: createFinishResolver(model), quality: "smooth", compiled: compiledFor(model) }, pieces);
    const doors = assemblePieces(pieces.toPieces());
    const material = new MeshStandardMaterial();
    const floor = assembly;
    assembly = new SceneAssembly([...floor.batches, ...doors], { get: () => material, prepare: async () => {}, dispose: () => {} });
    const previousClean = clean;
    clean = () => {
      assembly.dispose(); material.dispose(); doors.forEach(disposeBatch);
      assembly = floor;
      previousClean();
    };
  };

  it.each(["wheel", "pinch", "two fingers"] as const)("opens and crosses a shut door when walking with %s", input => {
    doorAt();
    if (input === "two fingers") {
      pointer("pointerdown", 1, 200, 300, true);
      pointer("pointerdown", 2, 400, 300, true);
    }
    for (let i = 0; i < 24; i++) {
      if (input === "two fingers") pointer("pointermove", 1, 200, 300 - (i + 1) * 25, true);
      else canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: input === "pinch" ? -4 : -120, ctrlKey: input === "pinch", bubbles: true }));
    }
    expect(assembly.interactions.doors.get("door")).toBe(true);
    expect(navigation.pose.z).toBeLessThan(-2.5);
  });

  it("crosses a shut door halfway through a 20 metre glide at 20 fps", () => {
    // the glide runs out past the room's own wall on that side: that wall is left out, the door is the only thing in the way
    delete model.elements["room-wall-0"];
    doorAt(10);
    vi.spyOn(navigation, "pick").mockReturnValue({ elementId: "room", surface: "floor", layer: "floor", point: [0, 0, -20], normal: [0, 1, 0], distanceM: 20 });
    for (const id of [1, 2]) { pointer("pointerdown", id, 400, 300, true); pointer("pointerup", id, 400, 300, true); }
    for (let i = 0; i < 40; i++) navigation.tick(0.05, 10000 + i * 50);
    expect(assembly.interactions.doors.get("door")).toBe(true);
    expect(navigation.pose.z).toBeCloseTo(-20);
  });

  it("opens a shut door on the way when a double-tap walks through it", () => {
    doorAt();
    // Seen through the door's glass, the floor beyond.
    vi.spyOn(navigation, "pick").mockReturnValue({ elementId: "room", surface: "floor", layer: "floor", point: [0, 0, -4], normal: [0, 1, 0], distanceM: 4 });
    for (const id of [1, 2]) { pointer("pointerdown", id, 400, 300, true); pointer("pointerup", id, 400, 300, true); }
    let openedAt: number | null = null;
    for (let i = 0; i < 120 && openedAt === null; i++) {
      navigation.tick(1 / 60, 10000 + i * 1000 / 60);
      if (assembly.interactions.doors.get("door")) openedAt = navigation.pose.z;
    }
    // Opened well before the leaf at z = -2, not on touching it.
    expect(openedAt).toBeGreaterThan(-1.5);
    frames(1.5);
    expect(navigation.pose.z).toBeCloseTo(-4);
  });

  it("walks and turns with a thumb at the lower right of the view, and stops when it lets go", () => {
    const start = { x: navigation.pose.x, z: navigation.pose.z }, yaw = navigation.pose.yaw;
    pointer("pointerdown", 1, 650, 450, true); pointer("pointermove", 1, 650, 380, true);
    expect(walkStick).toMatchObject({ held: true, originX: 650, originY: 450, forward: 1, run: true });
    frames(0.5);
    // A full push runs a little slower than Shift and W do.
    const ran = start.z - navigation.pose.z;
    expect(ran).toBeGreaterThan(1);
    expect(ran).toBeLessThan(LOOK.walk.run * 0.5 * LOOK.walk.stick.pace);
    expect(Math.abs(navigation.pose.x - start.x)).toBeLessThan(0.01);
    pointer("pointermove", 1, 700, 450, true);
    frames(0.5);
    expect(navigation.pose.yaw).toBeLessThan(yaw - 0.4);
    expect(navigation.pose.yaw).toBeGreaterThan(yaw - LOOK.walk.turnRate * 0.5 * LOOK.walk.stick.turnPace);
    pointer("pointerup", 1, 700, 450, true);
    expect(walkStick.held).toBe(false);
    frames(0.5);
    const stopped = { x: navigation.pose.x, z: navigation.pose.z };
    frames(0.5);
    expect(navigation.pose.x).toBeCloseTo(stopped.x, 3);
    expect(navigation.pose.z).toBeCloseTo(stopped.z, 3);
    expect(editor.select).not.toHaveBeenCalled();
  });

  it("looks around on a drag that starts above or left of the stick's corner", () => {
    for (const [x, y] of [[650, 200], [300, 520]] as const) {
      const yaw = navigation.pose.yaw;
      pointer("pointerdown", 1, x, y, true); pointer("pointermove", 1, x - 60, y, true);
      expect(walkStick.held).toBe(false);
      pointer("pointerup", 1, x - 60, y, true);
      frames(0.3);
      expect(navigation.pose.yaw).toBeGreaterThan(yaw + 0.1);
    }
    expect(navigation.pose.z).toBeCloseTo(0);
  });

  it("looks with a second finger while the thumb walks, and still picks on a tap there", () => {
    pointer("pointerdown", 1, 650, 450, true); pointer("pointermove", 1, 650, 420, true);
    const pitch = navigation.pose.pitch, yaw = navigation.pose.yaw;
    pointer("pointerdown", 2, 200, 300, true); pointer("pointermove", 2, 300, 300, true); pointer("pointermove", 2, 450, 300, true);
    frames(0.3);
    expect(navigation.pose.yaw).toBeLessThan(yaw - 0.2);
    expect(navigation.pose.pitch).toBeCloseTo(pitch, 3);
    pointer("pointerup", 2, 450, 300, true); pointer("pointerup", 1, 650, 420, true);
    expect(editor.select).not.toHaveBeenCalled();
    pointer("pointerdown", 3, 650, 450, true); pointer("pointermove", 3, 647, 452, true); pointer("pointerup", 3, 647, 452, true);
    later();
    expect(walkStick.held).toBe(false);
    expect(editor.select).toHaveBeenCalledWith(["room"]);
  });

  it("keeps the thumb walking when the looking finger is cancelled, and stops when the thumb is", () => {
    pointer("pointerdown", 1, 650, 450, true); pointer("pointermove", 1, 650, 400, true);
    pointer("pointerdown", 2, 200, 300, true); pointer("pointermove", 2, 250, 300, true);
    pointer("pointercancel", 2, 250, 300, true);
    expect(walkStick.held).toBe(true);
    const z = navigation.pose.z;
    pointer("pointermove", 1, 650, 410, true);
    frames(0.3);
    expect(navigation.pose.z).toBeLessThan(z - 0.2);
    pointer("pointercancel", 1, 650, 410, true);
    expect(walkStick.held).toBe(false);
  });

  it("lets the canvas give back a walking thumb when the view is put away", () => {
    const captured = new Set<number>();
    canvas.setPointerCapture = (id) => { captured.add(id); };
    canvas.hasPointerCapture = (id) => captured.has(id);
    canvas.releasePointerCapture = (id) => { captured.delete(id); };
    pointer("pointerdown", 1, 650, 450, true); pointer("pointermove", 1, 650, 400, true);
    expect(captured.has(1)).toBe(true);
    navigation.setActive(false);
    expect(captured.size).toBe(0);
    expect(walkStick.held).toBe(false);
  });

  it("keeps movement keys from scrolling while leaving text inputs and view digits alone", () => {
    const input = document.createElement("input"); wrapper.append(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true, cancelable: true }));
    frames(0.2); expect(navigation.pose.z).toBeCloseTo(0);
    const digit = new KeyboardEvent("keydown", { key: "4", bubbles: true, cancelable: true }); wrapper.dispatchEvent(digit);
    expect(digit.defaultPrevented).toBe(false);
    const forward = new KeyboardEvent("keydown", { key: "w", bubbles: true, cancelable: true }); wrapper.dispatchEvent(forward);
    expect(forward.defaultPrevented).toBe(true); frames(0.5); expect(navigation.pose.z).toBeLessThan(-0.5);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w", bubbles: true }));
  });

  it("shows actions on hovered objects, blocks them behind walls, and clears them on pointer exit", () => {
    model.elements.door = { id: "door", kind: "door", systemId: "architecture", levelId: "ground", wallId: "wall", offsetMm: 0, widthMm: 1000, heightMm: 2100, doorType: "single", swing: "left" };
    model.elements.lamp = { ...furnishingFixture("table-lamp"), id: "lamp", levelId: "ground", position: { x: 0, y: -2000 } };
    lights = [{ elementId: "lamp", levelId: "ground", roomId: "room", kind: "point", position: [0, 1, -2], color: "white", intensity: 1, distance: 6 }];
    const geometry = new BoxGeometry(1, 2.1, .04).translate(0, 1.05, -2);
    const material = new MeshStandardMaterial();
    const mesh = new Mesh(geometry, material);
    const range = { start: 0, end: 12, elementId: "door", layer: "opening" as const, levelId: "ground" };
    const batch = { ...assembly.batches[0]!, geometry, ranges: [range] };
    assembly.pickMeshes.push(mesh); assembly.batchesByMesh.set(mesh, batch); assembly.group.add(mesh);
    camera.position.set(0, 1.65, 0); camera.rotation.set(0, 0, 0);
    pointer("pointermove", 1, 400, 300);
    // A door opens by walking through it: nothing to press.
    expect(navigation.interactionHint()).toBeNull();
    range.elementId = "lamp";
    const hint = navigation.interactionHint()!;
    expect(hint.action).toMatchObject({ kind: "light", ids: ["lamp"] });
    const anchor = navigation.interactionSurface(hint)!;
    const center = anchor.point.clone(), rotation = anchor.rotation.clone();
    pointer("pointermove", 1, 420, 330);
    const moved = navigation.interactionHint()!;
    expect(moved.hit.point).not.toEqual(hint.hit.point);
    expect(navigation.interactionSurface(moved)).toBe(anchor);
    expect(anchor.point.equals(center)).toBe(true);
    expect(anchor.rotation.equals(rotation)).toBe(true);
    pointer("pointermove", 1, 400, 300);
    useExploreStore.getState().setHasBefore(true);
    useExploreStore.getState().setComparing(true);
    expect(navigation.interactionHint()).toBeNull();
    useExploreStore.getState().setComparing(false);
    useExploreStore.getState().setTool("measure");
    expect(navigation.interactionHint()).toBeNull();
    useExploreStore.getState().setTool("select");
    const wallGeometry = new BoxGeometry(2, 3, .2).translate(0, 1.5, -1);
    const wallMesh = new Mesh(wallGeometry, material);
    assembly.group.add(wallMesh); assembly.pickMeshes.push(wallMesh);
    assembly.batchesByMesh.set(wallMesh, { ...batch, geometry: wallGeometry, ranges: [{ start: 0, end: 12, elementId: "wall", layer: "wall", levelId: "ground" }] });
    expect(navigation.interactionHint()).toBeNull();
    wallMesh.visible = false;
    expect(navigation.interactionHint()?.action.ids).toEqual(["lamp"]);
    canvas.dispatchEvent(new Event("pointerleave"));
    expect(navigation.interactionHint()).toBeNull();
    geometry.dispose(); wallGeometry.dispose(); material.dispose();
  });

  it("uses E once per press for interaction while keeping flying on Space", () => {
    const action = { kind: "light" as const, ids: ["lamp"], label: "Turn on" };
    vi.spyOn(navigation, "interactionHint").mockReturnValue({ action, hit: { elementId: "lamp", point: [0, 1, -1], normal: [0, 0, 1], distanceM: 1 }, mesh: assembly.pickMeshes[0]!, localPoint: new Vector3() });
    useExploreStore.getState().setNavMode("fly");
    const height = navigation.pose.eyeY;
    const lamp = () => assembly.interactions.lights.get("lamp");
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
    const first = lamp();
    expect(first).toBeTypeOf("boolean");
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "e", repeat: true, bubbles: true }));
    expect(lamp()).toBe(first);
    frames(.3); expect(navigation.pose.eyeY).toBeCloseTo(height);
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
    expect(lamp()).toBe(!first);
    const input = document.createElement("input"); wrapper.append(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
    expect(lamp()).toBe(!first);
  });

  it("flies upward and drops back to a walkable floor", () => {
    useExploreStore.getState().setNavMode("fly");
    wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    frames(0.5); expect(navigation.pose.eyeY).toBeGreaterThan(4);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
    useExploreStore.getState().setNavMode("walk"); frames(0.1);
    expect(navigation.pose.eyeY).toBeCloseTo(1.65); expect(navigation.pose.levelId).toBe("ground");
  });
});
