"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, memo, Profiler, type ReactNode } from "react";
import { Box3, DirectionalLight, Fog, PCFShadowMap, Spherical, Vector3, type Mesh } from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { DrawnWhenPrepared } from "./ready";
import { CameraControls, CameraControlsImpl, Grid } from "@react-three/drei";
import { sortedLevels } from "@/core/model/types";
import type { HouseModel, Level } from "@/core/model/types";
import type { HouseElement } from "@/core/model/elements";
import type { Profile } from "@/shell/layout";
import { modelBounds } from "@/core/model/queries";
import { markPaintedModelIdle, usePaintedModel } from "@/editor/painted-model";
import { useEditorStore } from "@/editor/store";
import { getSystem, systemsSorted } from "@/systems/registry";
import { houseCentroid, HoverLabel, LevelMeshes, sharedPlaneGeometry } from "./meshes";
import { SystemLayers3D } from "./generic";
import {
  createSceneHover,
  SceneHoverProvider,
  SelectableActionsProvider,
  type SelectableActions,
} from "./selectable";
import { isPlanLayerVisible } from "@/systems/layer-visibility";
import { effectiveHiddenIds, filteredViewModel } from "@/editor/element-visibility";
import { levelDrawState } from "@/editor/level-visibility";
import { ElementContextMenu } from "@/editor/context-menu/ElementContextMenu";
import {
  CONTEXT_MENU_DRAG_THRESHOLD_PX,
  contextMenuIdsForHit,
} from "@/editor/context-menu/actions";
import { HiddenElementsBar } from "@/editor/panels/HiddenElementsBar";
import { useArrangement, useProfile } from "@/shell/LayoutProvider";
import "@hearth/words/views";
import { useWords } from "@/words/use-words";
import { WholeHouseButton } from "./WholeHouseButton";
import { usePrefersReducedMotion } from "@/editor/experience/motion";
import { useDocumentTheme } from "@/editor/use-document-theme";
import { scenePaintFor } from "./scene-paint";
import { useAgentHighlightMap } from "@/editor/canvas/agent-effects";
import { useHiddenLayerIds } from "@/editor/canvas/layer-policy";
import { focusWorldBox } from "./focus-world-box";
import { resolvePoseTarget, threeCameraPosition } from "@/agent/tools/capture";
import { planAgentDurations } from "@/systems/plan-paint";
import {
  earthCameraMouseButtons,
  isMiddlePointerButton,
  isViewDoubleClick,
  type ViewNavPointer,
} from "@/editor/canvas/view-nav";
import {
  CAMERA_MAX_DISTANCE_M,
  CAMERA_MIN_DISTANCE_M,
  CAMERA_MIN_POLAR,
  houseWorldBox,
  viewLimits,
} from "./view-nav";
import { createWheelGestureReader } from "@/editor/canvas/wheel-gesture";
import { platform } from "@/platform";
import { ThreeDevHandle, ThreeInfoProbe, OrbitTickBridge } from "./perf-probe";
import { isCanvasPerfQuery, isWorkloadPerfQuery } from "@/editor/perf/perf-query";
import { sceneFrameToken, sceneShadowToken } from "./scene-tokens";
import { recordReactPerf } from "@/editor/perf/react-probe";
import { isSoftwareRenderer } from "@hearth/look";
import { NewHouse, useCladdingLibrary } from "./new-house";
import { useCompiledHouse } from "@/editor/compiled-house";
import { newExteriorEnabled } from "@/lib/new-exterior";
import { LAWN_TILE_M, sharedLawnTexture, SkyDome, SkyLight, SUN_DIRECTION, VIEW_TONE_MAPPING, ViewFinish } from "./scene-look";

const EARTH_3D_MOUSE_BUTTONS = earthCameraMouseButtons(CameraControlsImpl.ACTION);
const EARTH_3D_TOUCHES = {
  one: CameraControlsImpl.ACTION.TOUCH_ROTATE,
  two: CameraControlsImpl.ACTION.TOUCH_DOLLY_TRUCK,
  three: CameraControlsImpl.ACTION.TOUCH_DOLLY_TRUCK,
};

/**
 * Fog follows the camera: the lot fades into the horizon haze past the
 * house, and the house itself never fogs, even at site-scale pullback.
 */
const FOG_NEAR = 28;
const FOG_FAR = 4000;
const FOG_NEAR_PAST_HOUSE = 1.5;
const FOG_DEPTH_MIN_M = 110;
const FOG_DEPTH_PER_M = 3.5;
const CAMERA_FAR = 4500;
/** The lot runs out to the horizon; fog hides its edge. */
const GROUND_SIZE_M = 3000;
/** How much lawn still shows over a basement viewed on its own. */
const UNDERGROUND_LAWN_OPACITY = 0.22;
/** Survey grid: only around the house, so it gives scale without paving the lawn. */
const GRID_MARGIN_M = 16;
/** Pixel ratio of the view when the page is drawn by the CPU. */
const SOFTWARE_DPR = 0.4;
/** How far round a corner contact shading reaches, and how dark it gets. */
const AO_RADIUS_M = 1.5;
const AO_INTENSITY = 4;
/** Shadow-map texels the sun's shadow edge spreads over. */
const SUN_SHADOW_SOFTNESS = 3;
/** Warm halo around the sun in the sky and in its light. */
const SKY_SUN_GLOW = 0.35;
/** The lawn takes less of the sky than the walls: grass is matte and close-packed. */
const LAWN_SKY_LIGHT = 0.8;

/**
 * The grid is drawn over the lawn but must not stand in front of it in depth:
 * contact shading would read its lines as tiny ridges and speckle the grass.
 */
