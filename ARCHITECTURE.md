# Hearth architecture

Hearth is an AI-native home design studio. **The house is a document.** A single JSON-serializable `HouseModel` is the source of truth. Every mutation is a typed `{ type, payload }` **command** applied by a pure reducer with undo/redo. The canvas, the command palette, the CLI, and the agent all speak that protocol.

This file is the contract for engineers adding systems in parallel. Read it once, then work inside `packages/engine/src/systems/<yourId>/` (what the system is and does) and `src/systems/<yourId>/` (how the studio draws and edits it).

---

## Folder layout

```
packages/
  engine/              @hearth/engine: load, change, check and measure a house without a screen.
    src/                 Never imports src/, React, Next, Lucide, zustand or three (enforced by `pnpm lint`).
      core/              Pure TypeScript.
        model/           HouseModel, elements, zod schemas, queries, settings, element labels
        commands/        Command types, reducer, undo/redo history
        geometry/        mm units, points, segments, polygons, snap, wall offsetting
        validation/      Issue type + collectIssues
        samples/         Empty template + architecture-only Willow Street
        bim/             Canonical BIM graph + IFC2x3/IFC4 writer (FreeCAD + Revit)
        ids.ts
        quantities.ts
        registry.ts      SystemCore helpers (merge handlers, run validators)
      systems/
        domain.ts        SystemDomain + CommandDescriptor: the screen-free half of a system
        analysis-registry.ts ENGINE_SYSTEMS, the only list of systems (+ ANALYSIS_SYSTEMS)
        sample.ts        buildSampleHouse() — do not put this in core (cycle)
        <id>/domain.ts   Each system's domain entry: elements, commands, checks, quantities, seed
        <id>/…           Its elements, commands, validation, networks, sizing, auto-layout, quantities
        services/        Shared routing lattice for pipes, ducts and cable
      ai/                Command catalog, house summary, diff, daemon constants
      agent/tools/       The AI's actions (screen-free catalogue), tool context, results
      agent/skills/      Design knowledge the AI can load
      agent/executor/    HeadlessExecutor
src/
  entry/               The Vite single page: `main.tsx` (`/` studio, `/print`), the print page, the dev studies. `app/` holds only the stylesheets
  studio-server/       The studio's server side in plain Node: attachments, local AI bootstrap, deliverables relay, static files
  agent/               Codex app-server host, contracts, walkthrough tools, studio executor, client hooks
  systems/
    contract.ts        SystemScreen + SystemModule (domain + screen) contract (React + Lucide)
    registry.ts        Joins each engine system with its screen. Keyed by engine id.
    <id>/index.ts      Each system's screen entry: icon, tools, render layers, inspector, palette, intents
  editor/              React studio: canvas, store, panels
  cli/                 hearth CLI
  export/              SVG, DXF, CSV, send-out (IFC)
  components/ui/       shadcn primitives
```

`@/x` resolves to `src/x`, then to `packages/engine/src/x` (`tsconfig.json`). The same path never exists in both; `pnpm lint` reports it if it does. Inside the engine, `@/` means the engine's own `src/` only, and `pnpm --filter @hearth/engine typecheck` / `test` prove it runs alone.

`packages/` must stay free of React. If you need JSX, you are in `src/systems` or `src/editor`.

---

## HouseModel

```ts
interface HouseModel {
  schemaVersion: 1;
  id: string;
  name: string;
  description?: string;
  levels: Level[];           // at least one
  elements: Record<string, HouseElement>;  // keyed by element.id
  settings?: {               // optional; defaults applied at read time
    climate?: "cold" | "mixed" | "hot-humid" | "hot-dry";
    currency?: string;
    units?: "metric" | "imperial";  // display only; storage is always mm
  };
  createdAt: string;         // ISO-8601
  updatedAt: string;
}

interface Level {
  id: string;
  name: string;
  elevationMm: number;       // finished floor, relative to ground
  heightMm: number;          // storey height
  order: number;
}
```

Everything geometric is **millimetres**. Do not store metres, feet, or inches. Convert at the display edge with `formatLength` / `formatArea` / `formatModelLength` (`packages/engine/src/core/geometry/units.ts`). `house.updateSettings` patches `model.settings`. HVAC loads read `houseClimate(model.settings)`.

