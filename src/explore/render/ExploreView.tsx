"use client";

import { readDressingPick } from "@hearth/look/props/dressing-selection";

import { Component, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import type { EffectComposer as Composer } from "postprocessing";
import { NeutralToneMapping, NoToneMapping, PCFShadowMap, Raycaster, SRGBColorSpace, Vector2, Vector3, type Camera, type Intersection, type Mesh, type Object3D, type PerspectiveCamera, type Scene, type Texture, type WebGLRenderer } from "three";
import { useEditorStore } from "@/editor/store";
import { viewModelOf } from "@/editor/view-line";
import { effectiveHiddenIds } from "@/editor/element-visibility";
import { useAgentHighlightMap } from "@/editor/canvas/agent-effects";
import { usePrefersReducedMotion } from "@/editor/experience/motion";
import { useProfile } from "@/shell/LayoutProvider";
import "@hearth/words/walkthrough";
import { useWords } from "@/words/use-words";
import { siteNorthDeg } from "@/core/site";
import { createMaterialLibrary } from "../textures";
import { clearPropGeometryCache } from "@hearth/look/props/shapes";
import { useExploreStore } from "../store";
import { ExploreHud } from "../ui/ExploreHud";
import { XrayLayer } from "../xray/XrayLayer";
import type { ExploreQuality, ExploreShotResult } from "../contracts";
import { AGENT_TINT, dprCap, LOOK } from "./look";
import { nightAmount, skyFromTime } from "./sun";
import { gradeBalance } from "./grade";
import { nightFade } from "./night-sky";
import { ExploreLighting, ExploreLampPool, LiteLighting, type LampPoolHandle } from "./lighting";
import { SETTLED_RESIZE } from "@/lib/settled-resize";
import { ExplorePost } from "./post";
import { boundsOf, buildExploreHouse, disposeBuild, yieldToMain, type ExploreBuild } from "./prepare";
import { detectExploreChanges, hiddenLevelIds, hiddenSiteChanged } from "./changes";
import { SceneAssembly, type SurfaceGlow } from "./scene-assembly";
import { ExploreNavigation, type NavigationHouse } from "./controls/navigation";
import { batchTriangles, disposeBatch, lookupTriangle } from "./assemble";
import { onlyFinishChanges, updateFinishBatches } from "./finishes";
import { adaptExposure, setIndoorMask, type ProbeField } from "./probes";
import { buildIndoorMask } from "./indoor-mask";
import { probeRooms } from "./probe-rooms";
import { frameShot, type ShotPose } from "./photo/framing";
import { ExploreInteractions } from "./interactions";
import { InteractionPrompt } from "./InteractionPrompt";
import { develop, takePicture } from "./photo/photographer";
import { BRANCH_PROBE_M, PLANTING_ID, nearPastBranches, setLensNear, type LensRay } from "./photo/branches";
import { walkLens } from "./walk-lens";
import { entryResolution, entryTarget, fitResolution, medianMs } from "./resolution";
import { isSoftwareRenderer, pageIsDrawnBySoftware } from "@hearth/look";

interface Visit extends NavigationHouse { build: ExploreBuild; revision: number }

function releaseVisit(visit: Visit | null, keep: ReadonlySet<Visit["build"]["batches"][number]>): void {
  if (!visit) return;
  visit.assembly.dispose();
  for (const batch of visit.build.batches) {
    if (!keep.has(batch)) disposeBatch(batch);
  }
}

function keepPreviousVisit(previous: Visit | null, next: Visit, beforeRef: { current: Visit | null }): void {
  if (!previous || previous === next) return;
  const retiring = beforeRef.current;
  if (retiring && retiring !== previous) {
    releaseVisit(retiring, new Set([...previous.build.batches, ...next.build.batches]));
  }
  previous.assembly.group.visible = false;
  beforeRef.current = previous;
  useExploreStore.getState().setHasBefore(true);
  useExploreStore.getState().setComparing(false);
}

interface ExploreDebug {
  renderer: WebGLRenderer; scene: Scene; camera: Camera;
  editor: typeof useEditorStore;
  explore: typeof useExploreStore;
  loadSample(): Promise<void>;
  step(seconds?: number): void;
  pick(x?: number, y?: number): ReturnType<ExploreNavigation["pick"]>;
  walkWorld(): NavigationHouse["walk"] | null;
  probes(): ProbeField | null;
  materialResources(): { materials: number; textures: number; textureBytes: number };
  benchmark(frames?: number): { fps: number; maxFrameMs: number; frames: number; dpr: number };
  composer(): Composer | null;
  /** Set the drawing resolution the way a slow walk does; returns the current one. */
  dpr(value?: number): number;
  /** Picks the pixel ratio for the visit now, as arriving in a room would. */
  decideResolution(): void;
  /** Triangles and batches by what they are: walls, trim, furniture, devices... */
  layerStats(): Record<string, { triangles: number; ranges: number }>;
  stats(): { buildTriangles: number; entry: { medianMs: number; from: number; to: number; software: boolean } | null; draws: number; triangles: number; geometries: number; textures: number; buildMs: number; readyMs: number; updateMs: number; fps: number; maxFrameMs: number; frames: number; dpr: number; batches: number; status: string; pose: unknown };
}
declare global { interface Window { __HEARTH_EXPLORE__?: ExploreDebug } }
const EMPTY_BOUNDS = { minX: -5, minY: 0, minZ: -5, maxX: 5, maxY: 6, maxZ: 5 };
/** Longest a picture waits for the walkthrough to show the latest house. */
const PICTURE_WAIT_MS = 120_000;
/**
 * Where each step of the first opening ends on the progress shown, roughly in
 * proportion to the time it takes on a large house, so the drawing never
 * finishes early and then waits. Capturing each room's light is the longest
 * step when there is one.
 */
const OPENING = {
  lit: { built: 0.42, compiled: 0.48, warmed: 0.56 },
  unlit: { built: 0.8, compiled: 0.88, warmed: 0.97 },
};

class ExploreBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { useExploreStore.getState().setStatus("error", "The house view needs a moment. Leave Explore and try again."); }
  render() { return this.state.failed ? null : this.props.children; }
}

