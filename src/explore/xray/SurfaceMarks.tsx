"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Group, Material, Mesh } from "three";
import { useExploreStore } from "../store";
import { Dimensions } from "./Geometry";
import { Labels } from "./Labels";
import { EMPTY_GAZE, MARK_CAP, gazedWall, markTextCost, sampleGaze, selectMarks, type MarkContext } from "./marks";
import { photoSession } from "../render/photo/session";
import { useReducedMotion } from "./motion";
import type { XrayPaint } from "./paint";
import type { SceneLabel } from "./scene-specs";
import type { XrayBuilt, XrayDimLine, XrayText, World } from "./specs";

const FADE_S = 0.25;
const DETAIL_SIZE_M = 0.085;
const ROOM_NAME_SIZE_M = 0.12;
const OVERVIEW_SIZE_M = 0.6;
const EXTERIOR_SIZE_M = 0.2;

interface Slot {
  text: XrayText;
  line?: XrayDimLine;
  leaving?: number;
}

function floorOffset(text: XrayText, amount: number): World {
  const angle = text.rotation?.[2] ?? 0;
  return [
    text.position[0] - Math.sin(angle) * amount,
    text.position[1],
    text.position[2] - Math.cos(angle) * amount,
  ];
}

function surfaceLabels(text: XrayText, line: XrayDimLine | undefined, paint: XrayPaint): SceneLabel[] {
  const common: SceneLabel = {
    id: text.id,
    position: text.position,
    text: text.text,
    color: paint.text,
    size: line?.kind === "exterior" ? EXTERIOR_SIZE_M : DETAIL_SIZE_M,
    animate: true,
    opacity: .8,
    rotation: text.rotation,
    surface: !!text.rotation,
    depthTest: true,
    distanceFade: !text.overview,
  };
  if (text.kind !== "room") return [common];
  // A compact two-line stamp lets six rooms share the eight-mesh allowance.
  if (text.overview) {
    const size = text.overview === "fly" ? OVERVIEW_SIZE_M : ROOM_NAME_SIZE_M;
    return [{ ...common, size, outlineWidth: "1%" }];
  }
  const [name, detail] = text.text.split("\n");
  return [
    { ...common, text: name!, size: ROOM_NAME_SIZE_M, position: floorOffset(text, 0.1), outlineWidth: "1%" },
    { ...common, id: `${text.id}:detail`, text: detail ?? "", position: floorOffset(text, -0.12), outlineWidth: "1%" },
  ];
}

function setLineOpacity(material: Material, opacity: number): void {
  material.opacity = opacity;
}

/** Fade the text and its tape together, including departures. */
function SurfaceMark({ slot, paint }: { slot: Slot; paint: XrayPaint }) {
  const group = useRef<Group>(null);
  const invalidate = useThree(state => state.invalidate);
  const fade = useRef({ opacity: 0, materials: [] as Material[] });
  const reduced = useReducedMotion();
  const items = useMemo(() => surfaceLabels(slot.text, slot.line, paint), [slot.text, slot.line, paint]);

  useLayoutEffect(() => {
    const materials: Material[] = [];
    group.current?.traverse(object => {
      if (!(object instanceof Mesh) || "fillOpacity" in object) return;
      materials.push(...(Array.isArray(object.material) ? object.material : [object.material]));
    });
    fade.current.materials = materials;
  }, [slot.line]);

  useFrame((_, delta) => {
    const target = slot.leaving === undefined ? 1 : 0;
    const current = fade.current;
    const direction = target ? 1 : -1;
    current.opacity = reduced ? target : Math.max(0, Math.min(1, current.opacity + direction * delta / FADE_S));
    if (current.opacity !== target) invalidate();
    for (const material of current.materials) setLineOpacity(material, current.opacity * 0.42);
  });

  return <group ref={group} userData={{ exploreSurfaceMark: slot.text.id }}>
    {slot.line && <Dimensions lines={[slot.line]} color={paint.line} halo={paint.halo} surface />}
    <Labels items={items} halo={paint.textHalo} leaving={slot.leaving} preselected />
  </group>;
}

function markContext(camera: World, fallbackLevelId: string | null): MarkContext {
  const live = useExploreStore.getState();
  return {
    roomId: live.navMode === "fly" ? null : live.pose?.roomId ?? null,
    levelId: live.pose?.levelId ?? fallbackLevelId,
    lookingAt: live.lookingAt,
    focusIds: live.xray.focusIds,
    cameraOutside: live.navMode === "walk" && !live.pose?.roomId,
    camera,
  };
}

function nextSlots(previous: Slot[], desired: XrayText[], built: XrayBuilt, now: number, reduced: boolean): Slot[] {
  const byText = new Map(built.lines.map(line => [`${line.id}:label`, line]));
  const wanted = new Map(desired.map(text => [text.id, text]));
  const next: Slot[] = [];
  let cost = 0;
  for (const slot of previous) {
    const text = wanted.get(slot.text.id);
    const departing = !reduced && (slot.leaving === undefined || now - slot.leaving < FADE_S);
    if (!text && !departing) continue;
    const retained = text ? { text, line: byText.get(text.id) } : { ...slot, leaving: slot.leaving ?? now };
    const size = markTextCost(retained.text);
    if (cost + size > MARK_CAP) continue;
    next.push(retained);
    cost += size;
  }
  // Departures keep their slots until faded, so transitions also obey the cap.
  for (const text of desired) {
    const size = markTextCost(text);
    if (cost + size > MARK_CAP || next.some(slot => slot.text.id === text.id)) continue;
    next.push({ text, line: byText.get(text.id) });
    cost += size;
  }
  return next;
}

/** Six-Hz selection reads the live gaze without subscribing or rebuilding specs. */
export function SurfaceMarks({ built, paint, fallbackLevelId }: { built: XrayBuilt; paint: XrayPaint; fallbackLevelId: string | null }) {
  const [slots, setSlots] = useState<Slot[]>([]);
  const state = useRef({ next: -1, gaze: EMPTY_GAZE, source: built, dirty: true, slots: [] as Slot[] });
  const reduced = useReducedMotion();
  const invalidate = useThree(state => state.invalidate);

  useEffect(() => useExploreStore.subscribe((live, previous) => {
    const changed = live.pose !== previous.pose || live.lookingAt !== previous.lookingAt ||
      live.xray !== previous.xray || live.navMode !== previous.navMode;
    if (changed) {
      state.current.dirty = true;
      invalidate();
    }
  }), [invalidate]);

  useFrame(({ camera, clock }) => {
    // A picture taken elsewhere must not move the person's marks.
    if (photoSession.active) return;
    const now = clock.elapsedTime;
    const current = state.current;
    if (now < current.next && current.source === built) {
      if (current.dirty) invalidate();
      return;
    }
    current.dirty = false;
    current.next = now + 1 / 6;
    current.source = built;
    const context = markContext([camera.position.x, camera.position.y, camera.position.z], fallbackLevelId);
    current.gaze = sampleGaze(built, context, current.gaze, now);
    const held = !gazedWall(built, context) && current.gaze.wallId && now < current.gaze.until;
    if (held) {
      current.dirty = true;
      invalidate();
    }
    const desired = selectMarks(built, context, current.gaze).texts;
    const next = nextSlots(current.slots, desired, built, now, reduced);
    current.slots = next;
    setSlots(next);
  });

  return <group>{slots.map(slot => <SurfaceMark key={slot.text.id} slot={slot} paint={paint} />)}</group>;
}
