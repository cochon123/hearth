# Hearth

Hearth is an AI-native home design studio. The house is one typed JSON document (`HouseModel`). Architecture, structure, plumbing, electrical, HVAC, and the build sheet all read and write that document through the same `{ type, payload }` commands.

The studio is a Vite single-page app (React 19, TypeScript strict, Tailwind, shadcn/ui, zustand, zod, three/r3f). Geometry is always millimetres; display units are a house setting.

**Setting Hearth up for someone, or asked by someone to?** Follow [SETUP.md](SETUP.md). It is written so an AI agent can do the whole install, from a fresh computer to the studio open in the browser, a desktop window or an installer.

Hearth is open source under the [GNU AGPL v3](LICENSE). The drawing set, CAD, BIM and build sheet exports are made by Hearth's hosted service and their generators are not in this repository; everything else is. Code taken from [T3 Code](https://github.com/pingdotgg/t3code) keeps its MIT license (`licenses/`, `THIRD_PARTY_NOTICES.md`).

## Run

```bash
pnpm install
pnpm dev          # studio → http://127.0.0.1:4711
pnpm hearth serve # design and house services on 127.0.0.1:4712 (pairing link for the browser)
```

Node 22.12 or newer, pnpm 10. The dev studio answers loopback names and IP addresses; to open it by another name (a tailnet name, say) list the name in `HEARTH_ALLOWED_HOSTS`. Server settings (`HEARTH_DELIVERY_URL`, `HEARTH_ALLOWED_HOSTS`, …) are read from `.env.local` and `.env` for `pnpm dev` and `pnpm start`. The studio autosaves to this browser’s local storage. File → Export JSON to take the house with you. On first visit, everyone starts in Simple. Connect ChatGPT from the composer when you want to talk to Hearth, and start from scratch or the seeded Willow Street template. Architect is one click away in Settings.

## Desktop (Windows / macOS / Linux)

The Electron shell serves the built studio itself and loads it with a sandboxed renderer (`contextIsolation`, no Node in the page). Native folder pickers create/open a project directory and atomically write `house.hearth.json`. Codex `app-server` runs in the main process against a Hearth-owned home; the renderer talks to it over the same WebSocket protocol as the browser and never sees pairing or Codex tokens.

### Launch from this repo (needs Node/pnpm)

```bash
pnpm install
pnpm desktop:dev    # starts Vite on 4711 if needed, then Electron
```

`pnpm desktop:dev` still requires this source tree. The **installed** AppImage/NSIS/deb app does not: it ships the built studio as static files and serves them from the app itself. It does not call system `node`, `pnpm`, or the git workspace.

### Packaged app

```bash
pnpm desktop:pack   # installers for this machine's OS: AppImage + deb, NSIS .exe, or a universal .dmg + .zip
```

`pnpm desktop:pack` runs `vite build`, bundles `desktop/dist` (main, preload, daemon), stages the built studio as `desktop/dist/studio`, then electron-builder. Installers do not carry Codex.

Installers:

| Artifact | How you get it |
|----------|----------------|
| Linux AppImage + `.deb` | `pnpm desktop:pack` on Linux, or the `Desktop` GitHub Actions `linux` job |
| Windows NSIS `.exe` | GitHub Actions `windows` job (`windows-latest`) |
| macOS Universal `.dmg` | `pnpm desktop:pack` on a Mac, or the GitHub Actions `macos` job |

The current package version is **0.3.0** (`package.json`, `release-notes/0.3.0.md`). Linux AppImage + `.deb` and Windows NSIS are published to `cochon123/hearth-releases`.

The `Desktop` workflow also builds a single Mac installer for Apple silicon and Intel. Running it manually on a branch gives you an ad hoc signed test installer. To include the Mac in a tagged release, set `MAC_CSC_LINK` and `MAC_CSC_KEY_PASSWORD` for the Developer ID Application certificate, and `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` for Apple notarization. Tagged builds then stage the DMG, ZIP, and Mac update metadata together.

