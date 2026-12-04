"use client";

import { Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Html, Text } from "@react-three/drei";
import { Group, Mesh, Vector3 } from "three";
import { EXPLORE_FONT_URL, glyphSafeText } from "./font";
import { photoSession } from "../render/photo/session";
import { useReducedMotion } from "./motion";
import type { SceneLabel } from "./scene-specs";
import { labelDistanceOpacity, selectVisibleLabels, type VisibleLabel } from "./visibility";

interface LabelMesh extends Mesh {
  fillOpacity: number;
  outlineOpacity: number;
}
interface MountedLabel {
  mesh: LabelMesh | Group;
  html?: HTMLDivElement;
  htmlOpacity?: number;
  started: number;
  opacity: number;
  animate: boolean;
  surface?: boolean;
  leaving?: number;
}
type Registry = RefObject<{ byId: Map<string, MountedLabel>; entries: MountedLabel[] }>;
type Timing = RefObject<{ next: number; now: number }>;

function faceCamera(entry: MountedLabel, x: number, z: number, now: number, reduced: boolean): void {
  const { mesh } = entry;
  if (!entry.surface) mesh.rotation.set(0, Math.atan2(x - mesh.position.x, z - mesh.position.z), 0);
  if (entry.started < 0) entry.started = now;
  const departure = entry.leaving === undefined ? 1 : reduced ? 0 : Math.max(0, 1 - (now - entry.leaving) / 0.25);
  const t = reduced || !entry.animate ? 1 : Math.min(1, (now - entry.started) / 0.25);
  const alpha = entry.opacity * (1 - (1 - t) ** 3) * departure;
  if (mesh instanceof Mesh) {
    mesh.fillOpacity = alpha;
    mesh.outlineOpacity = alpha * (entry.surface ? 0.16 : 1);
  } else if (entry.html && entry.htmlOpacity !== alpha) {
    entry.html.style.opacity = String(alpha);
    entry.htmlOpacity = alpha;
  }
}

function registerLabel(registry: Registry, timing: Timing, id: string, animate: boolean, mesh: LabelMesh | Group | null, surface = false, previous: MountedLabel | null = null): void {
  if (mesh) registry.current.byId.set(id, previous && previous.mesh === mesh ? previous : { mesh, started: timing.current.now, opacity: 0, animate, surface });
  else registry.current.byId.delete(id);
  registry.current.entries = Array.from(registry.current.byId.values());
}

function registerHtml(registry: Registry, id: string, element: HTMLDivElement | null): void {
  const entry = registry.current.byId.get(id);
  if (entry && element) entry.html = element;
}

function attachNativeGroup(registry: Registry, timing: Timing, id: string, animate: boolean, group: Group | null, html: RefObject<HTMLDivElement | null>): void {
  registerLabel(registry, timing, id, animate, group);
  registerHtml(registry, id, html.current);
}

function attachNativeHtml(registry: Registry, id: string, html: RefObject<HTMLDivElement | null>, element: HTMLDivElement | null): void {
  html.current = element;
  registerHtml(registry, id, element);
}

function updateVisibility(entry: MountedLabel | undefined, opacity: number): void {
  if (entry) entry.opacity = opacity;
}

/** Widest a floating label runs before it wraps, in letter heights. */
const LABEL_WIDTH_EM = 18;