function gridKeepsOutOfDepth(mesh: Mesh | null) {
  const material = mesh?.material;
  if (material && !Array.isArray(material)) material.depthWrite = false;
}

function FogFollow({ aim }: { aim: [number, number, number] }) {
  const at = useMemo(() => new Vector3(...aim), [aim]);
  useFrame(({ camera, scene }) => {
    const fog = scene.fog;
    if (!(fog instanceof Fog)) return;
    const d = camera.position.distanceTo(at);
    fog.near = Math.max(FOG_NEAR, d * FOG_NEAR_PAST_HOUSE);
    fog.far = fog.near + Math.max(FOG_DEPTH_MIN_M, d * FOG_DEPTH_PER_M);
  });
  return null;
}

function InvalidateOnChange({ model, token, shadowToken }: { model: HouseModel; token: string; shadowToken: string }) {
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);
  useLayoutEffect(() => {
    // Shadows only depend on geometry + lights, never on camera, hover, or
    // selection. Rebake when the scene itself changes; still demand a frame
    // for visual-only updates.
    get().gl.shadowMap.needsUpdate = true;
  }, [model, shadowToken, get]);
  useLayoutEffect(() => {
    invalidate();
  }, [model, token, invalidate]);
  return null;
}

function ShadowGate({ enabled }: { enabled: boolean }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    const gl = get().gl;
    gl.shadowMap.enabled = enabled;
    gl.shadowMap.autoUpdate = false;
  }, [enabled, get]);
  return null;
}

function applyEarthMouseButtons(
  controls: InstanceType<typeof CameraControlsImpl>,
  opts: { ctrlKey?: boolean; metaKey?: boolean } = {},
) {
  const next = earthCameraMouseButtons(CameraControlsImpl.ACTION, opts);
  controls.mouseButtons.left = next.left;
  controls.mouseButtons.middle = next.middle;
  controls.mouseButtons.right = next.right;
  controls.mouseButtons.wheel = next.wheel;
}

/**
 * Pinch deltas are a few pixels; the controls divide wheel pixels by 30 off
 * Mac and 10 on it. This makes spreading two fingers to twice their gap
 * bring the house about twice as close.
 */
const PINCH_DOLLY_GAIN =
  typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? 2 : 6;

/** The opening three-quarter view: from the south-east corner, a little above the eaves. */
const WHOLE_HOUSE_AZIMUTH_DEG = 40;
const WHOLE_HOUSE_POLAR_DEG = 62;
/** Fit the bounding sphere with a little air so the eaves never touch the frame. */
const WHOLE_HOUSE_TIGHTEN = 1.05;
/** While a turn draws the house, reframe once it has outgrown the last frame by this much. */
const REFRAME_GROWTH = 1.15;

/** One press of ← or → turns the house this far; holding the key keeps it turning. */
const KEY_TURN_RAD = (15 * Math.PI) / 180;
/** One press of ↑ or ↓ looks from this much higher or lower. */
const KEY_TILT_RAD = (8 * Math.PI) / 180;
/** Share of the distance one press of + or − comes closer or backs off. */
const KEY_DOLLY_SHARE = 0.2;

/** Frames the whole house; returns the radius framed, or 0 with nothing to frame. */
function fitHouseInView(
  controls: InstanceType<typeof CameraControlsImpl>,
  model: Parameters<typeof houseWorldBox>[0],
  reducedMotion: boolean,
  glide: { current: number | null },
  animate = true,
): number {
  const box = houseWorldBox(model);
  if (!box) return 0;
  const center = box.getCenter(new Vector3());
  const radius = Math.max(box.getSize(new Vector3()).length() / 2, 2);
  const distance = Math.min(
    CAMERA_MAX_DISTANCE_M,
    Math.max(CAMERA_MIN_DISTANCE_M + 1, controls.getDistanceToFitSphere(radius) * WHOLE_HOUSE_TIGHTEN),
  );
  const [x, y, z] = threeCameraPosition(
    [center.x, center.y, center.z],
    WHOLE_HOUSE_AZIMUTH_DEG,
    WHOLE_HOUSE_POLAR_DEG,
    distance,
  );
  const ms = animate ? planAgentDurations(reducedMotion).camera3d : 0;
  const resting = reducedMotion ? 0 : 0.12;
  controls.smoothTime = Math.max(ms / 1000, 0.001);
  void controls.setLookAt(x, y, z, center.x, center.y, center.z, ms > 0);
  // The glide damping must not leak into the person's own orbiting.
  if (glide.current != null) window.clearTimeout(glide.current);
  glide.current = null;
  if (ms > 0) {
    glide.current = window.setTimeout(() => {
      glide.current = null;
      controls.smoothTime = resting;
    }, ms);
  } else {
    controls.smoothTime = resting;
  }
  return radius;
}

/**
 * Brings where the camera is headed back within its limits. A new limit, or a
 * pose placed directly, only takes hold at the next turn or zoom otherwise, so
 * the view would jump then.
 */
function keepInLimits(controls: InstanceType<typeof CameraControlsImpl>, aim: Box3 | null, animate: boolean) {
  controls.setBoundary(aim ?? undefined);
  const end = controls.getSpherical(new Spherical(), true);
  if (end.phi > controls.maxPolarAngle) void controls.rotatePolarTo(end.phi, animate);
  if (end.radius < controls.minDistance || end.radius > controls.maxDistance) void controls.dollyTo(end.radius, animate);
}

