# Spatial validation research

Researched 2026-09-19. These checks are an early design review, not a permit or
jurisdictional certification. Hearth must eventually select the locally adopted
code and amendments before presenting a finding as local compliance.

## What the engine distinguishes

- **Hard clash:** two physical volumes overlap. Autodesk documents hard,
  clearance, and duplicate checks as different clash modes and recommends a
  tolerance to ignore negligible intersections. buildingSMART describes clash
  detection as geometric collision checking whose findings become coordination
  issues, while noting that designers still judge relevance. Hearth therefore
  uses a spatial grid, exact 2D footprints plus vertical ranges, per-rule
  tolerances, known functional pairs (such as a chair tucked under a table),
  and explicit per-element allowances instead of reporting every contact.
- **Required clearance:** an otherwise empty volume that must remain usable,
  such as electrical working space or stair headroom. This is represented as a
  first-class spatial body, so the same fast engine checks it.
- **Preferred relationship:** a non-blocking min/max directional or distance
  rule. The core evaluator supports ahead, behind, left, right, above, below,
  and 3D distance. Product-specific pairs can use it without another geometry
  implementation.

## Rules enabled now

| Finding | Treatment | Basis |
| --- | --- | --- |
| Furniture, fixtures, HVAC equipment, and posts occupying the same 3D volume | Worth a look | Physical conflict, but concept-stage footprints can be conservative; deliberate layerable pieces such as rugs and table lamps are excluded. |
| A solid object inside a hinged door arc | Worth a look | Physical operability. ADA door maneuvering areas are stricter and depend on approach, latch, closer, and project scope, so Hearth does not claim ADA compliance from this simpler check. |
| Object in front of an electrical panel | Needs a fix only when Hearth can infer the panel front unambiguously | NEC 110.26 working space: at least 30 in (762 mm) wide and commonly 36 in (914 mm) deep, with 6.5 ft (1.98 m) height. Local adoption still governs. |
| Beam below 6 ft 8 in (2032 mm) over a stair room | Needs a fix | IRC R311.7 stair headroom baseline. Geometry is intentionally conservative: the whole named stair room is protected until tread geometry exists. |
| Pipe or duct through a beam/post | Worth a look | Hard coordination clash, but a designed sleeve/opening may make the crossing intentional. Explicit penetration metadata can promote this to a blocking finding later. |
| Pipe and duct closer than 25 mm | Worth a look | Maintainability/design tolerance, not represented as a universal code minimum. |

## Primary sources

- [U.S. Access Board — ADA Standards](https://www.access-board.gov/ada/),
  especially §§304, 404, and 603 for turning, door maneuvering, and toilet-room
  clearances.
- [U.S. Access Board — Accessible Routes guide](https://www.access-board.gov/ada/guides/chapter-4-accessible-routes),
  including the 36 in continuous route and 32 in short pinch-point rules.
- [NFPA — working space around electrical equipment](https://www.nfpa.org/news-blogs-and-articles/blogs/2021/09/21/a-better-understanding-of-nfpa-70e-electrical-equipment-working-space),
  summarizing NEC 110.26 dimensions.
- [ICC — 2021 IRC R311.7 Stairways](https://codes.iccsafe.org/s/IRC2021P2/part-iii-building-planning-and-construction/IRC2021P2-Pt03-Ch03-SecR311.7),
  including the 6 ft 8 in headroom requirement.
- [buildingSMART — Clash Detection use case](https://ucm.buildingsmart.org/en/use-cases/2729/en),
  on geometric clash checking, issue creation, and coordination.
- [Autodesk — Understanding clash detection setup](https://www.autodesk.com/support/technical/article/caas/tsarticles/ts/kmN9PtAkAZozDGi5UPN5W.html),
  on hard, clearance, duplicate, and tolerance-based checks.
- [WBDG/UFC 4-711-01 Family Housing](https://www.wbdg.org/FFC/DOD/UFC/ufc_4_711_01_2018_c3.pdf),
  used as design guidance rather than universal code; it recommends 1.1 m
  residential hallways and circulation that can move a queen box spring.