function VisibleText({ item, entry, halo, registry, timing, leaving }: { leaving?: number; item: SceneLabel; entry: VisibleLabel; halo: string; registry: Registry; timing: Timing }) {
  const id = item.id;
  const animate = !!item.animate;
  const nativeHtml = useRef<HTMLDivElement>(null);
  const saved = useRef<MountedLabel | null>(null);
  // Stable refs keep arrival timing intact when the six-Hz visibility sample changes.
  const attach = useCallback((mesh: LabelMesh | null) => {
    registerLabel(registry, timing, id, animate, mesh, item.surface, saved.current);
    if (mesh) saved.current = registry.current.byId.get(id) ?? null;
  }, [id, animate, registry, timing, item.surface]);
  useLayoutEffect(() => updateVisibility(registry.current.byId.get(id), entry.opacity * (item.opacity ?? 1)), [id, entry.opacity, registry, item.opacity]);
  useLayoutEffect(() => { const mounted = registry.current.byId.get(id); if (mounted) mounted.leaving = leaving; }, [id, registry, leaving]);
  const attachGroup = useCallback((group: Group | null) => attachNativeGroup(registry, timing, id, animate, group, nativeHtml), [registry, timing, id, animate]);
  const attachHtml = useCallback((element: HTMLDivElement | null) => attachNativeHtml(registry, id, nativeHtml, element), [registry, id]);
  // Browser font fallback preserves names beyond Geist's glyph coverage, still offline.
  if (!item.surface && glyphSafeText(item.text) !== item.text.trim()) return <group ref={attachGroup} position={[...item.position]}>
    <Html transform scale={item.size * entry.scale * (10 / 3)} zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
      <div ref={attachHtml} style={{ color: item.color, background: halo, opacity: entry.opacity, font: "12px/1.3 ui-monospace, monospace", padding: "3px 5px", borderRadius: 3, whiteSpace: "pre-wrap", textAlign: "center", width: "max-content", maxWidth: `${LABEL_WIDTH_EM}em` }}>{item.text}</div>
    </Html>
  </group>;
  return <Text
    ref={attach}
    position={[item.position[0], item.position[1], item.position[2]]}
    rotation={item.rotation ? [...item.rotation] : undefined}
    scale={entry.scale}
    font={EXPLORE_FONT_URL}
    fontSize={item.size}
    // A long label wraps into a short block instead of running across the room.
    maxWidth={item.surface ? undefined : item.size * LABEL_WIDTH_EM}
    letterSpacing={0.015}
    textAlign="center"
    anchorX="center"
    anchorY="middle"
    lineHeight={1.3}
    color={item.color}
    outlineColor={halo}
    outlineWidth={item.outlineWidth ?? (item.surface ? "1%" : "9%")}
    outlineBlur={item.surface ? "5%" : "3%"}
    fillOpacity={entry.opacity}
    outlineOpacity={entry.opacity * (item.surface ? .16 : 1)}
    renderOrder={105}
    raycast={() => undefined}
  >
    {glyphSafeText(item.text)}
    <meshBasicMaterial depthTest={!!item.surface || !!item.depthTest} depthWrite={false} toneMapped={false} transparent />
  </Text>;
}

/** Annotations billboard; surface text keeps its sampled plane and orientation. */

export function Labels({ items, halo, leaving, preselected = false }: { items: readonly SceneLabel[]; halo: string; leaving?: number; preselected?: boolean }) {
  const budgeted = preselected || items.every(item => item.surface);
  const points = useMemo(() => items.map((item) => ({ x: item.position[0], y: item.position[1], z: item.position[2] })), [items]);
  const [visible, setVisible] = useState<{ source: readonly SceneLabel[]; list: VisibleLabel[] }>({ source: items, list: [] });
  const meshes = useRef({ byId: new Map<string, MountedLabel>(), entries: [] as MountedLabel[] });
  const timing = useRef({ next: -1, now: -1 });
  const scratch = useRef({ direction: new Vector3(), camera: { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1 } });
  const reducedMotion = useReducedMotion();
  const invalidate = useThree(state => state.invalidate);

  useFrame(({ camera, clock }) => {
    const now = clock.elapsedTime;
    timing.current.now = now;
    // A picture taken elsewhere must not change which labels the person sees.
    if (!photoSession.active && (now >= timing.current.next || visible.source !== items)) {
      timing.current.next = now + 1 / 6;
      camera.getWorldDirection(scratch.current.direction);
      const sample = scratch.current.camera;
      sample.x = camera.position.x;
      sample.y = camera.position.y;
      sample.z = camera.position.z;
      sample.fx = scratch.current.direction.x;
      sample.fy = scratch.current.direction.y;
      sample.fz = scratch.current.direction.z;
      const list = budgeted ? points.map((point, index) => {
        const distance = Math.hypot(point.x - sample.x, point.y - sample.y, point.z - sample.z);
        const opacity = items[index]?.distanceFade === false ? 1 : labelDistanceOpacity(distance);
        return { index, distance, opacity, scale: 1 };
      }) : selectVisibleLabels(points, sample);
      setVisible({ source: items, list });
    }
    const mounted = meshes.current.entries;
    for (let i = 0; i < mounted.length; i++) {
      const entry = mounted[i]!;
      faceCamera(entry, camera.position.x, camera.position.z, now, reducedMotion);
      if (!reducedMotion && entry.animate && (now - entry.started < 0.25 || (entry.leaving !== undefined && now - entry.leaving < 0.25))) invalidate();
    }
  });

  return <group>
    {(budgeted || visible.source === items ? visible.list : []).map((entry) => {
      const item = items[entry.index];
      if (!item) return null;
      return <Suspense key={item.id} fallback={null}><VisibleText item={item} entry={entry} halo={halo} registry={meshes} timing={timing} leaving={leaving} /></Suspense>;
    })}
  </group>;
}