function AgentCameraRig({
  target,
  reducedMotion,
  cameraReach,
  underground,
  followTarget = false,
}: {
  target: [number, number, number];
  reducedMotion: boolean;
  /** The house kept in reach and the lawn underfoot. */
  cameraReach: Profile["camera"];
  underground: boolean;
  followTarget?: boolean;
}) {
  const ref = useRef<InstanceType<typeof CameraControlsImpl>>(null);
  const primed = useRef(false);
  const lastMiddle = useRef<ViewNavPointer | null>(null);
  const [readWheel] = useState(() => createWheelGestureReader({ pinch: platform().input.touchpadPinch }));
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const agentFocus = useEditorStore((s) => s.agentFocus);
  const threeCameraRequest = useEditorStore((s) => s.threeCameraRequest);
  const modelRef = useRef(useEditorStore.getState().model);
  useEffect(() => {
    return useEditorStore.subscribe((state) => {
      modelRef.current = state.model;
    });
  }, []);

  // Bench hook: let the canvas perf bench drive genuine orbits through the
  // same CameraControls path as user drags. Set only for ?perf=canvas.
  const perfProbe = isCanvasPerfQuery() || isWorkloadPerfQuery();
  useEffect(() => {
    if (!perfProbe) return;
    const controls = ref.current;
    (window as unknown as { __HEARTH_CONTROLS__?: unknown }).__HEARTH_CONTROLS__ = controls;
    return () => {
      const w = window as unknown as { __HEARTH_CONTROLS__?: unknown };
      if (w.__HEARTH_CONTROLS__ === controls) w.__HEARTH_CONTROLS__ = undefined;
    };
  }, [perfProbe]);

  // Open on the whole house, and keep it whole while the pane resizes or a
  // first turn draws it from nothing — until the person moves the camera.
  const fitGeneration = useEditorStore((s) => s.fitGeneration);
  const size = useThree((s) => s.size);
  /** Radius of the house as last framed; 0 until there is a house to frame. */
  const framed = useRef(0);
  const userMoved = useRef(false);
  const glide = useRef<number | null>(null);
  /** Where the view may be centred; null leaves it free. */
  const aim = useRef<Box3 | null>(null);
  useEffect(() => {
    return () => {
      if (glide.current != null) window.clearTimeout(glide.current);
      glide.current = null;
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    const aim = () => {
      const controls = ref.current;
      if (!controls || cancelled || primed.current) return;
      primed.current = true;
      framed.current = fitHouseInView(controls, modelRef.current, reducedMotion, glide, false);
      if (framed.current > 0) return;
      void controls.setLookAt(
        camera.position.x,
        camera.position.y,
        camera.position.z,
        target[0],
        target[1],
        target[2],
        false,
      );
    };
    aim();
    const frame = window.requestAnimationFrame(aim);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [camera.position.x, camera.position.y, camera.position.z, target, reducedMotion]);

  useEffect(() => {
    const controls = ref.current;
    if (!controls) return;
    const onStart = () => {
      userMoved.current = true;
    };
    controls.addEventListener("controlstart", onStart);
    return () => controls.removeEventListener("controlstart", onStart);
  }, []);

  // A first turn draws the house wall by wall: keep gliding out as it grows,
  // at most once a frame, until the person takes the camera.
  useEffect(() => {
    let frame: number | null = null;
    const reframe = () => {
      frame = null;
      const controls = ref.current;
      if (!controls || !primed.current || userMoved.current) return;
      const model = modelRef.current;
      const box = houseWorldBox(model);
      if (!box) return;
      const radius = Math.max(box.getSize(new Vector3()).length() / 2, 2);
      if (framed.current > 0 && radius <= framed.current * REFRAME_GROWTH) return;
      framed.current = fitHouseInView(controls, model, reducedMotion, glide);
    };
    const unsubscribe = useEditorStore.subscribe((state, prev) => {
      if (userMoved.current || state.model === prev.model || frame != null) return;
      frame = window.requestAnimationFrame(reframe);
    });
    return () => {
      unsubscribe();
      if (frame != null) window.cancelAnimationFrame(frame);
    };
  }, [reducedMotion]);

  const firstFit = useRef(fitGeneration);
  useEffect(() => {
    if (fitGeneration === firstFit.current) return;
    firstFit.current = fitGeneration;
    const controls = ref.current;
    if (!controls) return;
    userMoved.current = false;
    framed.current = fitHouseInView(controls, modelRef.current, reducedMotion, glide);
  }, [fitGeneration, reducedMotion]);

  useEffect(() => {
    const controls = ref.current;
    if (!controls || !primed.current || userMoved.current || framed.current === 0) return;
    framed.current = fitHouseInView(controls, modelRef.current, reducedMotion, glide, false);
  }, [size.width, size.height, reducedMotion]);

  // How far the camera may go follows the house as it grows and the pane resizes.
  useLayoutEffect(() => {
    let frame: number | null = null;
    const apply = () => {
      frame = null;
      const controls = ref.current;
      if (!controls) return;
      const box = houseWorldBox(useEditorStore.getState().model);
      const radius = box ? Math.max(box.getSize(new Vector3()).length() / 2, 2) : 0;
      const wholeHouse = box ? controls.getDistanceToFitSphere(radius) * WHOLE_HOUSE_TIGHTEN : 0;
      const limits = viewLimits(box, wholeHouse, cameraReach, underground);
      controls.minDistance = limits.minDistance;
      controls.maxDistance = limits.maxDistance;
      controls.maxPolarAngle = limits.maxPolar;
      aim.current = limits.aim;
      // Turning Simple on from under the lawn or far off brings the view back.
      keepInLimits(controls, limits.aim, !reducedMotion);
    };
    apply();
    const unsubscribe = useEditorStore.subscribe((state, prev) => {
      if (state.model === prev.model || frame != null) return;
      frame = window.requestAnimationFrame(apply);
    });
    return () => {
      unsubscribe();
      if (frame != null) window.cancelAnimationFrame(frame);
    };
  }, [cameraReach, underground, size.width, size.height, reducedMotion]);

  useEffect(() => {
    if (!followTarget || !primed.current) return;
    const controls = ref.current;
    if (!controls) return;
    void controls.setTarget(target[0], target[1], target[2], false);
  }, [followTarget, target]);

  useEffect(() => {
    const controls = ref.current;
    if (!controls || !agentFocus) return;
    const box = focusWorldBox(modelRef.current, agentFocus);
    if (!box) return;
    userMoved.current = true;
    const ms = planAgentDurations(reducedMotion).camera3d;
    controls.smoothTime = Math.max(ms / 1000, 0.001);
    void controls.fitToBox(box, ms > 0, {
      paddingTop: 0.45,
      paddingBottom: 0.45,
      paddingLeft: 0.45,
      paddingRight: 0.45,
    });
    // The glide damping must not leak into the person's own orbiting.
    const timer = window.setTimeout(() => {
      if (ref.current) ref.current.smoothTime = reducedMotion ? 0 : 0.12;
    }, ms);
    return () => window.clearTimeout(timer);
  }, [agentFocus, reducedMotion]);

  // Agent-placed orbit pose (picture tools, "move the 3D view"). Runs after a
  // focus glide when both land together, so the requested angle always wins.
  useEffect(() => {
    const controls = ref.current;
    if (!controls || !threeCameraRequest) return;
    const target = resolvePoseTarget(threeCameraRequest);
    const box = focusWorldBox(modelRef.current, {
      ids: target.targetIds,
      levelId: target.levelId,
      all: target.all,
      nonce: threeCameraRequest.nonce,
    });
    if (!box) return;
    userMoved.current = true;
    const center = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    const extent = Math.max(size.x, size.y, size.z, 1);
    const distance = Math.min(
      CAMERA_MAX_DISTANCE_M,
      Math.max(CAMERA_MIN_DISTANCE_M + 1, threeCameraRequest.distanceM ?? extent * 2.2),
    );
    const [x, y, z] = threeCameraPosition(
      [center.x, center.y, center.z],
      threeCameraRequest.azimuthDeg,
      threeCameraRequest.polarDeg,
      distance,
    );
    const ms = planAgentDurations(reducedMotion).camera3d;
    const resting = reducedMotion ? 0 : 0.12;
    controls.smoothTime = Math.max(ms / 1000, 0.001);
    void controls.setLookAt(x, y, z, center.x, center.y, center.z, ms > 0);
    // The AI's view stays where the person could take it themselves.
    keepInLimits(controls, aim.current, ms > 0);
    // The glide damping must not leak into the person's own orbiting.
    const timer = window.setTimeout(() => {
      if (ref.current) ref.current.smoothTime = resting;
    }, ms);
    return () => window.clearTimeout(timer);
  }, [threeCameraRequest, reducedMotion]);

  useLayoutEffect(() => {
    const el = gl.domElement;
    const view = el.closest<HTMLElement>("[data-hearth-three-view]");
    const controls = ref.current;
    if (controls) applyEarthMouseButtons(controls);

    const onPointerDown = (event: PointerEvent) => {
      const controls = ref.current;
      if (!controls) return;
      // The press gives the view the keyboard, so the arrows turn it next.
      view?.focus({ preventScroll: true });
      // A drag turns the view around its centre, never the spot pressed: a
      // press on the far lawn must not swing the house away.
      applyEarthMouseButtons(controls, { ctrlKey: event.ctrlKey, metaKey: event.metaKey });
      if (!isMiddlePointerButton(event.button)) return;
      event.preventDefault();
      const tap: ViewNavPointer = { t: performance.now(), x: event.clientX, y: event.clientY };
      if (isViewDoubleClick(lastMiddle.current, tap)) {
        lastMiddle.current = null;
        event.stopImmediatePropagation();
        controls.cancel();
        userMoved.current = false;
        framed.current = fitHouseInView(controls, modelRef.current, reducedMotion, glide);
        return;
      }
      lastMiddle.current = tap;
    };

    const onAuxClick = (event: MouseEvent) => {
      if (isMiddlePointerButton(event.button)) event.preventDefault();
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Control" && event.key !== "Meta") return;
      const controls = ref.current;
      if (!controls) return;
      applyEarthMouseButtons(controls, {
        ctrlKey: event.ctrlKey || (event.key === "Control" && event.type === "keydown"),
        metaKey: event.metaKey || (event.key === "Meta" && event.type === "keydown"),
      });
    };

    // Mouse wheel dollies (the controls' own job). On a trackpad two fingers
    // orbit, shift + two fingers slide, and a pinch dollies toward the fingers.
    // Where a pinch never arrives, two fingers dolly like the wheel.
    const onWheel = (event: WheelEvent) => {
      const controls = ref.current;
      if (!controls || !event.isTrusted) return;
      const gesture = readWheel(event);
      if (gesture === "wheel") {
        controls.mouseButtons.wheel = CameraControlsImpl.ACTION.DOLLY;
        return;
      }
      userMoved.current = true;
      if (gesture === "swipe") {
        controls.mouseButtons.wheel = event.shiftKey ? CameraControlsImpl.ACTION.TRUCK : CameraControlsImpl.ACTION.ROTATE;
        return;
      }
      // The controls would turn a pinch into a lens zoom; hand it on as a dolly.
      event.preventDefault();
      event.stopImmediatePropagation();
      controls.mouseButtons.wheel = CameraControlsImpl.ACTION.DOLLY;
      el.dispatchEvent(new WheelEvent("wheel", {
        deltaY: event.deltaY * PINCH_DOLLY_GAIN,
        deltaMode: 0,
        clientX: event.clientX,
        clientY: event.clientY,
        bubbles: true,
        cancelable: true,
      }));
    };

    // The keyboard alone can turn the house and bring it closer.
    const onViewKey = (event: KeyboardEvent) => {
      const controls = ref.current;
      if (!controls || event.ctrlKey || event.metaKey || event.altKey) return;
      let turn = 0;
      let tilt = 0;
      let closer = 0;
      if (event.key === "ArrowLeft") turn = KEY_TURN_RAD;
      else if (event.key === "ArrowRight") turn = -KEY_TURN_RAD;
      else if (event.key === "ArrowUp") tilt = -KEY_TILT_RAD;
      else if (event.key === "ArrowDown") tilt = KEY_TILT_RAD;
      else if (event.key === "+" || event.key === "=") closer = KEY_DOLLY_SHARE;
      else if (event.key === "-" || event.key === "_") closer = -KEY_DOLLY_SHARE;
      else return;
      event.preventDefault();
      userMoved.current = true;
      if (closer !== 0) void controls.dolly(controls.distance * closer, !reducedMotion);
      else void controls.rotate(turn, tilt, !reducedMotion);
    };

    el.addEventListener("pointerdown", onPointerDown, true);
    el.addEventListener("wheel", onWheel, { capture: true, passive: false });
    el.addEventListener("auxclick", onAuxClick);
    view?.addEventListener("keydown", onViewKey);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      el.removeEventListener("pointerdown", onPointerDown, true);
      el.removeEventListener("wheel", onWheel, true);
      el.removeEventListener("auxclick", onAuxClick);
      view?.removeEventListener("keydown", onViewKey);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, [gl, readWheel, reducedMotion]);

  return (
    <CameraControls
      ref={ref}
      makeDefault
      // How far it may go is set with the house's size, in the limits effect above.
      minPolarAngle={CAMERA_MIN_POLAR}
      draggingSmoothTime={reducedMotion ? 0 : 0.04}
      smoothTime={reducedMotion ? 0 : 0.12}
      dollyToCursor
      mouseButtons={EARTH_3D_MOUSE_BUTTONS}
      touches={EARTH_3D_TOUCHES}
    />
  );
}

function SunLight({
  aim,
  spanM,
  color,
  intensity,
}: {
  aim: [number, number, number];
  spanM: number;
  color: string;
  intensity: number;
}) {
  const ref = useRef<DirectionalLight>(null);
  const ext = Math.min(90, Math.max(22, spanM * 0.7 + 8));
  const far = Math.min(140, Math.max(55, spanM * 2.2 + 20));
  // Far enough out that the shadow camera sees the whole lot from the sun's side.
  const reach = Math.max(30, ext * 1.15);
  useLayoutEffect(() => {
    const light = ref.current;
    if (!light) return;
    light.target.position.set(aim[0], aim[1], aim[2]);
    light.target.updateMatrixWorld();
    if (light.parent && light.target.parent !== light.parent) {
      light.parent.add(light.target);
    }
  }, [aim]);
  return (
    <directionalLight
      ref={ref}
      // From the camera's left, not over its shoulder: the house shows a lit
      // face, a shaded face, and its shadow on the lawn instead of reading flat.
      // The sky's warm halo stands in the same direction.
      position={[
        aim[0] + SUN_DIRECTION[0] * reach,
        aim[1] + SUN_DIRECTION[1] * reach,
        aim[2] + SUN_DIRECTION[2] * reach,
      ]}
      intensity={intensity}
      color={color}
      castShadow
      shadow-mapSize={[2048, 2048]}
      shadow-bias={-0.0003}
      shadow-normalBias={0.06}
      // A sun's shadow softens away from what casts it; same taps, wider spread.
      shadow-radius={SUN_SHADOW_SOFTNESS}
    >
      <orthographicCamera attach="shadow-camera" args={[-ext, ext, ext, -ext, 0.5, far]} />
    </directionalLight>
  );
}

function SelectableBridge({ children }: { children: ReactNode }) {
  const pendingRef = useRef<{ id: string; x: number; y: number; dragged: boolean } | null>(null);
  const value = useMemo<SelectableActions>(
    () => ({
      openElementMenu: (id, x, y) => {
        const store = useEditorStore.getState();
        store.openContextMenu({
          ids: contextMenuIdsForHit(store.selection, id),
          x,
          y,
        });
      },
      beginElementMenu: (id, x, y) => {
        pendingRef.current = { id, x, y, dragged: false };
      },
      finishElementMenu: (x, y) => {
        const pending = pendingRef.current;
        pendingRef.current = null;
        if (!pending || pending.dragged) return;
        const store = useEditorStore.getState();
        store.openContextMenu({
          ids: contextMenuIdsForHit(store.selection, pending.id),
          x,
          y,
        });
      },
    }),
    [],
  );
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const pending = pendingRef.current;
      if (
        pending &&
        Math.hypot(event.clientX - pending.x, event.clientY - pending.y) >
          CONTEXT_MENU_DRAG_THRESHOLD_PX
      ) {
        pending.dragged = true;
      }
    };
    const onUp = (event: PointerEvent) => {
      if (event.button === 2) value.finishElementMenu(event.clientX, event.clientY);
    };
    const onCancel = () => {
      pendingRef.current = null;
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    return () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
    };
  }, [value]);
  return <SelectableActionsProvider value={value}>{children}</SelectableActionsProvider>;
}