On Linux laptops with a working NVIDIA GPU, Hearth opens an X11 window so the NVIDIA GPU draws the walkthrough; a native Wayland window can only use the integrated GPU. Touchpad pinches do not reach an X11 window. To keep the native Wayland window and its pinches on the integrated GPU, start Hearth with `--ozone-platform=wayland` or `HEARTH_GPU_PREFERENCE=low-power`.

The AppImage needs FUSE 2 on distributions that mount AppImages. If `libfuse.so.2` is unavailable, use the `.deb` or run it without FUSE using `APPIMAGE_EXTRACT_AND_RUN=1 ./Hearth-0.3.0-x86_64.AppImage`.

After install: open Hearth, use the native create/open project dialogs (the browser File menu export path is the fallback when `window.hearthDesktop` is missing). Sign in from the composer with **Connect ChatGPT** — a browser window opens, or use the device-code path if it cannot. Hearth does not parse ChatGPT tokens itself.

The default model is **`gpt-6-luna`**. Desktop and browser share one host. By default the host uses the machine's Codex home (`~/.codex`) so an already-signed-in ChatGPT works; it never writes that folder's `config.toml` and does not take its default model from it. An isolated Hearth ChatGPT uses `~/.hearth/codex-home` or the desktop app-data folder.

### Codex CLI missing

The app looks on `PATH` (Windows: `.exe` then `.cmd`), then app data (`<userData>/codex-cli`, not `/usr/local/bin`), `~/.codex/packages/standalone/current/bin`, and `~/.local/bin`. When nothing is found, the desktop app downloads the native CLI pinned in `src/desktop/codex-download.ts` (`CODEX_VERSION`) from the npm registry into `<userData>/codex-cli` in the background, checks npm's sha512 integrity, and starts ChatGPT once it lands. When Hearth's own copy is older than the pin, the new one is staged in `<userData>/codex-cli.next` and swapped in on the next launch. It never runs `npm i -g`. Bump `CODEX_VERSION` when moving Hearth to a newer app-server.

## Browser vs desktop persistence

| | Browser (`pnpm dev` / `pnpm start`) | Desktop |
|--|--------------------------------------|---------|
| Bridge | `window.hearthDesktop` is **undefined** | preload exposes the API in `src/desktop/bridge.ts` |
| House file | localStorage + File → Export JSON | Native folder + `house.hearth.json` |
| Codex | `pnpm hearth serve` + pairing link | Embedded host; `getAgentEndpoint()` (token stays in main) |

### Browser daemon (`pnpm hearth serve`)

The daemon runs the design and house services in one process. The design (`/agent`) and house (`/house`) connections and the status, account, and MCP routes require the pairing token printed at startup (also `~/.hearth/daemon-session.json`, mode 0600). The `Origin` header, when present, must be exactly `http://127.0.0.1:4711` or `http://localhost:4711` (plus `HEARTH_STUDIO_ORIGIN`). A disallowed origin is **403**. Request bodies are bounded.

## Scripts

| Script | What it does |
|--------|----------------|
| `pnpm dev` | Vite studio on port **4711**, with the design service on 4712 |
| `pnpm build` | Production build of the studio (`dist/studio`) |
| `pnpm start` | Serve the production build on 4711 |
| `pnpm lint` | ESLint |
| `pnpm test` | Vitest once |
| `pnpm test:watch` | Vitest watch |
| `pnpm hearth` | House CLI (`hearth --help`) |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm desktop:dev` | Electron + Vite on 4711 (dev) |
| `pnpm desktop:pack` | The built studio + Linux (or `--win nsis`) installers |

Engineers should start with `ARCHITECTURE.md`.

## Systems

| Id | What it owns |
|----|----------------|
| architecture | Walls, rooms, doors, windows, roof |
| structure | Load-bearing walls, beams, posts |
| plumbing | Fixtures, supply, waste, vents, stacks |
| electrical | Panel, circuits, devices, cable runs |
| hvac | Equipment, ducts, registers, zones, loads |
| build-sheet | Quantity rollup and priced BOM (read-only) |

## Talk to Hearth

The studio uses **Codex** (`codex app-server`) with Hearth's own tools. There is no JSON proposal card and no `/api/ai` proxy. You sign in to ChatGPT from the composer (**Connect ChatGPT**). Browser and desktop look the same: both speak WebSocket to a local Hearth host.

```bash
pnpm dev                  # studio → http://127.0.0.1:4711
pnpm hearth serve         # design and house services + pairing link on :4712
pnpm desktop:dev          # Electron embeds the host
```

The pairing link looks like `http://127.0.0.1:4711/?pair=<session-code>` (the code is a placeholder in docs — use the one printed by `hearth serve`).