Parse untrusted JSON with `parseHouseModel` / `safeParseHouseModel` from `packages/engine/src/core/model/schema.ts`. The architecture-only sample is `createSampleHouse()` in `packages/engine/src/core/samples/two-storey.ts`. The house the product ships is `buildSampleHouse()` in `src/systems/sample.ts` (architecture sample plus each registered module’s `seed` in registry order, applied through the pure reducer). Core cannot import the systems registry without a cycle, so the builder lives next to the registry. The editor, print page, and `hearth init --template sample` call `buildSampleHouse()`.

### Elements

```ts
interface BaseElement {
  id: string;
  kind: string;
  systemId: string;
  levelId: string;
  name?: string;
  hostId?: string;   // deleting the host deletes this element
  tags?: string[];
}
```

Known kinds (do not add yours here — see augmentation below):

| kind     | system       | Geometry |
|----------|--------------|----------|
| `wall`   | architecture | Segment `a`–`b`, `thicknessMm`, `heightMm`, `isLoadBearing`, `wallRole` |
| `door`   | architecture | Hosted: `wallId`, `offsetMm` from wall A, `widthMm`, `heightMm`, `swing`, `doorType` |
| `window` | architecture | Hosted: `wallId`, `offsetMm`, `widthMm`, `heightMm`, `sillHeightMm` |
| `room`   | architecture | Explicit `polygon: Point2[]`, `roomType`, `name`. **Area is never stored** — call `roomAreaMm2(room)`. |
| `roof`   | architecture | `polygon`, `pitchDeg`, `roofType` |
| `beam`   | structure    | Segment `a`–`b`, `widthMm`, `depthMm`, `material` |
| `post`   | structure    | `position`, `sizeMm`, `heightMm`, `material` |

Rooms are **explicit polygons**, not loop-detected from walls. Keep the polygon in sync yourself if you move walls in a later phase.

### Adding an element kind (do not edit `elements.ts`)

```ts
// packages/engine/src/systems/plumbing/elements.ts
import type { BaseElement } from "@/core/model/elements";
import type { Point2 } from "@/core/geometry/points";
import { z } from "zod";
import { registerElementSchema } from "@/core/model/schema";

export interface PipeRunElement extends BaseElement {
  kind: "pipeRun";
  systemId: "plumbing";
  a: Point2;
  b: Point2;
  diameterMm: number;
}

declare module "@/core/model/elements" {
  interface ElementKindMap {
    pipeRun: PipeRunElement;
  }
}

registerElementSchema(
  "pipeRun",
  z.object({
    id: z.string(),
    kind: z.literal("pipeRun"),
    systemId: z.literal("plumbing"),
    levelId: z.string(),
    a: z.object({ x: z.number(), y: z.number() }),
    b: z.object({ x: z.number(), y: z.number() }),
    diameterMm: z.number().positive(),
  }),
);
```

Import that file from your `index.ts` so the augmentation and schema registration load. JSON that carries an unknown kind still parses as a generic passthrough object so old files do not explode.

---

## Commands and the reducer

```ts
type Command = { type: K; payload: CommandTypeMap[K] };
```

Core types live on `CommandTypeMap` in `packages/engine/src/core/commands/types.ts` (`house.*`, `level.*`, `element.*`, `elements.batch`). Architecture and structure command names are listed there in phase 1 so the editor union is closed. **New systems must not edit that file.**

Augment it from your folder:

```ts
declare module "@/core/commands/types" {
  interface CommandTypeMap {
    "plumbing.addPipe": { levelId: string; a: Point2; b: Point2; diameterMm: number };
  }
}
```

Handle it on `SystemModule.commands`. The editor merges those maps via `mergeCommandHandlers` (`packages/engine/src/core/registry.ts`). Duplicate command type strings throw at startup — pick a namespaced type (`plumbing.*`).

```ts
import { createReduce } from "@/core/commands/reducer";
import { applyCommand, undo, redo, createHistory } from "@/core/commands/history";

const reduce = createReduce(extraHandlers);
const next = applyCommand(history, command, reduce);
```

The reducer is immutable and pure. History stores **model snapshots** (last 100). Do not mutate `model.elements` in place.

Prefer generic `element.add` / `element.update` / `element.remove` when that is enough. High-level commands (`architecture.addDoor`) exist so AI and the CLI can speak intent without assembling a full element.

`element.remove` cascades: anything whose `hostId` or `wallId` matches a deleted id is deleted. Remaining elements are then scrubbed of dangling references by walking known id fields (`wallId, fromId, toId, circuitId, panelId, roomId, roomIds, zoneId, equipmentId, controlledByIds, servesLevelIds`) — core does not import system folders for this.