/** Mirrors the editor's hover into the per-element channel the meshes watch. */
function SceneHoverBridge({ children }: { children: ReactNode }) {
  const [hover] = useState(() => createSceneHover(useEditorStore.getState().hoverId));
  useLayoutEffect(() => {
    hover.set(useEditorStore.getState().hoverId);
    return useEditorStore.subscribe((state) => hover.set(state.hoverId));
  }, [hover]);
  return <SceneHoverProvider value={hover}>{children}</SceneHoverProvider>;
}

/** The only scene part that renders on every hover change: one label. */
function SceneHoverLabel({ model }: { model: HouseModel }) {
  const hoverId = useEditorStore((s) => s.hoverId);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    invalidate();
  }, [hoverId, invalidate]);
  return <HoverLabel model={model} hoveredId={hoverId} />;
}

const SceneBody = memo(function SceneBody() {
  const model = usePaintedModel();
  const agentHighlights = useAgentHighlightMap();

  // Same house mid-turn as idle: materials, shadows, and labels stay on.
  // `usePaintedModel` already yields a frame between bursts so the scene can
  // keep painting without waiting until the turn closes.
  return (
    <DetailedSceneBody
      model={model}
      agentHighlights={agentHighlights}
    />
  );
});

function sameLevelHighlights(
  previous: ReadonlyMap<string, "added" | "changed" | "pulse" | "attention" | "select">,
  next: ReadonlyMap<string, "added" | "changed" | "pulse" | "attention" | "select">,
  elements: readonly HouseElement[],
): boolean {
  if (previous === next) return true;
  for (const element of elements) {
    if (previous.get(element.id) !== next.get(element.id)) return false;
  }
  return true;
}

