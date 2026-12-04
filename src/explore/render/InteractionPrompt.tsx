"use client";

import { Suspense, useMemo, useRef, useState, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { Text } from "@react-three/drei";
import { Group, Quaternion } from "three";
import { EXPLORE_FONT_URL } from "../xray/font";
import { SURFACE_INK, xrayPaint } from "../xray/paint";
import { useDocumentTheme } from "@/editor/use-document-theme";
import { photoSession } from "./photo/session";
import type { InteractionSurface } from "./interaction-surface";
import type { ExploreNavigation } from "./controls/navigation";

/** Text lies flat on a fixed object surface and follows only the object itself. */
export function InteractionPrompt({ navigation, active }: { navigation: RefObject<ExploreNavigation | null>; active: boolean }) {
  const root = useRef<Group>(null);
  const theme = useDocumentTheme();
  const blue = useMemo(() => {
    // Three needs an sRGB colour; the browser resolves the app's OKLCH selection blue.
    if (typeof document === "undefined") return xrayPaint(theme).accent;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d");
    if (!context) return xrayPaint(theme).accent;
    context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--select").trim() || xrayPaint(theme).accent;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map(channel => channel!.toString(16).padStart(2, "0")).join("")}`;
  }, [theme]);
  const [surface, setSurface] = useState<InteractionSurface | null>(null);
  const currentSurface = useRef<InteractionSurface | null>(null);
  const shownLabel = useRef("");
  const rotation = useRef(new Quaternion());
  const [label, setLabel] = useState("");
  useFrame(() => {
    const group = root.current;
    if (!group) return;
    group.visible = active && !photoSession.active;
    if (!group.visible) return;
    const hint = navigation.current?.interactionHint() ?? null;
    const anchor = hint ? navigation.current?.interactionSurface(hint) ?? null : null;
    if (currentSurface.current !== anchor) { currentSurface.current = anchor; setSurface(anchor); }
    const text = hint ? `${navigation.current?.interactionVerb ?? "Press E"} to ${hint.action.label.toLowerCase()}` : "";
    if (shownLabel.current !== text) { shownLabel.current = text; setLabel(text); }
    group.visible = !!anchor;
    if (!anchor) return;
    group.position.copy(anchor.point);
    anchor.mesh.localToWorld(group.position);
    anchor.mesh.getWorldQuaternion(rotation.current);
    group.quaternion.copy(rotation.current).multiply(anchor.rotation);
  });
  return <group ref={root} visible={false}>
    <Suspense fallback={null}>
      <Text font={EXPLORE_FONT_URL} fontSize={surface?.size ?? .045} maxWidth={surface?.width ?? .6} anchorX="center" anchorY="middle" color={blue} outlineColor={SURFACE_INK.textHalo} outlineWidth="1%" outlineOpacity={.18} fillOpacity={.92} raycast={() => undefined}>
        {label}
        <meshBasicMaterial depthTest depthWrite={false} toneMapped={false} transparent polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
      </Text>
    </Suspense>
  </group>;
}
