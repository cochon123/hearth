"use client";

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { HouseModel } from "@/core/model/types";
import { modelBounds } from "@/core/model/queries";
import { getSystem } from "@/systems/registry";
import { planLayerPaint, planLayerRole } from "@/systems/layer-visibility";
import { planCssVars, planPaintFor } from "@/systems/plan-paint";
import type { ViewScreenshot } from "@/agent/tools/capture";
import { svgToPicture } from "./screenshots";
import { compiledHouseOf } from "@/editor/compiled-house";
import { COMPILER_TRADES } from "@/editor/canvas/new-plan";
import { planPictureOf, type PlanPicture } from "./new-plan-picture";

export interface PlanLayerPicture {
  label: string;
  image: string;
}

const EMPTY = new Set<string>();

/**
 * Draw one layer over architecture on every storey that holds it, in a
 * detached plan. The person's canvas, camera, floor, and layer never move.
 */
export async function renderPlanLayerPictures(
  model: HouseModel,
  systemId: string,
  maxEdge = 1600,
): Promise<PlanLayerPicture[]> {
  const system = getSystem(systemId);
  if (!system || systemId === "build-sheet") return [];
  const pictures: PlanLayerPicture[] = [];
  for (const level of model.levels) {
    const holdsLayer = Object.values(model.elements).some(
      (element) => element.levelId === level.id && element.systemId === systemId,
    );
    if (!holdsLayer || !modelBounds(model, level.id)) continue;
    const shot = await drawLevel(model, level.id, systemId, `${level.name} · ${system.label}`, maxEdge);
    if (shot) pictures.push({ label: shot.label, image: shot.image });
  }
  return pictures;
}

/** One storey of a house that is not on screen, as a chat picture. Null when the storey holds nothing to draw. */
export async function renderModelPlanPicture(
  model: HouseModel,
  levelId: string | undefined,
  maxEdge = 1600,
): Promise<ViewScreenshot | null> {
  const level = model.levels.find((l) => l.id === levelId) ?? [...model.levels].sort((a, b) => a.order - b.order)[0];
  if (!level || !modelBounds(model, level.id)) return null;
  return drawLevel(model, level.id, "architecture", `${level.name} plan`, maxEdge);
}

/** One storey as a picture, from the compiler's plan at the ratio that keeps its writing readable at this picture's size. Null when the compiler cannot make this house or this level. */
async function drawLevel(model: HouseModel, levelId: string, systemId: string, label: string, maxEdge: number): Promise<ViewScreenshot | null> {
  const compiled = await compiledHouseOf(model);
  const picture = compiled ? planPictureOf(compiled, levelId, systemId, maxEdge) : null;
  return picture ? drawNewLevel(model, levelId, systemId, label, maxEdge, picture) : null;
}

async function drawNewLevel(model: HouseModel, levelId: string, systemId: string, label: string, maxEdge: number, picture: PlanPicture): Promise<ViewScreenshot> {
  // the compiler draws the architecture and its trades; a layer it has no products for (the finishes) draws itself over it
  const layer = systemId === "architecture" || COMPILER_TRADES.includes(systemId) ? undefined : getSystem(systemId);
  const { viewBox: v } = picture;
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    flushSync(() => {
      root.render(
        <svg xmlns="http://www.w3.org/2000/svg" viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`} width={picture.width} height={picture.height} data-plan-theme="light" data-painter="compiler" data-ratio={picture.ratio} style={planCssVars("light")}>
          <rect x={v.x} y={v.y} width={v.w} height={v.h} fill={planPaintFor("light").background} />
          <g data-hearth-new-plan="true" style={{ opacity: planLayerPaint(planLayerRole("architecture", systemId)).opacity }} dangerouslySetInnerHTML={{ __html: picture.markup }} />
          {layer?.renderLayer ? (
            <g key={layer.id} style={{ opacity: planLayerPaint(planLayerRole(layer.id, systemId)).opacity }}>
              {layer.renderLayer({
                model,
                levelId,
                activeSystemId: systemId,
                isActive: true,
                selection: EMPTY,
                hoveredId: null,
                viewport: { panX: 0, panY: 0, scale: picture.scale },
                snapMm: 0,
                pixelsPerMm: picture.scale,
                draft: null,
                hiddenElementIds: EMPTY,
                showLabels: true,
              })}
            </g>
          ) : null}
        </svg>,
      );
    });
    const svg = container.querySelector("svg");
    const shot = svg ? await svgToPicture(svg, { name: label, view: "plan", label }, maxEdge) : null;
    if (!shot) throw new Error("A plan picture could not be drawn.");
    return shot;
  } finally {
    root.unmount();
  }
}