function sameLevelElements(previous: readonly HouseElement[], next: readonly HouseElement[]): boolean {
  return previous.length === next.length && previous.every((element, index) => element === next[index]);
}

type SceneLevelProps = {
  model: HouseModel;
  level: Level;
  levelElements: readonly HouseElement[];
  opacity: number;
  showRoofs: boolean;
  active: boolean;
  selection: ReadonlySet<string>;
  hidden: ReadonlySet<string>;
  hiddenElementIds: ReadonlySet<string>;
  agentHighlights: ReadonlyMap<string, "added" | "changed" | "pulse" | "attention" | "select">;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
};

const SceneLevel = memo(function SceneLevel({
  model,
  level,
  levelElements,
  opacity,
  showRoofs,
  active,
  selection,
  hidden,
  hiddenElementIds,
  agentHighlights,
  onSelect,
  onHover,
}: SceneLevelProps) {
  const ctx = {
    model,
    levelId: level.id,
    levelElevationMm: level.elevationMm,
    isActive: active,
    selection,
    hiddenElementIds,
    agentHighlights,
  };
  const arch = getSystem("architecture");
  const structure = getSystem("structure");
  return (
    <group>
      {hidden.has("architecture") ? null : arch?.render3D ? (
        <group userData={{ systemId: "architecture" }}>{arch.render3D(ctx)}</group>
      ) : (
        <group userData={{ systemId: "architecture" }}>
          <LevelMeshes
            model={model}
            level={level}
            levelElements={levelElements}
            opacity={opacity}
            selection={selection}
            onSelect={onSelect}
            onHover={onHover}
            showArchitecture
            showRoofs={showRoofs}
            showStructure={false}
            hiddenElementIds={hiddenElementIds}
            agentHighlights={agentHighlights}
          />
        </group>
      )}
      {hidden.has("structure") ? null : structure?.render3D ? (
        <group userData={{ systemId: "structure" }}>{structure.render3D(ctx)}</group>
      ) : (
        <group userData={{ systemId: "structure" }}>
          <LevelMeshes
            model={model}
            level={level}
            levelElements={levelElements}
            opacity={opacity}
            selection={selection}
            onSelect={onSelect}
            onHover={onHover}
            showArchitecture={false}
            showStructure
            hiddenElementIds={hiddenElementIds}
            agentHighlights={agentHighlights}
          />
        </group>
      )}
      <SystemLayers3D
        model={model}
        levelId={level.id}
        levelElevationMm={level.elevationMm}
        isActiveLevel={active}
        selection={selection}
        opacity={opacity}
        hidden={hidden}
        hiddenElementIds={hiddenElementIds}
        onSelect={onSelect}
        onHover={onHover}
      />
    </group>
  );
}, (previous, next) => (
  previous.model.id === next.model.id &&
  previous.level === next.level &&
  sameLevelElements(previous.levelElements, next.levelElements) &&
  previous.opacity === next.opacity &&
  previous.showRoofs === next.showRoofs &&
  previous.active === next.active &&
  previous.selection === next.selection &&
  previous.hidden === next.hidden &&
  previous.hiddenElementIds === next.hiddenElementIds &&
  previous.onSelect === next.onSelect &&
  previous.onHover === next.onHover &&
  sameLevelHighlights(previous.agentHighlights, next.agentHighlights, next.levelElements)
));

