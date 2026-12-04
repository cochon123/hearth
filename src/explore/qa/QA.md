# Explore object and assembly review

Reviewed on 2026-10-07, on `feat/explore`.

The development-only `/explore-study` gallery uses the production builders,
material library, lighting, scene assembly and post-processing. It contains
112 studies: all 99 furnishing, plumbing, electrical and HVAC catalogue entries,
four door types, three window widths, four roof types, the staircase and the site.
Water-service and sewer-connection entries intentionally have no visible body.
The gallery and its house route return 404 outside development.

Each entry was captured alone and in context (224 initial views). Context includes
real finished floors and wall mounting, counters beneath sinks and microwaves,
ceiling surfaces above overhead fittings, and walls around openings. Changed
pieces were revisited in 38 paired views. Mirror reflection was additionally
reviewed with furniture and planting opposite the mirror.

The furnished sample house was reviewed at 09:00, 12:00, 18:30 and 21:00, followed
by closer kitchen, bedroom, bathroom, stair and exterior reviews at noon, sunset
and night. All screenshots use real browser rendering. Close review captures
use DPR 1.5; these are visual checks, not a claim of sustained walking FPS.

## Improvements confirmed by review

- Cabinet, appliance and table edges catch light through small bevels.
- Upholstery has softer curves and fabric sheen; bedding has shallow folds.
- The sectional has a continuous back, connected seat layout and a full chaise.
- Chair backs and arms have supports; desk panels attach beneath their tops.
- Media cabinets use their full allotted height rather than containing a small TV.
- Furnishings sit on the 20 mm finished floor, including rugs and feet.
- Timber has continuous grain, without flooring seams on furniture, doors or stairs.
  Grain stays attached when objects move or turn. Live finish changes preserve it.
- Plants have cupped leaves, petioles, stems, soil and hollow rolled-rim pots.
  Landscape canopies retain smooth normals and visible branching.
- Basins and taps have smoother profiles. Sink rims sit above counter openings,
  eliminating coplanar flicker. A standalone kitchen sink includes a supporting
  cabinet; an installed sink reuses the existing counter and its opening.
- Door leaves and handles share one hinge transform. Linings, stepped casings,
  floor clearance, sliding tracks and handles fit the opening. Exterior sliding
  panels include glazing. Window boards span the reveal and sashes have beads.
- Round light fittings and fan guards are smoother. Pendants have a full drop
  and ceiling canopy. Ceiling registers respect a slab-lowered finished ceiling.
- Mirrors reflect actual room geometry in Beautiful. Reflection
  targets are bounded to 512 px and other mirrors are hidden during reflection
  to prevent recursion. Smooth retains the cheaper environment reflection.

## Reproduce

Use an isolated `HEARTH_STATE_DIR` when starting the development server, then
open `/explore-study`. Select each element, toggle **In a room**, and orbit around
it. **Walk through the house** opens `/explore-study/house` with a temporary sample
model; use this only in that isolated session. Quality and daylight controls use
the same Explore settings as the real walkthrough.

## Validation

- `pnpm exec vitest run src/explore --testTimeout=15000`: 347 tests passed in
  24 suites. The texture generation suite needs the longer timeout under
  concurrent browser and type-check load.
- Targeted architecture and renderer suites passed again after the final timber
  mapping adjustment (38 tests).
- Whole-project `pnpm exec tsc --noEmit`: passed.
- ESLint for Explore, the study routes and the offline preview script: passed.
- `pnpm build`: passed, including production compilation and prerendering.
- The offline 99-entry preview script completed, with a 114 ms cold sample build.

Regression coverage includes rotated door/hardware alignment and floor clearance,
finished-floor rug placement, stable object UVs, lowered ceiling registers,
standalone sink support, furniture finish updates and mirror planes after rotation.

This review does not certify a minimum walking frame rate on every GPU. The
existing adaptive resolution remains active, and room reflections add work when
a mirror is visible. The gallery provides a repeatable way to review later changes.