`element.move` is generic (`packages/engine/src/core/model/geometry-fields.ts`):

- Translate `position`, `points`, `a`/`b`, and `polygon`.
- Wall-hosted (`wallId` + `offsetMm`): project the moved point onto the wall. Stay hosted and clamp `offsetMm` if the projected distance is ≤ **400 mm**. Otherwise detach (`wallId` / `offsetMm` / matching `hostId` cleared, free `position` stored). Doors and windows always stay hosted (schema requires `wallId`).
- Moving a **wall** also translates hosted children (offsets unchanged).
- Kinds with no plan geometry (circuits, zones) are no-ops.
- `modelBounds` uses the same field walk (plus hosted `offsetMm` points) so fit-to-view covers every system.

UI-only state (selection, active tool, pan/zoom, the in-progress wall draft) is **not** in the model. Do not put it there. Climate and display units **are** in the model (`settings`).

### Site and envelope (`settings.site`, `settings.envelope`)

Both are optional so someone sketching never has to fill them in; `house.updateSettings` patches them field by field.

- **Site** (`packages/engine/src/core/site/`): lot corners in plan millimetres (same frame as the walls), `streetEdge` (edge `i` runs corner `i` → `i+1`), `northDeg` (clockwise from the top of the plan to true north), setbacks, soil, foundation type, water and waste. `lotEdges` names each edge front / side / rear; `buildableOutline` is the lot shrunk by its setbacks. Footings read the soil's presumed bearing and go below an underground lowest floor; HVAC window gains read true north.
- **Envelope** (`packages/engine/src/core/envelope/`): wall, roof and lowest-floor build-ups as layers from the inside face out, plus glazing. Call `resolvedEnvelope(model)`: any part not chosen is a preset (picked from the building rules) with its insulation grown in 10 mm steps until it meets the climate's U-value target. Loads, drawings and checks all read this one function.

`EditorApi.dispatchBatch(commands, label?)` applies several commands as **one** history entry. Use it for AI apply, seeds, auto-place, and multi-select moves. Undo/redo tooltips in the TopBar show that label. `expandIssues?.()` opens the issues strip (Fix / Fix all live there).

---

## SystemModule contract

A system has two halves. The engine half, `SystemDomain` in `packages/engine/src/systems/domain.ts`:

```ts
export interface SystemDomain<Id extends string = string> extends SystemCore {
  id: Id;
  label: string;
  description: string;
  elementKinds: string[];
  validate: (model: HouseModel) => Issue[];
  commands?: CommandHandlerMap;
  quantities?: (model: HouseModel) => QuantityLine[];
  seed?: (model: HouseModel) => Command[];
  describeCommands?: () => CommandDescriptor[];
}
```

The screen half, `SystemScreen` in `src/systems/contract.ts`:

```ts
export interface SystemScreen {
  icon: LucideIcon;
  /** Rail order, lower first. Architecture = 10, structure = 20, … */
  order: number;
  tools: EditorTool[];
  renderLayer: (ctx: RenderContext) => ReactNode;
  Inspector: React.FC<{ element: HouseElement }>;
  /** Shown in the inspector when this system is active and nothing is selected. */
  EmptyState?: React.FC;
  Palette?: React.FC;
  intents?: IntentDefinition[];
  hitTest?: (point: Point2, ctx: RenderContext) => HitTestResult | null;
  render3D?: (ctx: Render3DContext) => ReactNode;
}

export interface SystemModule extends SystemDomain, SystemScreen {}
```

Related types in `contract.ts`: `EditorTool`, `EditorApi`, `RenderContext`, `IntentDefinition`, `ToolDraft`, `CanvasPointerEvent`.

### How to add a system

1. Copy nothing from another system if you can avoid it. Create `packages/engine/src/systems/<id>/` for everything that works without a screen, and `src/systems/<id>/` for its screen.
2. Export `export const <id>Domain: SystemDomain<"<id>"> = { ... }` from `packages/engine/src/systems/<id>/domain.ts`, and `export const <id>Screen: SystemScreen = { ... }` from `src/systems/<id>/index.ts`.
3. **The only shared files you edit:**
   - `packages/engine/src/systems/analysis-registry.ts`: one import and one `ENGINE_SYSTEMS` entry
   - `src/systems/registry.ts`: one import and one `SYSTEM_SCREENS` entry (it does not compile until the screen is there)