const DetailedSceneBody = memo(function DetailedSceneBody({
  model,
  agentHighlights,
}: {
  model: HouseModel;
  agentHighlights: ReadonlyMap<string, "added" | "changed" | "pulse" | "attention" | "select">;
}) {
  const activeLevelId = useEditorStore((s) => s.activeLevelId);
  const selectionArr = useEditorStore((s) => s.selection);
  const select = useEditorStore((s) => s.select);
  const pickId = useCallback((id: string) => select([id]), [select]);
  const setHover = useEditorStore((s) => s.setHover);
  const showAllLevels = useEditorStore((s) => s.showAllLevels);
  // Same layer policy as the plan: Simple keeps trades out unless asked.
  const hiddenSystemIds = useHiddenLayerIds();
  const hiddenElementIds = useEditorStore((s) => s.hiddenElementIds);
  const previewPulseIds = useEditorStore((s) => s.previewPulseIds);

  useEffect(() => {
    markPaintedModelIdle();
  }, [model]);
  const activeSystemId = useEditorStore((s) => s.activeSystemId);
  const reducedMotion = usePrefersReducedMotion();
  const paint = scenePaintFor(useDocumentTheme());
  const skyColors = useMemo(
    () => ({ zenith: paint.skyZenith, horizon: paint.fog, ground: paint.fog, sun: paint.dirLight, glow: SKY_SUN_GLOW }),
    [paint.skyZenith, paint.fog, paint.dirLight],
  );
  const lightColors = useMemo(
    () => ({ zenith: paint.lightZenith, horizon: paint.lightHorizon, ground: paint.lightGround, sun: paint.dirLight, glow: SKY_SUN_GLOW }),
    [paint.lightZenith, paint.lightHorizon, paint.lightGround, paint.dirLight],
  );
  const selection = useMemo(
    () => new Set(reducedMotion ? selectionArr : [...selectionArr, ...previewPulseIds]),
    [selectionArr, previewPulseIds, reducedMotion],
  );
  const hidden = useMemo(
    () =>
      new Set(
        systemsSorted()
          .filter(
            (sys) =>
              !isPlanLayerVisible({ systemId: sys.id, hiddenSystemIds }),
          )
          .map((sys) => sys.id),
      ),
    [hiddenSystemIds],
  );
  const hiddenEls = useMemo(
    () => effectiveHiddenIds(model, hiddenElementIds),
    [model, hiddenElementIds],
  );
  const viewModel = useMemo(() => filteredViewModel(model, hiddenEls), [model, hiddenEls]);
  const levels = useMemo(() => sortedLevels(model), [model]);
  const elementsByLevel = useMemo(() => {
    const grouped = new Map<string, HouseElement[]>();
    for (const element of Object.values(viewModel.elements)) {
      const list = grouped.get(element.levelId);
      if (list) list.push(element);
      else grouped.set(element.levelId, [element]);
    }
    for (const level of levels) {
      if (!grouped.has(level.id)) grouped.set(level.id, []);
    }
    return grouped;
  }, [levels, viewModel.elements]);
  const active = levels.find((l) => l.id === activeLevelId) ?? levels[0];
  // The new architecture's house (setting: src/lib/new-exterior.ts): until the compiler has made this version, and if it cannot, the old view draws.
  const [newExterior] = useState(newExteriorEnabled);
  const compiled = useCompiledHouse(model, newExterior);
  const library = useCladdingLibrary(newExterior);
  // A basement on its own sits under the lawn: thin the lawn to a veil so the
  // rooms show through, and lay the survey grid on the basement floor.
  const underground = !showAllLevels && active != null && active.elevationMm < 0;
  const gridY = underground ? active.elevationMm / 1000 : 0;
  // A drafting grid, or the house on a plain lawn; under ground the grid is
  // what shows the basement floor either way.
  const { camera, ground } = useProfile();
  const showGrid = ground === "grid" || underground;
  // Orbit stays put (`AgentCameraRig` does not follow this). Lights and the
  // ground track the live house so a turn that starts empty can still land
  // in view.
  const target = useMemo(() => houseCentroid(model), [model]);
  // The mottling stays put under the house: the lawn plane follows the house
  // centre, so the texture is offset by the same amount in its own tiles.
  const lawn = useMemo(() => {
    const texture = sharedLawnTexture()?.clone() ?? null;
    if (!texture) return null;
    texture.repeat.set(GROUND_SIZE_M / LAWN_TILE_M, GROUND_SIZE_M / LAWN_TILE_M);
    texture.offset.set((target[0] / LAWN_TILE_M) % 1, (-target[2] / LAWN_TILE_M) % 1);
    texture.needsUpdate = true;
    return texture;
  }, [target]);
  useEffect(() => () => lawn?.dispose(), [lawn]);
  // Full-model geometry walk: memoize so hover/select renders don't rescan
  // every wall, room vertex and cable point on every pointer frame.
  const bounds = useMemo(() => modelBounds(model), [model]);
  const spanM = bounds
    ? Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) * 0.001
    : 20;
  const gridM = Math.ceil(spanM + GRID_MARGIN_M);
  const hiddenSystemsToken = hiddenSystemIds.join(",");
  const shadowToken = sceneShadowToken({
    activeLevelId,
    showAllLevels,
    activeSystemId,
    background: paint.background,
    hiddenSystems: hiddenSystemsToken,
    hiddenElements: [...hiddenEls].join(","),
  });
  const invalidateToken = sceneFrameToken(shadowToken, {
    selection: selectionArr.join(","),
    previewPulse: previewPulseIds.join(","),
    agentHighlights: [...agentHighlights.keys()].join(","),
  });

  return (
    <group>
      <InvalidateOnChange model={model} token={invalidateToken} shadowToken={shadowToken} />
      <ShadowGate enabled />
      <SkyDome colors={skyColors} />
      <SkyLight colors={lightColors} intensity={paint.skyLight} />
      <FogFollow aim={target} />
      <SunLight aim={target} spanM={spanM} color={paint.dirLight} intensity={paint.sunIntensity} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[target[0], -0.02, target[2]]} receiveShadow geometry={sharedPlaneGeometry(GROUND_SIZE_M, GROUND_SIZE_M)}>
        {/* Three compiles "opaque" into the shader: the veil needs its own material. */}
        <meshStandardMaterial
          key={underground ? "veil" : "lawn"}
          color={paint.ground}
          map={lawn}
          envMapIntensity={LAWN_SKY_LIGHT}
          roughness={1}
          metalness={0}
          transparent={underground}
          opacity={underground ? UNDERGROUND_LAWN_OPACITY : 1}
          depthWrite={!underground}
        />
      </mesh>
      {showGrid ? <Grid
        ref={gridKeepsOutOfDepth}
        position={[target[0], gridY, target[2]]}
        args={[gridM, gridM]}
        cellSize={1}
        cellThickness={0.5}
        cellColor={paint.gridCell}
        sectionSize={5}
        sectionThickness={0.9}
        sectionColor={paint.gridSection}
        fadeDistance={gridM * 6}
        fadeStrength={1}
        renderOrder={-1}
      /> : null}
      {compiled && library ? (
        <>
          <NewHouse
            compiled={compiled}
            library={library}
            model={model}
            storey={showAllLevels || !active ? null : (compiled.storeyOfLevel.get(active.id) ?? null)}
            hideArchitecture={hidden.has("architecture")}
            hideStructure={hidden.has("structure")}
            hiddenElementIds={hiddenEls}
            selection={selection}
            agentHighlights={agentHighlights}
            onSelect={pickId}
            onHover={setHover}
          />
          {/* the trades' layers are not the compiler's yet: they are drawn as they were */}
          {levels.map((level) => {
            const draw = levelDrawState(showAllLevels, level.order, active?.order ?? 0);
            if (!draw.visible) return null;
            return (
              <SystemLayers3D
                key={level.id}
                model={viewModel}
                levelId={level.id}
                levelElevationMm={level.elevationMm}
                isActiveLevel={level.id === activeLevelId}
                selection={selection}
                opacity={draw.opacity}
                hidden={hidden}
                hiddenElementIds={hiddenEls}
                onSelect={pickId}
                onHover={setHover}
              />
            );
          })}
        </>
      ) : null}
      <group>
        {compiled && library ? null : levels.map((level) => {
          const draw = levelDrawState(showAllLevels, level.order, active?.order ?? 0);
          if (!draw.visible) return null;
          return (
            <SceneLevel
              key={level.id}
              model={viewModel}
              level={level}
              levelElements={elementsByLevel.get(level.id) ?? []}
              opacity={draw.opacity}
              showRoofs={draw.showRoofs}
              active={level.id === activeLevelId}
              selection={selection}
              hidden={hidden}
              hiddenElementIds={hiddenEls}
              agentHighlights={agentHighlights}
              onSelect={pickId}
              onHover={setHover}
            />
          );
        })}
      </group>
      <SceneHoverLabel model={model} />
      <AgentCameraRig target={target} reducedMotion={reducedMotion} cameraReach={camera} underground={underground} />
    </group>
  );
});

