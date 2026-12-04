import { LINTEL_MIN_BEARING_MM, LINTEL_REQUIRED_OVER_MM } from "@hearth/engine/src/core/structure/lintel";
import { MAX_OPENING_EDGE_MM, MAX_ROOF_OVERHANG_MM } from "@hearth/engine/src/core/structure/sizing";
import { MIN_BRACE_PANEL_MM, MIN_SOLID_FRACTION } from "@hearth/engine/src/core/structure/framing";
import { siteSoil } from "@hearth/engine/src/core/site/site";
import { LOAD_PATH_TOLERANCE_MM } from "@hearth/engine/src/core/structure/framing";
import { POST_HEIGHT_TOLERANCE_MM } from "@hearth/engine/src/systems/structure/loadpath";
import { BASIS } from "../basis";
import type { LedgerContext } from "../context";
import { compare, failed, needsInput, ok, proven, round, type Subject } from "../make";
import type { Owed } from "../owed";

/**
 * What the building's structure owes, written from what the checks measured on it (`building-facts.ts`, `StructureFacts`): the generators compare numbers and measure nothing. A wall carries load because of
 * what rests on it, so there is nothing to declare and no mark to trust: a wall that carries has a way down (`structure.load-path`), a footing (`structure.footing`), and a header over every opening
 * (`structure.lintel`). The pieces of one wall run are one wall (the run's id), and one debt: the worse of the pieces stands.
 */
export function structureObligations(ctx: LedgerContext, out: Owed): void {
  const built = ctx.building;
  // A house the importer cannot read has no building, and so no structure: the check has already said so.
  if (!built) return;
  out.merging = true;
  loadPath(ctx, out);
  footings(ctx, out);
  spans(ctx, out);
  roofEdges(ctx, out);
  stairWells(ctx, out);
  bracing(ctx, out);
  beams(ctx, out);
  posts(ctx, out);
  openings(ctx, out);
  out.merging = false;
}

const facts = (ctx: LedgerContext) => ctx.building!.facts.structure;

// ---- Every load has a path to the ground -------------------------------------------------------

function loadPath(ctx: LedgerContext, out: Owed): void {
  for (const m of facts(ctx).loadPaths) {
    const subject: Subject = { key: m.element, elementIds: [m.element], levelId: m.storey };
    const meas = { measured: m.unsupportedMm === null ? null : round(m.unsupportedMm, 0), required: LOAD_PATH_TOLERANCE_MM, unit: "mm" as const, test: "at-most" as const, basis: BASIS.ruleOfThumb };
    out.add(
      m.supported
        ? proven("structure.load-path", subject, meas, ok(m.kind === "wall" ? "wall-lands-on-support" : "post-lands-on-support"))
        : failed("structure.load-path", subject, meas, { code: m.kind === "wall" ? "wall-run-without-support" : "post-without-support", params: { nothingBelow: m.nothingBelow ? 1 : 0 } }, {
            code: "add-support-below",
            params: { withinMm: LOAD_PATH_TOLERANCE_MM },
          }),
    );
  }
}