4. Do **not** edit other system folders.
5. Do **not** edit `packages/engine/src/core/model/elements.ts` or `packages/engine/src/core/model/schema.ts` — augment + `registerElementSchema`.
6. Do **not** edit `packages/engine/src/core/commands/reducer.ts` — put handlers on `commands`.
7. Do **not** edit `packages/engine/src/core/commands/types.ts` — augment `CommandTypeMap`.
8. Inspectors must use `useEditorSession()` from `src/editor/session-context.tsx`, never import `src/editor/store.ts` (circular import).
9. Screen files import the engine half by alias (`@/systems/<id>/elements`), never by `./` path: the two halves live in different folders.

Worked example: structure (beams, posts, load-bearing flag, span warning, quantities, tools, inspector). Architecture is the full reference.

Suggested `order` values: architecture 10, structure 20, plumbing 30, electrical 40, hvac 50, build-sheet 90.

---

## Rendering coordinates

- Units: millimetres in the model and in SVG world space.
- Origin: top-left of the plan.
- +x right, **+y down** (SVG convention, not architectural +y-up).
- Viewport: `screen = world * scale + pan`, where `scale` is **pixels per millimetre**.
- Wall thickness is real (a 200 mm wall is 200 world units). Do not fake it with a constant stroke.
- Dimension labels use Geist Mono via `formatLength(mm, units)` / `formatArea` (`formatModelLength` when you have the house). Units come from `model.settings.units`.
- Inactive systems still render, dimmed (`isActive === false` on `RenderContext`). Do not hide your layer when inactive — other engineers need overlay context.
- `renderLayer` returns an SVG `<g>`. The canvas already applies the viewport transform.

Snapping: 50 mm fine / 100 mm coarse, toggled on the toolbar. Tools receive both `event.world` and `event.snapped`.

---

## Issues / validation

Findings are a first-class diagnostic stream. Validators stay pure; the collector enriches, dedupes, and groups them so the studio and the design partner see the same structure.

```ts
interface Issue {
  id: string;                 // stable, namespaced: "plumbing.fixture.unvented.el_123"
  systemId: string;
  severity: "error" | "warning" | "info";
  message: string;            // specific detail, no emojis, no coding jargon
  elementIds: string[];
  levelId?: string;
  fix?: Command;              // optional, applied through the same reducer
  code?: string;              // stable diagnostic, e.g. electrical.gfci.missing
  title?: string;             // short human title
  suggestion?: string;        // next step for the person or the design partner
  roomId?: string;
  groupKey?: string;          // related findings coalesce on this key
  fixLabel?: string;
  blocking?: boolean;         // default true for errors
}
```

`validate` is pure. No React, no store, no `Date.now()` unless you must. `collectIssues` normalizes each finding (code, title, suggestion, group), drops duplicate ids, and sorts blocking errors first.

The plan-check strip groups related findings instead of stacking one row per element. Clicking a group selects its elements, switches storey, and pulses them on the plan. Automatic fixes still run through `dispatch` / `dispatchBatch`. Notes and warnings can be hidden for the session; they return if the cause goes away and comes back. Session/chat failures are classified separately (busy model, sign-in, connection) and coalesced so the same snag does not stack.

`house_validate` returns grouped findings with codes and suggestions so the design partner can act without dumping raw lists.

### Construction readiness

`constructionReadiness(model, issues)` (`packages/engine/src/core/readiness/`) is the one answer to "could a builder start from this?". Its reasons are `problem` (blocking findings, an empty sketch), `context` (no location, no lot, unknown ground, unknown water and waste) or `review` (warnings). `needsAttention` means problems or missing context; warnings alone never stop an export.

Exports never refuse. The Deliver dialog offers **Fix with AI** (sends `readinessPrompt`, which also asks the person for what is unknown) or **Export anyway**, and does not ask again for the same reasons. A house that is not ready ships with the notice at the end: a closing `G-900` sheet plus "Not for construction" in every title block, a red box under the plan drawing, a red `G-ANNO-NFC` layer in the CAD drawing, and trailing lines in the build sheet. Outside the studio, `houseReadiness(model)` (`src/systems/readiness.ts`) runs the checks itself and fails closed if they cannot run.

User-facing copy uses “needs a fix / worth a look / note”, never “error / warning / info”, and never coding words.