/** Puts a house's pictures on the GPU a few at a time, so no first look at a room has to wait for one. */
async function uploadTextures(gl: WebGLRenderer, textures: readonly Texture[], keepGoing: () => boolean): Promise<void> {
  for (let i = 0; i < textures.length; i += 1) {
    gl.initTexture(textures[i]!);
    if (i % 4 === 3) {
      await yieldToMain();
      if (!keepGoing()) return;
    }
  }
}

/** Builds each visit in the background; old geometry stays visible until its replacement is ready. */
function ExploreScene({ wrapper, quality, active, lite }: { wrapper: RefObject<HTMLDivElement | null>; quality: ExploreQuality; active: boolean; lite: boolean }) {
  const get = useThree((state) => state.get);
  const invalidate = useThree((state) => state.invalidate);
  const advance = useThree((state) => state.advance);
  const setDpr = useThree((state) => state.setDpr);
  const size = useThree((state) => state.size);
  const [visit, setVisit] = useState<Visit | null>(null);
  const live = useRef<Visit | null>(null);
  /** The pixel ratio is chosen once, the first time the person comes to rest in a room. */
  const resolutionDecided = useRef(false);
  const wasMoving = useRef(false);
  const settleTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(settleTimer.current), []);
  const beforeVisit = useRef<Visit | null>(null);
  const empty = useExploreStore((state) => state.empty);
  const comparing = useExploreStore((state) => state.comparing);
  const navigation = useRef<ExploreNavigation | null>(null);
  const [interactions] = useState(() => new ExploreInteractions());
  const interactionLighting = useRef({ revision: 0, moving: false, settle: 0 });
  const lampPool = useRef<LampPoolHandle | null>(null);
  const probes = useRef<ProbeField | null>(null);
  /**
   * The finish the house on screen is drawn at. A new choice redraws the house the way an edit does:
   * the person keeps walking in the old picture and the light, lamps and grade change with the house.
   */
  const [drawn, setDrawn] = useState(quality);
  const drawnQuality = useRef(quality);
  const chosenQuality = useRef(quality);
  const refinish = useRef<(() => void) | null>(null);
  // A lighting field made for a new finish arrives after its house: it takes that house's rooms.
  const onProbes = useCallback((field: ProbeField | null) => {
    probes.current = field;
    const shown = live.current;
    if (!field || !shown) return;
    field.setRooms(LOOK.probe.size[drawnQuality.current] ? probeRooms(shown.build.visit) : []);
    field.stale();
  }, []);
  const reducedMotion = usePrefersReducedMotion();
  const reduced = useRef(reducedMotion);
  useEffect(() => { reduced.current = reducedMotion; }, [reducedMotion]);
  const selected = useEditorStore((state) => state.selection);
  const pulses = useEditorStore((state) => state.previewPulseIds);
  const highlights = useAgentHighlightMap();
  const picked = useExploreStore((state) => state.picked);
  const xray = useExploreStore((state) => state.xray);
  const northDeg = useEditorStore((state) => siteNorthDeg(viewModelOf(state).settings?.site));
  const metrics = useRef({ entry: null as null | { medianMs: number; from: number; to: number; software: boolean }, readyMs: 0, updateMs: 0, fps: 0, maxFrameMs: 0, frames: 0, seconds: 0, renders: 0 });
  /** Set for the one frame a picture is drawn from somewhere other than where the person stands. */
  const shot = useRef<ShotPose | null>(null);
  const composer = useRef<Composer | null>(null);

  /**
   * Times a few real frames of the room the person stands in and picks the pixel
   * ratio for the rest of the visit. It runs at rest, so the one reallocation
   * that follows cannot be felt as a hitch in the walk.
   */
  const decideResolution = useCallback(() => {
    if (resolutionDecided.current) return;
    resolutionDecided.current = true;
    const { gl } = get();
    const times: number[] = [];
    const pixel = new Uint8Array(4);
    for (let i = 0; i < LOOK.dpr.entryFrames; i++) {
      const before = performance.now();
      advance(before, true);
      // A one-pixel read waits for the frame everywhere; finish() does not in software.
      const ctx = gl.getContext();
      ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, pixel);
      times.push(performance.now() - before);
    }
    const software = isSoftwareRenderer(gl);
    const top = dprCap(drawnQuality.current, window.devicePixelRatio || 1);
    const start = gl.getPixelRatio();
    let decided = entryResolution(medianMs(times), start, top, entryTarget(software));
    const first = medianMs(times);
    if (software && first > entryTarget(true).targetMs) {
      // Drawing without a GPU: time it again at half the size, so what does not shrink with the picture is known.
      setDpr(start * 0.5);
      const again: number[] = [];
      for (let i = 0; i < LOOK.dpr.entryFrames; i++) {
        const before = performance.now();
        advance(before, true);
        const ctx = gl.getContext();
        ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, pixel);
        again.push(performance.now() - before);
      }
      decided = fitResolution({ ratio: start, ms: first }, { ratio: gl.getPixelRatio(), ms: medianMs(again) }, top, entryTarget(true));
    }
    metrics.current.entry = { medianMs: medianMs(times), from: start, to: decided, software };
    if (Math.abs(decided - gl.getPixelRatio()) > 0.01) { setDpr(decided); advance(performance.now(), true); }
  }, [advance, get, setDpr]);

  useEffect(() => {
    const { gl, scene, camera } = get();
    const root = wrapper.current;
    if (!root) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let abort: AbortController | null = null;
    let displayedHidden = effectiveHiddenIds(viewModelOf(useEditorStore.getState()), []);
    let revision = 0;
    let entered = false;
    let rebuilding = 0;
    const started = performance.now();
    let materials = createMaterialLibrary({ renderer: gl, quality: drawnQuality.current, lite });
    const controls = new ExploreNavigation(camera, gl.domElement, root, () => live.current, invalidate, () => reduced.current);
    controls.setActive(get().frameloop !== "never");
    navigation.current = controls;
    useExploreStore.getState().setStatus("preparing");
    gl.info.autoReset = false;

    async function rebuild() {
      rebuilding += 1;
      try { await rebuildHouse(); } finally {
        rebuilding -= 1;
        // An aborted older build can still be awaiting its texture workers.
        // Retire maps only once no candidate needs them, keeping comparison intact.
        if (alive && rebuilding === 0) materials.retain([
          ...(live.current?.build.batches ?? []),
          ...(beforeVisit.current?.build.batches ?? []),
        ].map((batch) => batch.materialKey));
      }
    }

    async function rebuildHouse() {
      abort?.abort();
      const requestAbort = new AbortController();
      abort = requestAbort;
      // A new finish redraws every storey with materials of its own; the old ones go with the old house.
      const quality = chosenQuality.current;
      const refinishing = quality !== drawnQuality.current;
      const library = refinishing ? createMaterialLibrary({ renderer: gl, quality, lite }) : materials;
      let adopted = !refinishing;
      try { await rebuildWith(requestAbort, quality, refinishing, library, () => { adopted = true; }); } finally {
        if (!adopted) library.dispose();
      }
    }

    async function rebuildWith(requestAbort: AbortController, quality: ExploreQuality, refinishing: boolean, library: typeof materials, adopt: () => void) {
      // What is built is the line the canvases draw (`view-line.ts`): the house, or the preview of an AI turn working on a branch of it, or the branch for the moment of a picture.
      const state = useEditorStore.getState();
      const editor = { ...state, model: viewModelOf(state) };
      const previous = live.current;
      const hidden = effectiveHiddenIds(editor.model, editor.hiddenElementIds);
      const change = previous ? detectExploreChanges(previous.model, editor.model) : { levels: null, site: true };
      const hiddenLevels = hiddenLevelIds(editor.model, displayedHidden, hidden);
      const hiddenSite = hiddenSiteChanged(editor.model, displayedHidden, hidden);
      if (previous && entered && !refinishing && !change && hiddenLevels.length === 0 && !hiddenSite) {
        live.current = { ...previous, model: editor.model };
        useExploreStore.getState().setShownModel(editor.model);
        return;
      }
      const site = refinishing || !previous || Boolean(change?.site) || hiddenSite;
      const groundLevelId = site ? previous?.walk.groundLevelId : null;
      const levels = refinishing || !previous || change?.levels === null ? null : [...new Set([...(change?.levels ?? []), ...hiddenLevels, ...(groundLevelId ? [groundLevelId] : [])])];
      let built: ExploreBuild | null = null;
      let candidate: SceneAssembly | null = null;
      const updateStarted = performance.now();
      try {
        // Painting a surface reuses its geometry; new bands still go through
        // the builders. This keeps colour commits out of the storey rebuild.
        const finishUpdate = entered && previous && !refinishing && hiddenLevels.length === 0 ? updateFinishBatches(previous.model, editor.model, previous.build.batches) : null;
        if (finishUpdate) {
          built = { ...previous!.build, batches: finishUpdate.created };
          await materials.prepare(finishUpdate.created.map((batch) => batch.materialKey));
          if (!alive || requestAbort.signal.aborted) { disposeBuild(built); return; }
          candidate = new SceneAssembly(finishUpdate.batches, materials, quality, interactions, lite);
          candidate.setFurnitureVisible(!useExploreStore.getState().empty);
          candidate.setXray(useExploreStore.getState().xray, controls.pose.levelId ?? editor.activeLevelId, controls.destinationLevelId);
          await gl.compileAsync(candidate.group, camera, scene);
          // A new finish may have retired these materials while the shaders compiled.
          if (!alive || requestAbort.signal.aborted) { candidate.dispose(); disposeBuild(built); return; }
          await uploadTextures(gl, candidate.textures(), () => alive && !requestAbort.signal.aborted);
          if (!alive || requestAbort.signal.aborted) { candidate.dispose(); disposeBuild(built); return; }
          candidate.tick(1);
          scene.add(candidate.group);
          const next: Visit = { ...previous!, model: editor.model, assembly: candidate, revision: ++revision, build: { ...previous!.build, batches: finishUpdate.batches } };
          live.current = next;
          keepPreviousVisit(previous, next, beforeVisit);
          setVisit(next);
          useExploreStore.setState({ shownModel: next.model, shownVisit: built.visit });
          gl.shadowMap.needsUpdate = true;
          probes.current?.stale();
          metrics.current.updateMs = performance.now() - updateStarted;
          useExploreStore.getState().setStatus("ready");
          invalidate();
          return;
        }
        const opening = LOOK.probe.size[quality] ? OPENING.lit : OPENING.unlit;
        // the walls and roofs come from the compiler's building (made in an idle moment, one answer per house version)
        const compiled = await (await import("@/editor/compiled-house")).compiledHouseOf(editor.model, requestAbort.signal);
        if (!alive || requestAbort.signal.aborted) return;
        built = await buildExploreHouse({ model: editor.model, compiled, quality, lite, materials: library, hiddenIds: editor.hiddenElementIds, levels, site, groundTriangles: previous?.walk.groundTriangles, signal: requestAbort.signal, onProgress: entered ? undefined : (label, fraction) => useExploreStore.getState().setProgress(label, fraction * opening.built) });
        if (!alive || requestAbort.signal.aborted) { disposeBuild(built); return; }
        const retained = previous?.build.batches.filter((batch) => batch.levelId === null ? !site : levels !== null && !levels.includes(batch.levelId)) ?? [];
        const retainedLights = previous?.build.lights.filter((light) => levels !== null && !levels.includes(light.levelId)) ?? [];
        const batches = [...retained, ...built.batches];
        candidate = new SceneAssembly(batches, library, quality, interactions, lite);
        candidate.setFurnitureVisible(!useExploreStore.getState().empty);
        candidate.setXray(useExploreStore.getState().xray, controls.pose.levelId ?? editor.activeLevelId, controls.destinationLevelId);
        // Compile with the actual scene's lighting and environment before exposing geometry.
        await gl.compileAsync(candidate.group, camera, scene);
        if (!alive || requestAbort.signal.aborted) { candidate.dispose(); disposeBuild(built); return; }
        if (!entered) useExploreStore.getState().setProgress("Setting the light", opening.compiled);
        candidate.tick(1);
        scene.add(candidate.group);
        const next: Visit = { model: editor.model, walk: built.walk, assembly: candidate, revision: ++revision, build: { ...built, batches, lights: [...retainedLights, ...built.lights], bounds: boundsOf(batches, editor.model) } };
        live.current = next;
        if (entered && previous) controls.reconcileWalk(previous.walk);
        // what reconcileWalk cannot see: a glide to a storey the new house no longer has, and the camera's storey in the other modes
        if (entered) controls.followHouse();
        displayedHidden = hidden;
        if (refinishing) {
          adopt();
          const old = materials;
          materials = library;
          drawnQuality.current = quality;
          setDrawn(quality);
          // The new finish costs differently: never sharper than it allows, and measured again at the next rest.
          resolutionDecided.current = false;
          const cap = dprCap(quality, window.devicePixelRatio || 1);
          if (gl.getPixelRatio() > cap) setDpr(cap);
          // The same house at the old finish is not a "before": it goes, with any kept for comparison, and their materials.
          releaseVisit(beforeVisit.current, new Set());
          beforeVisit.current = null;
          releaseVisit(previous, new Set());
          useExploreStore.getState().setHasBefore(false);
          old.dispose();
        } else keepPreviousVisit(previous, next, beforeVisit);
        setVisit(next);
        useExploreStore.setState({ shownModel: next.model, shownVisit: built.visit });
        gl.shadowMap.needsUpdate = true;
        probes.current?.setRooms(LOOK.probe.size[quality] ? probeRooms(built.visit) : []);
        setIndoorMask(buildIndoorMask(built.visit));
        if (entered) probes.current?.stale();
        invalidate();
        await yieldToMain();
        if (!alive || requestAbort.signal.aborted) return;
        // A fresh composed frame also uploads textures and warms the post-processing shaders.
        advance(performance.now(), true);
        if (!entered) {
          // The first composed frame completes the local environment bake.
          // Compile its final material variants before the entrance approach.
          await gl.compileAsync(scene, camera);
          await yieldToMain();
          await uploadTextures(gl, candidate?.textures() ?? [], () => alive && !requestAbort.signal.aborted);
          if (!alive || requestAbort.signal.aborted) return;
          // Each room's own light, captured before the first look inside.
          const field = probes.current;
          if (field) {
            const lightIn = () => useExploreStore.getState().setProgress("Letting the light in", opening.warmed + (0.99 - opening.warmed) * field.capturedShare());
            lightIn();
            while (field.captureNext(scene)) {
              lightIn();
              await yieldToMain();
              if (!alive || requestAbort.signal.aborted) return;
            }
            field.settle();
          }
          advance(performance.now(), true);
          controls.enter(); entered = true;
          metrics.current.readyMs = performance.now() - started;
          useExploreStore.getState().setProgress("The house is ready", 1);
          useExploreStore.getState().setStatus("ready");
          if (process.env.NODE_ENV !== "production") console.info(`[explore] ready in ${Math.round(metrics.current.readyMs)}ms`, gl.info.render);
        } else {
          metrics.current.updateMs = performance.now() - updateStarted;
          useExploreStore.getState().setStatus("ready");
          if (process.env.NODE_ENV !== "production") console.info(`[explore] updated ${levels?.join(",") ?? "all storeys"} in ${Math.round(metrics.current.updateMs)}ms`);
        }
      } catch (cause) {
        if (candidate && live.current?.assembly !== candidate) candidate.dispose();
        if (built && live.current?.build.batches !== built.batches && live.current?.assembly !== candidate) disposeBuild(built);
        if (!alive || requestAbort.signal.aborted) return;
        useExploreStore.getState().setStatus("error", "The house view could not open. Leave Explore and try again.");
        if (process.env.NODE_ENV !== "production") console.error("[explore] preparation", cause);
      }
    }
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      const shown = viewModelOf(state);
      const shownBefore = viewModelOf(previous);
      if (shown === shownBefore && state.hiddenElementIds === previous.hiddenElementIds) return;
      abort?.abort();
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; void rebuild(); }, onlyFinishChanges(shownBefore, shown) ? 16 : 100);
    });
    void rebuild();
    refinish.current = () => { abort?.abort(); if (timer) clearTimeout(timer); timer = null; void rebuild(); };
    useExploreStore.getState().registerCapture(async (maxEdge = 1024) => {
      if (!live.current || get().frameloop === "never") return null;
      const edge = Number.isFinite(maxEdge) ? Math.max(1, Math.floor(maxEdge)) : 1024;
      // Render and drawImage run synchronously in this task; no preserved back buffer is needed.
      advance(performance.now(), true);
      const source = gl.domElement;
      const scale = Math.min(1, edge / Math.max(source.width, source.height));
      const picture = document.createElement("canvas");
      picture.width = Math.max(1, Math.round(source.width * scale)); picture.height = Math.max(1, Math.round(source.height * scale));
      const context = picture.getContext("2d");
      if (!context) return null;
      context.drawImage(source, 0, 0, picture.width, picture.height);
      return picture.toDataURL("image/jpeg", 0.85);
    });

    const probe = new Raycaster();
    probe.far = BRANCH_PROBE_M;
    const probeHits: Intersection[] = [];
    const across = new Vector2();
    /** What rays across the picture meet near the lens, nearest first, telling planting from the rest. */
    const lensRays = (visit: Visit, lens: PerspectiveCamera): LensRay[] => {
      const rays: LensRay[] = [];
      for (const y of [-0.9, -0.3, 0.3, 0.9]) {
        for (const x of [-0.9, -0.45, 0, 0.45, 0.9]) {
          probe.setFromCamera(across.set(x, y), lens);
          probe.far = BRANCH_PROBE_M;
          probeHits.length = 0;
          probe.intersectObjects(visit.assembly.pickMeshes, false, probeHits);
          const { x: dx, y: dy, z: dz } = probe.ray.direction;
          rays.push({
            direction: { x: dx, y: dy, z: dz },
            hits: probeHits.map((hit) => {
              const batch = visit.assembly.batchesByMesh.get(hit.object as Mesh);
              const range = batch && hit.faceIndex != null ? lookupTriangle(batch.ranges, hit.faceIndex) : null;
              return { distance: hit.distance, planting: Boolean(range && PLANTING_ID.test(range.elementId)) };
            }),
          });
        }
      }
      return rays;
    };

    /** Light and dress the house for a picture whose camera is already in place; returns how to undo it. */
    const stage = (pose: ShotPose, keepXray: boolean) => {
      const visit = live.current;
      const field = probes.current;
      const personRoom = field?.focusedRoomId ?? null;
      const exposure = gl.toneMappingExposure;
      const xray = useExploreStore.getState().xray;
      const hidden: Object3D[] = [];
      shot.current = pose;
      if (visit) {
        visit.assembly.setXray(keepXray ? xray : { ...xray, on: false }, pose.levelId ?? controls.pose.levelId, null);
        visit.assembly.tick(LOOK.xray.fadeSeconds);
        if (!keepXray) {
          // A plain picture of the house: no x-ray, notes, measurements or highlights.
          visit.assembly.setHighlightsVisible(false);
          scene.traverse((object) => { if (object.userData.exploreXrayOverlay && object.visible) hidden.push(object); });
          for (const object of hidden) object.visible = false;
        }
      }
      if (xray.on) gl.shadowMap.needsUpdate = true;
      lampPool.current?.snap();
      field?.focus(pose.roomId, [pose.x, pose.y, pose.z]);
      field?.refresh(pose.roomId, scene);
      field?.settle();
      // Out in the garden the camera may stand in a tree: the picture starts past the leaves at the lens.
      const lens = camera as PerspectiveCamera;
      const near = lens.near;
      const start = visit && pose.roomId === null ? nearPastBranches(lensRays(visit, lens), lens.getWorldDirection(new Vector3()), near) : null;
      if (start !== null) setLensNear(lens, start, composer.current);
      return () => {
        shot.current = null;
        if (start !== null) setLensNear(lens, near, composer.current);
        for (const object of hidden) object.visible = true;
        visit?.assembly.setHighlightsVisible(true);
        controls.syncXray(true);
        if (xray.on) gl.shadowMap.needsUpdate = true;
        lampPool.current?.snap();
        field?.focus(personRoom);
        field?.settle();
        gl.toneMappingExposure = exposure;
      };
    };
    /** The walkthrough shows the latest house, fully lit. */
    const current = async () => {
      const until = performance.now() + PICTURE_WAIT_MS;
      while (alive) {
        const status = useExploreStore.getState().status;
        if (status === "error") return false;
        if (entered && live.current && timer === null && rebuilding === 0 && status === "ready") return true;
        if (performance.now() > until) return false;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return false;
    };
    // Outside pictures avoid spots where a tree or hedge stands between the camera and the house.
    const sight = new Raycaster();
    sight.firstHitOnly = true;
    const sightHits: Intersection[] = [];
    const sightClear = (from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }) => {
      const visit = live.current;
      if (!visit) return true;
      const direction = new Vector3(to.x - from.x, to.y - from.y, to.z - from.z);
      sight.far = direction.length();
      sight.set(new Vector3(from.x, from.y, from.z), direction.normalize());
      sightHits.length = 0;
      sight.intersectObjects(visit.assembly.pickMeshes, false, sightHits);
      const hit = sightHits[0];
      const batch = hit ? visit.assembly.batchesByMesh.get(hit.object as Mesh) : undefined;
      const range = batch && hit?.faceIndex != null ? lookupTriangle(batch.ranges, hit.faceIndex) : null;
      return !range || !range.elementId.startsWith("site:") || range.elementId === "site:ground";
    };
    useExploreStore.getState().registerPhotographer(async (shots, maxEdge = 1024) => {
      if (!(await current())) return shots.map(() => ({ ok: false, reason: "The walkthrough is still getting the house ready." }));
      const darkroom = { gl, camera: camera as PerspectiveCamera, render: () => advance(performance.now(), true), stage };
      const results: ExploreShotResult[] = [];
      for (const request of shots) {
        const visit = live.current;
        if (!alive || !visit) { results.push({ ok: false, reason: "The walkthrough closed." }); continue; }
        if (request.subject.kind === "view") {
          advance(performance.now(), true);
          const canvas = gl.domElement;
          const picture = develop(canvas, canvas.width / Math.max(1, canvas.height), maxEdge);
          results.push(picture ? { ok: true, ...picture, roomId: controls.pose.roomId, levelId: controls.pose.levelId } : { ok: false, reason: "The picture did not come out." });
          continue;
        }
        const pose = frameShot({ model: visit.model, world: visit.walk, bounds: visit.build.bounds, sightClear }, request.subject, request.lens);
        if (!pose) { results.push({ ok: false, reason: "That is not somewhere in this house a camera can stand." }); continue; }
        const picture = takePicture(darkroom, pose, request.xray === true, maxEdge);
        // The person's own view goes back on screen before anything paints.
        if (get().frameloop !== "never") advance(performance.now(), true);
        results.push(picture ? { ok: true, ...picture, roomId: pose.roomId, levelId: pose.levelId } : { ok: false, reason: "The picture did not come out." });
        await yieldToMain();
      }
      return results;
    });
    if (process.env.NODE_ENV !== "production") window.__HEARTH_EXPLORE__ = {
      renderer: gl, scene, camera, editor: useEditorStore, explore: useExploreStore,
      pick: (x, y) => controls.pick(x, y),
      walkWorld: () => live.current?.walk ?? null,
      probes: () => probes.current,
      materialResources: () => materials.stats(),
      composer: () => composer.current,
      dpr: (value) => { if (value) get().setDpr(value); return get().viewport.dpr; },
      decideResolution: () => { decideResolution(); },
      layerStats: () => {
        const stats: Record<string, { triangles: number; ranges: number }> = {};
        for (const batch of live.current?.build.batches ?? []) {
          const index = batch.geometry.index?.count ?? batch.geometry.getAttribute("position").count;
          const share = index / 3 / Math.max(1, batch.ranges.length);
          for (const range of batch.ranges) {
            const row = (stats[range.layer] ??= { triangles: 0, ranges: 0 });
            row.triangles += Math.round(share);
            row.ranges += 1;
          }
        }
        return stats;
      },
      benchmark: (count = 30) => {
        const frames = Math.max(2, Math.min(120, Math.floor(count)));
        controls.navigate({ kind: "overview" }, frames / 60, false);
        let maxFrameMs = 0;
        const started = performance.now();
        for (let i = 0; i < frames; i++) {
          const before = performance.now();
          controls.tick(1 / 60, before);
          advance(performance.now(), true);
          gl.getContext().finish();
          maxFrameMs = Math.max(maxFrameMs, performance.now() - before);
        }
        return { fps: frames * 1000 / (performance.now() - started), maxFrameMs, frames, dpr: gl.getPixelRatio() };
      },
      loadSample: async () => {
        const { buildSampleHouse } = await import("@/systems/sample");
        useEditorStore.getState().loadModel({ ...buildSampleHouse(), id: "house_explore_qa", name: "Explore QA house" });
      },
      step: (seconds = 3) => {
        // Collaborative previews may pause animation frames when their tab is off screen.
        const steps = Math.ceil(Math.max(0, Math.min(seconds, 10)) * 60);
        for (let i = 0; i < steps; i += 1) {
          const now = performance.now() + i * 1000 / 60;
          controls.tick(1 / 60, now);
          lampPool.current?.tick(1 / 60, now);
        }
        lampPool.current?.resetClock();
        controls.resetClock();
        controls.tick(0, performance.now());
        live.current?.assembly.tick(Math.max(0, seconds));
        const prefs = useExploreStore.getState();
        gl.toneMappingExposure = 2 ** (LOOK.exposure.baseStops + (lite ? LOOK.lite.exposureStops : 0) + prefs.exposure + roomStops(probes.current, controls.pose.roomId, prefs.timeOfDay));
        advance(performance.now(), true);
      },
      stats: () => ({ buildTriangles: batchTriangles(live.current?.build.batches ?? []), entry: metrics.current.entry, draws: gl.info.render.calls, triangles: gl.info.render.triangles, geometries: gl.info.memory.geometries, textures: gl.info.memory.textures, buildMs: live.current?.build.ms ?? 0, readyMs: metrics.current.readyMs, updateMs: metrics.current.updateMs, fps: metrics.current.fps, maxFrameMs: metrics.current.maxFrameMs, frames: metrics.current.renders, dpr: gl.getPixelRatio(), batches: live.current?.build.batches.length ?? 0, status: useExploreStore.getState().status, pose: useExploreStore.getState().pose }),
    };
    return () => {
      alive = false; abort?.abort(); if (timer) clearTimeout(timer); unsubscribe(); controls.dispose();
      refinish.current = null;
      navigation.current = null;
      const current = live.current;
      const before = beforeVisit.current;
      before?.assembly.dispose();
      current?.assembly.dispose();
      const keep = new Set(current?.build.batches ?? []);
      if (before) for (const batch of before.build.batches) if (!keep.has(batch)) disposeBatch(batch);
      if (current) disposeBuild(current.build);
      live.current = null;
      beforeVisit.current = null;
      clearPropGeometryCache(); materials.dispose(); setIndoorMask(null); useExploreStore.getState().registerCapture(null); useExploreStore.getState().registerPhotographer(null); useExploreStore.getState().resetVisit();
      if (process.env.NODE_ENV !== "production" && window.__HEARTH_EXPLORE__?.renderer === gl) delete window.__HEARTH_EXPLORE__;
    };
  }, [advance, decideResolution, get, interactions, invalidate, lite, setDpr, wrapper]);

  useEffect(() => {
    if (chosenQuality.current === quality) return;
    chosenQuality.current = quality;
    refinish.current?.();
  }, [quality]);

  // An upright phone sees wider than a landscape view would give it.
  useEffect(() => {
    const camera = get().camera as PerspectiveCamera;
    const lens = walkLens(size.width / size.height);
    camera.fov = lens.fov;
    camera.near = lens.near;
    camera.updateProjectionMatrix();
    invalidate();
  }, [get, invalidate, size.width, size.height]);

  useEffect(() => {
    navigation.current?.setActive(active);
    lampPool.current?.resetClock();
    if (active) invalidate();
  }, [active, invalidate]);

  const glows = useMemo(() => {
    const result = new Map<string, SurfaceGlow>();
    for (const [id, kind] of highlights) result.set(id, { elementId: id, color: AGENT_TINT[kind] ?? AGENT_TINT.pulse!, strength: LOOK.highlight.agentOpacity });
    for (const id of pulses) result.set(id, { elementId: id, color: AGENT_TINT.pulse!, strength: LOOK.highlight.agentOpacity });
    for (const id of selected) result.set(id, { elementId: id, surface: picked?.elementId === id ? picked.surface : undefined, color: LOOK.highlight.picked, strength: LOOK.highlight.pickedOpacity, lift: true });
    if (picked && readDressingPick(picked.elementId)) {
      result.set(picked.elementId, { elementId: picked.elementId, color: LOOK.highlight.picked, strength: LOOK.highlight.pickedOpacity, lift: true });
    }
    return [...result.values()];
  }, [highlights, picked, pulses, selected]);
  useEffect(() => { visit?.assembly.setHighlights(glows); invalidate(); }, [glows, visit, invalidate]);
  useEffect(() => {
    visit?.assembly.setFurnitureVisible(!empty);
    beforeVisit.current?.assembly.setFurnitureVisible(!empty);
    get().gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [empty, visit, invalidate, get]);
  useEffect(() => {
    const current = live.current;
    if (!current) return;
    current.assembly.group.visible = !comparing;
    const before = beforeVisit.current;
    if (before) before.assembly.group.visible = comparing;
    get().gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [comparing, visit, invalidate, get]);
  useEffect(() => { get().gl.shadowMap.needsUpdate = true; invalidate(); }, [visit, xray, get, invalidate]);

  useFrame((_, elapsed) => {
    const gl = get().gl;
    metrics.current.renders += 1;
    gl.info.reset();
    const dt = Math.min(0.05, elapsed);
    const now = performance.now();
    // A picture's frame stands where its camera was put; the person's walk waits.
    const picture = shot.current;
    const moving = picture ? false : navigation.current?.tick(dt, now) ?? false;
    const fading = live.current?.assembly.tick(dt, reduced.current, navigation.current?.pose) ?? false;
    if (fading) gl.shadowMap.needsUpdate = true;
    const navPose = navigation.current?.pose;
    if (!picture) {
      // Arriving and standing still in a room is the one moment the resolution may change.
      if (wasMoving.current && !moving && navPose?.roomId && !resolutionDecided.current) {
        window.clearTimeout(settleTimer.current);
        settleTimer.current = window.setTimeout(() => decideResolution(), 1200);
      }
      wasMoving.current = moving;
    }
    const roomId = picture ? picture.roomId : navPose?.roomId ?? null;
    const at = picture ? [picture.x, picture.y, picture.z] as [number, number, number] : navPose ? [navPose.x, navPose.eyeY, navPose.z] as [number, number, number] : null;
    probes.current?.focus(roomId, at);
    const state = useExploreStore.getState();
    const stops = LOOK.exposure.baseStops + (lite ? LOOK.lite.exposureStops : 0) + state.exposure + roomStops(probes.current, roomId, state.timeOfDay);
    const field = probes.current;
    gradeBalance.fromArray(field && field.indoor > 0 ? field.balance : roomId ? LOOK.probe.uncaptured.balance : [1, 1, 1]);
    const targetExposure = 2 ** stops;
    // A picture is exposed for its own room at once; the eye adapts over time.
    if (picture) gl.toneMappingExposure = targetExposure;
    else gl.toneMappingExposure = adaptExposure(gl.toneMappingExposure, targetExposure, dt);
    const adapting = Math.abs(Math.log2(Math.max(gl.toneMappingExposure, 1e-4)) - Math.log2(Math.max(targetExposure, 1e-4))) > LOOK.exposure.deadbandStops + 0.02;
    live.current?.assembly.setLampGlow(nightAmount(state.timeOfDay));
    const lighting = interactionLighting.current;
    if (lighting.revision !== interactions.revision) {
      lighting.revision = interactions.revision;
      lighting.settle = 1.5;
      probes.current?.stale();
    } else if (lighting.settle > 0) {
      lighting.settle = Math.max(0, lighting.settle - dt);
      // Refresh indirect light once the physical lamps have finished fading.
      if (lighting.settle === 0) probes.current?.stale();
    }
    const xrayFading = live.current?.assembly.xrayFading ?? false;
    if (lighting.moving && !xrayFading) probes.current?.stale();
    lighting.moving = xrayFading;
    if (moving || fading || adapting || lighting.settle > 0) invalidate();
    if (moving && elapsed < 0.25) {
      const stats = metrics.current;
      stats.maxFrameMs = Math.max(stats.maxFrameMs, Math.min(1000, elapsed * 1000));
      stats.frames += 1; stats.seconds += elapsed;
      if (stats.seconds > 1) { stats.fps = stats.frames / stats.seconds; stats.frames = 0; stats.seconds = 0; }
    }
  });

  return (
    <>
      {lite
        ? <LiteLighting bounds={visit?.build.bounds ?? EMPTY_BOUNDS} northDeg={northDeg} />
        : <ExploreLighting bounds={visit?.build.bounds ?? EMPTY_BOUNDS} northDeg={northDeg} quality={drawn} revision={visit?.revision ?? 0} onProbes={onProbes} />}
      {lite ? null : <ExploreLampPool ref={lampPool} key={drawn} lights={visit?.build.lights ?? []} quality={drawn} interactions={interactions} />}
      <InteractionPrompt navigation={navigation} active={active} />
      {lite ? null : <ExplorePost ref={composer} quality={drawn} northDeg={northDeg} />}
      <XrayLayer />
    </>
  );
}

/** Captured rooms carry their own brightness; elsewhere a fixed lift once indoors, and night opens the eye outside. */
function roomStops(field: ProbeField | null, roomId: string | null, hours: number): number {
  const north = siteNorthDeg(useEditorStore.getState().model.settings?.site);
  const night = nightFade(skyFromTime(hours, north).daylight);
  const outside = LOOK.exposure.nightStops * night;
  const trim = LOOK.exposure.nightRoomTrim * night;
  if (field && field.indoor > 0) return field.stops - trim * field.indoor + outside * (1 - field.indoor);
  return roomId ? LOOK.exposure.indoorStops - trim : outside;
}

/** Shared browser/desktop canvas, focused for walking while the HUD remains ordinary DOM. */
export const ExploreView = memo(function ExploreView({ active = true }: { active?: boolean }) {
  const wrapper = useRef<HTMLDivElement>(null);
  const chosenQuality = useExploreStore((state) => state.quality);
  // Without a GPU the lighter finish is the only one that can walk: it is chosen for the person.
  const lite = pageIsDrawnBySoftware();
  const quality: ExploreQuality = lite ? "smooth" : chosenQuality;
  // The opening finish sets the first pixel ratio; afterwards the scene chooses it (a new finish must not resize the old picture).
  const [dpr] = useState<[number, number]>(() => [LOOK.dpr.software.floor, dprCap(quality)]);
  const houseId = useEditorStore((state) => state.model.id);
  // Looking by capturing the mouse, as in a game, or by dragging, as on a phone.
  const { walkLook } = useProfile();
  const w = useWords();
  useEffect(() => useExploreStore.getState().setMouseLook(walkLook), [walkLook]);
  return (
    <div ref={wrapper} className="absolute inset-0 bg-background outline-none" data-hearth-explore-root tabIndex={0} aria-label={w.t("walkthrough:name")}>
      <ExploreBoundary key={houseId}>
        <Canvas className="hearth-settled-canvas" resize={SETTLED_RESIZE} frameloop={active ? "demand" : "never"} dpr={dpr} shadows={lite ? false : { enabled: true, type: PCFShadowMap }} camera={{ position: [18, 14, 18], fov: LOOK.walk.lens.fovDeg, near: LOOK.walk.lens.near, far: 4000 }} gl={{ antialias: quality === "smooth" && !lite, alpha: false, preserveDrawingBuffer: false, powerPreference: "high-performance" }} onCreated={({ gl }) => { gl.outputColorSpace = SRGBColorSpace; gl.toneMapping = lite ? NeutralToneMapping : NoToneMapping; gl.shadowMap.autoUpdate = false; }}>
          <ExploreScene key={houseId} wrapper={wrapper} quality={quality} active={active} lite={lite} />
        </Canvas>
      </ExploreBoundary>
      {active ? <ExploreHud /> : null}
    </div>
  );
});