function footings(ctx: LedgerContext, out: Owed): void {
  const { model } = ctx;
  const soil = siteSoil(model.settings?.site);
  const missing: { what: string; elementIds: string[] }[] = [];
  if (soil === "unknown") missing.push({ what: "site.soil", elementIds: [] });
  if (soil === "fill") missing.push({ what: "site.soil-report", elementIds: [] });
  if (!model.settings?.location?.country) missing.push({ what: "house.location", elementIds: [] });
  for (const f of facts(ctx).footings) {
    const subject: Subject = { key: f.id, elementIds: [f.id], levelId: f.storey };
    const m = { measured: f.sizeMm, required: f.sizeMm, unit: "mm" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
    out.add(
      missing.length > 0
        ? needsInput("structure.footing", subject, m, missing.map((x) => ({ ...x, elementIds: [f.id] })), { code: "footing-assumes-ground", params: { storeys: f.carried } })
        : proven("structure.footing", subject, m, ok("footing-sized", { storeys: f.carried })),
    );
  }
}

// ---- Spans ---------------------------------------------------------------------------------------

function spans(ctx: LedgerContext, out: Owed): void {
  for (const span of facts(ctx).spans) {
    const floor = span.kind === "floor";
    const subject: Subject = { key: span.region, elementIds: [span.region], levelId: span.storey, ...(floor ? { roomId: span.region } : {}) };
    out.add(
      compare(
        floor ? "structure.floor-span" : "structure.roof-span",
        subject,
        { measured: round(span.spanMm, 0), required: span.limitMm, unit: "mm", test: "at-most", basis: BASIS.ruleOfThumb },
        floor
          ? { detail: { code: "joists-span-too-far", params: {} }, satisfy: { code: "add-support-under-span", params: { withinMm: span.limitMm } } }
          : { detail: { code: "roof-spans-too-far", params: {} }, satisfy: { code: "add-support-under-roof", params: { withinMm: span.limitMm } } },
      ),
    );
  }
}

function roofEdges(ctx: LedgerContext, out: Owed): void {
  for (const edge of facts(ctx).roofEdges) {
    const subject: Subject = { key: edge.roof, elementIds: [edge.roof], levelId: edge.storey };
    const m = { measured: round(edge.unsupportedMm, 0), required: MAX_ROOF_OVERHANG_MM, unit: "mm" as const, test: "at-most" as const, basis: BASIS.ruleOfThumb };
    out.add(
      edge.ok
        ? proven("structure.roof-edge-support", subject, m, ok("roof-edge-held"))
        : failed("structure.roof-edge-support", subject, m, { code: "roof-edge-floats", params: {} }, { code: "support-roof-edge", params: { withinMm: MAX_ROOF_OVERHANG_MM } }),
    );
  }
}

function stairWells(ctx: LedgerContext, out: Owed): void {
  for (const opening of facts(ctx).stairOpenings) {
    const subject: Subject = { key: opening.id, elementIds: opening.upper === opening.id ? [opening.id] : [opening.id, opening.upper], levelId: opening.storey };
    const m = { measured: round(opening.longestUnsupportedMm, 0), required: MAX_OPENING_EDGE_MM, unit: "mm" as const, test: "at-most" as const, basis: BASIS.ruleOfThumb };
    out.add(
      opening.ok
        ? proven("structure.stair-opening-support", subject, m, ok("stairwell-edges-held"))
        : failed("structure.stair-opening-support", subject, m, { code: "stairwell-edge-unsupported", params: {} }, { code: "support-stairwell-edge", params: { withinMm: MAX_OPENING_EDGE_MM } }),
    );
  }
}

function bracing(ctx: LedgerContext, out: Owed): void {
  for (const line of facts(ctx).bracing) {
    const walls = line.walls;
    const subject: Subject = { key: `${line.storey}:${line.side}:${walls[0] ?? "none"}`, elementIds: walls, levelId: line.storey };
    const m = { measured: round(line.solidPercent, 0), required: MIN_SOLID_FRACTION * 100, unit: "percent" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
    // Any wall of the line is a way to find it.
    if (line.tooOpen) {
      out.add(failed("structure.lateral-bracing", subject, m, { code: "wall-line-too-open", params: { side: line.side } }, { code: "close-up-openings", params: { solidAtLeastPercent: MIN_SOLID_FRACTION * 100 } }), walls);
    } else if (line.bareCorners.length > 0) {
      out.add(failed("structure.lateral-bracing", subject, m, { code: "no-solid-corner", params: { side: line.side, panelMm: MIN_BRACE_PANEL_MM } }, { code: "leave-solid-corner", params: { panelMm: MIN_BRACE_PANEL_MM } }), walls);
    } else {
      out.add(proven("structure.lateral-bracing", subject, m, ok("wall-line-braced", { side: line.side })), walls);
    }
  }
}

// ---- Beams and posts ----------------------------------------------------------------------------

function beams(ctx: LedgerContext, out: Owed): void {
  for (const beam of facts(ctx).beams) {
    const subject: Subject = { key: beam.id, elementIds: [beam.id], levelId: beam.storey };

    // Both ends rest on something.
    const ends = [
      { end: "start", ...beam.ends.a },
      { end: "end", ...beam.ends.b },
    ];
    const loose = ends.filter((e) => e.kind === "loose" || e.kind === "no-contact");
    const gap = loose.find((e) => e.kind === "no-contact");
    const endM = { measured: ends.length - loose.length, required: 2, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
    out.add(
      loose.length === 0
        ? proven("structure.beam-support", subject, endM, ok("both-ends-bear"))
        : failed("structure.beam-support", subject, endM, gap ? { code: "support-does-not-reach-beam", params: { end: gap.end, gapMm: gap.gapMm! } } : { code: "beam-end-unsupported", params: { ends: loose.map((e) => e.end).join("+") } }, { code: "bear-beam-on-post-or-wall", params: {} }),
    );

    // The longest run between supports.
    if (beam.maxSpanMm !== null) {
      out.add(
        compare(
          "structure.beam-span",
          subject,
          { measured: round(beam.longestSpanMm, 0), required: beam.maxSpanMm, unit: "mm", test: "at-most", basis: BASIS.ruleOfThumb },
          { detail: { code: "beam-runs-too-far", params: { material: beam.material } }, satisfy: { code: "add-post-under-beam", params: { withinMm: beam.maxSpanMm } } },
        ),
      );
    }

    // A beam sized by span: the engine's own rule of thumb, which says it is not a calculation.
    if (beam.minDepthMm !== null && beam.minWidthMm !== null) {
      const sizeM = { measured: beam.depthMm, required: beam.minDepthMm, unit: "mm" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
      if (beam.depthMm < beam.minDepthMm - 0.5) {
        out.add(failed("structure.beam-size", subject, sizeM, { code: "beam-too-shallow", params: { carries: beam.carries, widthMm: beam.widthMm } }, { code: "deepen-beam", params: { toMm: beam.minDepthMm } }));
      } else if (beam.widthMm < beam.minWidthMm - 0.5) {
        out.add(failed("structure.beam-size", subject, { ...sizeM, measured: beam.widthMm, required: beam.minWidthMm }, { code: "beam-too-narrow", params: { carries: beam.carries } }, { code: "widen-beam", params: { toMm: beam.minWidthMm } }));
      } else {
        out.add(proven("structure.beam-size", subject, sizeM, ok("beam-deep-enough", { carries: beam.carries })));
      }
    }
  }
}

function posts(ctx: LedgerContext, out: Owed): void {
  for (const post of facts(ctx).posts) {
    const subject: Subject = { key: post.id, elementIds: [post.id], levelId: post.storey };
    if (post.minSizeMm !== null) {
      out.add(
        compare(
          "structure.post-size",
          subject,
          { measured: post.sizeMm, required: post.minSizeMm, unit: "mm", test: "at-least", basis: BASIS.ruleOfThumb },
          { detail: { code: "post-too-small", params: { storeysAbove: post.storeysAbove, material: post.material } }, satisfy: { code: "widen-post", params: { toMm: post.minSizeMm } } },
          ok("post-big-enough", { storeysAbove: post.storeysAbove }),
        ),
      );
    }
    const heightM = { measured: post.heightMm, required: post.storeyHeightMm, unit: "mm" as const, test: "within" as const, basis: BASIS.ruleOfThumb };
    out.add(
      Math.abs(post.heightMm - post.storeyHeightMm) > POST_HEIGHT_TOLERANCE_MM
        ? failed("structure.post-height", subject, heightM, { code: "post-not-storey-height", params: { toleranceMm: POST_HEIGHT_TOLERANCE_MM } }, { code: "set-post-height", params: { toMm: post.storeyHeightMm } })
        : proven("structure.post-height", subject, heightM, ok("post-matches-storey")),
    );
  }
}

// ---- Openings in walls that carry load ---------------------------------------------------------------

function openings(ctx: LedgerContext, out: Owed): void {
  for (const o of facts(ctx).openings) {
    const subject: Subject = { key: o.opening, elementIds: [o.opening, o.wall], levelId: o.storey };
    const header = o.header;
    const wide = o.widthMm > LINTEL_REQUIRED_OVER_MM;

    // Does the opening have the header it owes?
    const present = { measured: header ? 1 : 0, required: wide ? 1 : 0, unit: "yes-no" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
    if (wide) {
      out.add(
        header
          ? proven("structure.lintel", subject, present, ok("header-specified", { widthMm: o.widthMm }))
          : failed("structure.lintel", subject, present, { code: "no-header", params: { widthMm: o.widthMm } }, { code: "specify-header", params: { forOpeningOverMm: LINTEL_REQUIRED_OVER_MM } }),
      );
    } else {
      // The engine asks for a header only over this width. That is a plain limit, not a clause.
      out.add(proven("structure.lintel", subject, { ...present, measured: o.widthMm, required: LINTEL_REQUIRED_OVER_MM, unit: "mm", test: "at-most" }, ok("below-header-threshold", { widthMm: o.widthMm })));
    }

    if (!header) {
      if (wide) {
        const missing = [{ what: "opening.lintel", elementIds: [o.opening] }];
        out.add(needsInput("structure.lintel-size", subject, { basis: BASIS.ruleOfThumb }, missing, { code: "no-header", params: {} }));
        out.add(needsInput("structure.lintel-bearing", subject, { basis: BASIS.ruleOfThumb }, missing, { code: "no-header", params: {} }));
      }
      continue;
    }

    out.add(
      compare(
        "structure.lintel-size",
        subject,
        { measured: header.depthMm, required: header.minDepthMm, unit: "mm", test: "at-least", basis: BASIS.ruleOfThumb },
        { detail: { code: "header-too-shallow", params: { material: header.material } }, satisfy: { code: "deepen-header", params: { toMm: header.minDepthMm } } },
      ),
    );

    const builtBearing = Math.min(header.measuredBearingMm.a, header.measuredBearingMm.b);
    const requiredBearing = header.requiredBearingMm;
    const bearingM = { measured: builtBearing, required: requiredBearing, unit: "mm" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
    if (header.bearingMm < LINTEL_MIN_BEARING_MM) {
      out.add(failed("structure.lintel-bearing", subject, bearingM, { code: "header-bears-too-little", params: {} }, { code: "lengthen-header-bearing", params: { toMm: LINTEL_MIN_BEARING_MM } }));
    } else if (builtBearing < requiredBearing) {
      out.add(failed("structure.lintel-bearing", subject, bearingM, { code: "wall-ends-before-header", params: {} }, { code: "move-opening-from-wall-end", params: { clearMm: header.bearingMm } }));
    } else if (header.aboveWall) {
      out.add(failed("structure.lintel-bearing", subject, bearingM, { code: "header-above-wall", params: {} }, { code: "lower-header-or-opening", params: {} }));
    } else {
      out.add(proven("structure.lintel-bearing", subject, bearingM, ok("header-bears-on-wall")));
    }
  }
}