/** Asks for a frame when the view comes back from being put away (it draws nothing while it is). */
function WakeWhenActive({ active }: { active: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (active) invalidate();
  }, [active, invalidate]);
  return null;
}

export const HouseScene = memo(function HouseScene({ active = true, onDrawn }: { active?: boolean; onDrawn?: () => void }) {
  const paint = scenePaintFor(useDocumentTheme());
  const { hiddenPartsIn3d } = useArrangement();
  const w = useWords();
  const probe = isCanvasPerfQuery() || isWorkloadPerfQuery();

  return (
    <div
      data-hearth-three-view
      data-hearth-focus-quiet
      tabIndex={0}
      role="application"
      aria-roledescription={w.t("views:three.role")}
      aria-label={w.t("views:three.name")}
      className="absolute inset-0 cursor-grab bg-background outline-none active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset"
      onAuxClick={(e) => {
        if (isMiddlePointerButton(e.button)) e.preventDefault();
      }}
    >
      <Canvas
        frameloop={active ? "demand" : "never"}
        shadows={{ enabled: true, type: PCFShadowMap }}
        dpr={[1, 1.5]}
        gl={{
          antialias: true,
          alpha: false,
          logarithmicDepthBuffer: false,
          powerPreference: "high-performance",
          // Chat pictures read these pixels back; the scene keeps painting on demand.
          preserveDrawingBuffer: true,
        }}
        resize={{ debounce: 0 }}
        camera={{ position: [14, 12, 14], fov: 38, near: 0.5, far: CAMERA_FAR }}
        onCreated={({ gl, setDpr }) => {
          // Drawn by the CPU, the view cannot afford a full-size picture: a smaller one, once, at the start.
          if (isSoftwareRenderer(gl)) setDpr(SOFTWARE_DPR);
          gl.shadowMap.enabled = true;
          gl.shadowMap.type = PCFShadowMap;
          gl.toneMapping = VIEW_TONE_MAPPING;
        }}
        onPointerMissed={(e) => {
          // Right-click on empty space opens nothing; it must not clear selection.
          if ((e as unknown as { button?: number }).button === 2) return;
          useEditorStore.getState().select([]);
        }}
      >
        <fog attach="fog" args={[paint.fog, FOG_NEAR, FOG_FAR]} />
        {process.env.NODE_ENV !== "production" ? <ThreeDevHandle /> : null}
        {probe ? <ThreeInfoProbe /> : null}
        {probe ? <OrbitTickBridge /> : null}
        <WakeWhenActive active={active} />
        <ViewFinish aoRadius={AO_RADIUS_M} aoIntensity={AO_INTENSITY} />
        <DrawnWhenPrepared onDrawn={onDrawn ?? (() => undefined)}>
          <SelectableBridge>
            <SceneHoverBridge>
              <Profiler id="three" onRender={(_id, _phase, duration) => recordReactPerf("three", duration)}>
                <SceneBody />
              </Profiler>
            </SceneHoverBridge>
          </SelectableBridge>
        </DrawnWhenPrepared>
      </Canvas>
      <HiddenElementsBar className={hiddenPartsIn3d === "raised" ? "bottom-20" : undefined} />
      <WholeHouseButton />
      <ElementContextMenu />
    </div>
  );
});
