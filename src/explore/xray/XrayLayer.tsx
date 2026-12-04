"use client";

import { useMemo } from "react";
import { visitHitPoint } from "@hearth/scene";
import { houseUnits } from "@/core/model/settings";
import { useEditorStore } from "@/editor/store";
import { useDocumentTheme } from "@/editor/use-document-theme";
import { useExploreStore } from "@/explore/store";
import { XRAY_LAYERS, type ExploreAnnotation, type XraySpec } from "@/explore/contracts";
import { tapeLengthMm, snapTape, WALK_MEASURE_DRAFT_ID } from "@/explore/ui/walkthrough-tools";
import { Dimensions, Highlight, Structure, Zone } from "./Geometry";
import { SurfaceMarks } from "./SurfaceMarks";
import { Labels } from "./Labels";
import { SURFACE_INK, xrayPaint } from "./paint";
import { buildAnnotationScene, elementHighlight, scopedLevelIds, type SceneLabel } from "./scene-specs";
import { Services } from "./Services";
import { readXray, filterXray, type XrayBuilt } from "./specs";

const EMPTY_XRAY: XrayBuilt = { lines: [], texts: [], bands: [] };

function ActiveLayer({ xray, annotations }: { xray: XraySpec; annotations: readonly ExploreAnnotation[] }) {
  const settings = useExploreStore((state) => state.shownModel?.settings);
  const visit = useExploreStore((state) => state.shownVisit);
  const activeLevelId = useEditorStore((state) => state.activeLevelId);
  const poseLevelId = useExploreStore((state) => state.pose?.levelId ?? null);
  const renderedLevelIds = useExploreStore((state) => state.xrayLevelIds);
  const measureFrom = useExploreStore((state) => state.measureFrom);
  const measureHover = useExploreStore((state) => state.measureHover);
  const marked = useMemo<readonly ExploreAnnotation[]>(() => {
    if (!visit || !measureFrom || !measureHover) return annotations;
    if (tapeLengthMm(measureFrom, measureHover) < 20) return annotations;
    return [...annotations, {id: WALK_MEASURE_DRAFT_ID, type: "measure", from: visitHitPoint(visit, measureFrom, poseLevelId ?? activeLevelId), to: visitHitPoint(visit, snapTape(measureFrom, measureHover), poseLevelId ?? activeLevelId)}];
  }, [annotations, measureFrom, measureHover, visit, poseLevelId, activeLevelId]);
  const paint = xrayPaint(useDocumentTheme());
  const levelIds = useMemo(() => xray.scope === "level" && renderedLevelIds
    ? renderedLevelIds.filter(id => visit?.levels.some(level => level.id === id))
    : visit ? scopedLevelIds(visit, { scope: xray.scope }, poseLevelId, activeLevelId) : [], [visit, xray.scope, poseLevelId, activeLevelId, renderedLevelIds]);
  const allSpecs = useMemo(() => xray.on && visit ? readXray(visit, { levelIds, layers: XRAY_LAYERS, units: houseUnits(settings) }) : EMPTY_XRAY, [visit, settings, xray.on, levelIds]);
  const built = useMemo(() => filterXray(allSpecs, xray.layers), [allSpecs, xray.layers]);
  const notes = useMemo(() => visit ? buildAnnotationScene(visit, marked, poseLevelId ?? activeLevelId, paint, houseUnits(settings)) : { labels: [], measures: [], highlights: [], zones: [] }, [visit, settings, marked, poseLevelId, activeLevelId, paint]);
  const focus = useMemo(() => {
    if (!visit || !xray.on || !xray.focusIds?.length) return [];
    return xray.focusIds.flatMap((id) => {
      const box = elementHighlight(visit, [id], paint.accent, `focus:${id}`, levelIds);
      return box ? [box] : [];
    });
  }, [visit, xray.on, xray.focusIds, levelIds, paint]);
  const labels = useMemo<SceneLabel[]>(() => [
    ...notes.labels.map((label) => ({ ...label, id: `annotation:${label.id}` })),
  ], [notes.labels]);

  return <group userData={{ exploreXrayOverlay: true }}>
    <SurfaceMarks built={built} paint={SURFACE_INK} fallbackLevelId={poseLevelId ?? activeLevelId} />
    <Structure bands={xray.focusIds?.length ? built.bands.filter(band => band.elementIds.some(id => xray.focusIds!.includes(id))) : built.bands} paint={paint} />
    {xray.on && visit && <Services visit={visit} levelIds={levelIds} layers={xray.layers} focusIds={xray.focusIds} />}
    {focus.map((box) => <Highlight key={box.id} box={box} />)}
    {notes.measures.length > 0 && <Dimensions lines={notes.measures} color={paint.info} halo={paint.halo} surface />}
    {notes.highlights.map((box) => <Highlight key={box.id} box={box} />)}
    {notes.zones.map((zone) => <Zone key={zone.id} zone={zone} color={zone.color ?? paint.zone} />)}
    {labels.length > 0 && <Labels items={labels} halo={paint.textHalo} />}
  </group>;
}

/** Mounted inside Explore's Canvas; dormant visits subscribe only to the two switches. */
export function XrayLayer() {
  const comparing = useExploreStore((state) => state.comparing);
  const xray = useExploreStore((state) => state.xray);
  const annotations = useExploreStore((state) => state.annotations);
  const measuring = useExploreStore((state) => state.tool === "measure" && state.measureFrom !== null);
  if (comparing) return null;
  return xray.on || annotations.length > 0 || measuring ? <ActiveLayer xray={xray} annotations={annotations} /> : null;
}