Spatial checks use the React-free engine in `packages/engine/src/core/spatial/`. Systems adapt
their elements into world-millimetre prisms and declare pair rules as hard
collisions or minimum clearances. A level-aware uniform grid supplies the broad
phase; polygon plus vertical-range checks are the narrow phase. This keeps
interactive validation near linear for ordinary plans and avoids plan-only
false positives when two objects overlap in plan but sit at different heights.
Explicit A→B rules can measure ahead, behind, left, right, above, below, or 3D
distance. Architecture owns the current cross-system adapters and turns hits
into the same grouped findings as every other validator.

---

## Quantities

```ts
interface QuantityLine {
  id: string;
  systemId: string;
  kind: string;
  label: string;
  quantity: number;
  unit: string;        // "m", "m²", "ea"
  elementIds: string[];
}
```

Keep quantity `unit` as SI (`m`, `m²`, `ea`). The build sheet formats with `formatQuantity` for the house display units.

---

## Send out (FreeCAD / Revit)

Hearth does not write `.rvt` or `.FCStd`. The house becomes a **semantic BIM graph** in `packages/engine/src/core/bim` (metres, storeys, wall types, openings, spaces, materials, stable GUIDs) and then an **IFC STEP** physical file:

- **FreeCAD** — IFC4 Reference View. Open from BIM / NativeIFC.
- **Revit** — IFC2x3 Coordination View 2.0. Open as IFC; walls, levels, doors, windows, and rooms stay building elements.

Plan millimetres stay millimetres in `HouseModel`. Conversion happens only at this edge. Re-sending the same house reuses the same IFC GlobalIds (`Pset_HearthIdentity.HearthId`).

Studio: **Send out → Open in FreeCAD / Use in Revit**. Agent: `house_send_out`. CLI: `hearth send --to freecad|revit`.

2D SVG/DXF/CSV remain drawings and takeoffs, not BIM.

---

## Agent harness

The studio talks to **Codex `app-server`** (JSON-RPC over stdio), not `codex exec`. Codex is given Hearth tools (add room, select, validate, …). The renderer executes each tool the instant it arrives; walls draw in, rooms fade, the camera glides.

```
renderer  ←WebSocket /agent→  HearthAgentHost  ←stdio JSON-RPC→  codex app-server
   │                                │
   └── StudioExecutor (zustand)     └── CODEX_HOME is Hearth-owned
       or HeadlessExecutor (CLI)        (~/.hearth/codex-home or userData/codex-home)
```

- Contracts: `src/agent/contracts.ts` (browser-safe). One wire protocol for browser and desktop.
- Tools: `packages/engine/src/agent/tools/` (screen-free catalogue, `createToolCatalog`) plus the walkthrough tools in `src/agent/tools/explore.ts`, joined in `src/agent/tools/registry.ts` → `toDynamicToolSpecs()` on `thread/start`. Anything a tool needs from the screen goes through `ToolContext`; the executors supply it.
- Host: `src/agent/host/` (Node). Relays `item/tool/call` as `tool.call`; the client answers `tool.result`.
- Client: `src/agent/client/` WebSocket + IndexedDB (browser) or project `.hearth/threads/` (desktop).
- Chat UI: `src/editor/chat/` (timeline, Lexical composer). Layout: `src/editor/shell/AppShell.tsx`.
- Turn batching: `beginAgentTurn` / `applyAgentCommands` / `endAgentTurn` in the editor store — one undo entry per turn.
- Canvas: `src/editor/canvas/agent-effects.tsx`.
- Rehearsal: `?rehearsal=luna-add-bedroom` or `HEARTH_AGENT_REHEARSAL`. Fake server: `scripts/fake-codex-app-server.mjs`.
- Default model: `gpt-6-luna`. Machine mode uses `~/.codex` as the Codex home and never writes its `config.toml`. Isolated mode uses `~/.hearth/codex-home` or desktop app data.

User-facing copy must not mention diffs, terminals, worktrees, repos, files, commands, or tool calls.

---

## Hot files (conflict rules)