Default model is **`gpt-6-luna`**. By default the host uses the machine's Codex home (`~/.codex`) for ChatGPT login and never writes that folder's `config.toml`. Isolated Hearth ChatGPT uses `~/.hearth/codex-home` or the desktop app-data folder.

Walk the UI without tokens:

```
http://127.0.0.1:4711/?rehearsal=luna-add-bedroom
```

Live protocol probe (needs a ChatGPT quota window):

```bash
node scripts/agent-probe-codex-tools.mjs gpt-6-luna low
HEARTH_LIVE_CODEX=1 node scripts/agent-smoke-luna.mjs
```

### CLI

Default file is `house.hearth.json` in the current working directory (`-f` to override).

```bash
pnpm hearth init --template sample
pnpm hearth inspect
pnpm hearth validate --fail-on error
pnpm hearth quantities --csv
pnpm hearth catalog --json
pnpm hearth ask "add a bedroom 3.5 by 4 m" --yes
pnpm hearth serve          # design and house services on 127.0.0.1:4712
```

| Command | Purpose |
|---------|---------|
| `hearth init [--template sample\|empty]` | Write a house file (`sample` is fully seeded) |
| `hearth inspect` | Levels, rooms, elements, issue counts |
| `hearth validate [--system id] [--fail-on error\|warning]` | CI-friendly issues table |
| `hearth quantities [--csv]` | Quantity lines from every system |
| `hearth apply <commands.json\|->` | Apply typed commands |
| `hearth catalog [--json]` | Command catalog for models |
| `hearth ask "<prompt>" [--model] [--yes]` | Run the Hearth agent on the house file |
| `hearth serve [--port 4712]` | Local CLI daemon |


## Folder layout

```
packages/
  engine/              @hearth/engine: load, change, check and measure a house, no screen.
    src/core/          HouseModel, commands, geometry, validation, samples, BIM, registry helpers
    src/systems/       Each system's domain half (<id>/domain.ts) + ENGINE_SYSTEMS (THE list)
    src/ai/            Command catalog, house summary, diff, daemon constants
    src/agent/         AI actions (screen-free catalogue), design skills, HeadlessExecutor
src/
  app/                 App Router. `/` studio, `/print`
  agent/               Host, contracts, walkthrough tools, studio executor, client
  editor/              React studio: canvas, store, chat, shell
  systems/
    contract.ts        SystemScreen + SystemModule + EditorApi
    registry.ts        Gives each engine system its screen (one import + one entry)
    architecture/ structure/ plumbing/ electrical/ hvac/ build-sheet/ finishes/ furnishings/
  cli/                 `hearth` CLI + secured daemon
  desktop/             `window.hearthDesktop` types, project IO, Codex argv
  export/              Downloads; the drawing, DXF, CSV and IFC generators are private (scripts/public-paths.mjs)
  components/ui/       shadcn primitives
desktop/               Electron main, preload, pack scripts
bin/hearth.mjs         CLI entry
.github/workflows/desktop.yml   Windows NSIS + Linux AppImage/deb
```

`packages/` must stay free of React and never imports `src/` (`pnpm lint` checks). If you need JSX, you are in `src/systems` or `src/editor`.