| File | Rule |
|------|------|
| `packages/engine/src/systems/analysis-registry.ts` | **Append one import + one `ENGINE_SYSTEMS` entry.** Do not reorder other systems. |
| `src/systems/registry.ts` | **Append one import + one `SYSTEM_SCREENS` entry.** |
| `src/systems/contract.ts`, `packages/engine/src/systems/domain.ts` | Read-only unless you are adding an **optional** field. Never rename/remove existing fields. |
| `packages/engine/src/core/commands/types.ts` | Do not edit. `declare module` to add command payloads. |
| `packages/engine/src/core/model/elements.ts` | Do not edit. `declare module` to add kinds. |
| `packages/engine/src/core/model/schema.ts` | Do not edit. Call `registerElementSchema`. |
| `packages/engine/src/core/commands/reducer.ts` | Do not edit. Use `SystemModule.commands`. |
| `src/editor/store.ts` | Do not edit. `dispatch` any command; selection/tool/level via `EditorApi`. |
| `systems/plumbing/`, `electrical/`, `hvac/` (both halves) | Own the folder. Do not import other systems except through the model. |

---

## Persistence

Autosave writes `{ v: 1, savedAt, model }` to `localStorage` key `hearth.house.v1`. File menu: New house, Import JSON, Export JSON, House settings (climate + display units), Reset to sample. First visit with no save loads `buildSampleHouse()`. Corrupt JSON shows a recovery screen and does not overwrite the bad blob until the user confirms.

---

## Runtime, responsiveness, and extension boundaries

### Long-running design passes

In the desktop app, closing the window while a submitted design pass is starting or running hides the studio to the system tray. The renderer, Hearth agent host, provider process, and project services stay alive so existing Hearth tools can continue editing and saving the house. The tray can reopen Hearth, interrupt the specific pending or active pass, or quit Hearth. A question that needs the person reopens the studio. Explicit Quit interrupts and stops the provider first, then drains in-flight house actions and conversation persistence and saves the final state before tearing down the host and project services.

This is a live-process guarantee: it does not resume after a crash, operating-system shutdown, or an explicit quit. Durable recovery across those boundaries needs a headless job owner, persisted run state, and an executor that does not depend on the renderer. Keep that as a separate runtime evolution rather than letting background work silently depend on a hidden window forever.

### Responsiveness and conversation caching

The renderer owns the interactive canvas and applies Hearth tool results to the open house. Agent transport and provider execution stay outside React. Keep high-frequency chat deltas from forcing more display work than the browser can paint, and keep inactive conversation sessions warm only within explicit bounds. The current cache holds at most three houses and four conversations per house; desktop log reads can continue from a sequence cursor instead of reparsing the full conversation on each switch.

The worker analysis boundary and the headless executor import only `packages/engine/src/systems/analysis-registry.ts`, which lists each system's domain half without loading React-facing inspectors, render layers, palettes, or icons. The studio's full registry is built from it, so there is nothing to keep aligned by hand. The interactive editor keeps its separate incremental derive path because current app measurements found structured-clone overhead outweighed its frame-time benefit there. A worker is appropriate for pure agent analysis with a clear input/output boundary; it is not a general fix for chat rerenders, synchronous storage, or too many canvas updates. House and chat switching must not make an in-flight turn write into whichever house happens to be open later.

### Plan checks and automatic repair

Validation remains pure and reports structured findings. `house_validate` only reports. `house_repair` is a separate mutating action with a small, explicit allowlist of deterministic corrections; it rechecks the whole finding set after each bounded batch and returns anything uncertain for review. Do not turn `Issue.fix` into blanket permission to apply arbitrary commands. Add a repair only when its preconditions, exact edit, scope, and post-check can all be stated and tested. Each repair action participates in the normal undo history.

### Import, export, and hosted conversion

Keep `HouseModel` as the local source of truth. A conversion maps it to a semantic, versioned representation; format codecs such as IFC serialize that representation. The converter registry in `packages/engine/src/core/bim/flows.ts` and `src/systems/conversion-registry.ts` is independent of the React `SystemModule` registry, so a future hosted adapter can load converters without mounting the studio.

Treat local import/export and any future hosted service as separate adapters around the same validated conversion contract. Keep format selection, schema/version handling, and loss reporting in the conversion boundary. Authentication, entitlement, encryption, and remote transport belong in an outer service adapter if a hosted product later needs them; do not put secrets or cloud policy into `HouseModel` or core conversion code. No remote conversion or encryption is part of the current runtime.

### Agent-guided interface changes

Future interface personalization should be a versioned, typed set of user preferences that existing components interpret: for example density, panel visibility, and supported layout choices. Keep those preferences outside `HouseModel`, since they change how a person works rather than what the house contains. An agent should propose a validated preference update through an explicit Hearth action; the person accepts it, can undo it, and can restore defaults. Do not execute agent-authored React, CSS, JavaScript, or arbitrary plugins in the studio. This boundary can be added without changing the house document or the conversion service contract.
