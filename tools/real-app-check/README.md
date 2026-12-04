# The real-app check

Drives the real studio (the browser studio on the dev server, and the desktop shell serving the built studio itself) the way a person does, on a scripted fake provider, so it costs no quota.

```bash
~/.local/bin/hearth-heavy bash tools/real-app-check/run.sh --mode architect browser ai houses   # headless Chrome on the GPU, in Architect
~/.local/bin/hearth-heavy bash tools/real-app-check/run.sh practice        # Edit and undo in Practice with no daemon
~/.local/bin/hearth-heavy bash tools/real-app-check/run.sh --mode simple desktop   # the desktop shell (pnpm desktop:main first), headless
~/.local/bin/hearth-heavy bash tools/real-app-check/run.sh plan three walk phone views   # the views: the plan by mouse, touch and keyboard, 3D, the walkthrough, Simple mode at 390 x 844, one AI turn in each view
bash tools/real-app-check/matrix.sh                 # every step in each mode the step 6 plan asks for, each run under hearth-heavy, with a summary
```

**What a run is asked for** (`args.mjs`, read by `run.sh` and by the driver alike): `[--mode simple|architect] <step>...`. An unknown option or step, no step at all, a mode that contradicts a step that forces one (`plan`, `three`, `walk` and `views` run in Architect, `phone` and `pictures` in Simple), or `desktop` together with browser steps stops the run before anything starts, with exit 2. `--mode` applies to every other step and is Simple when not given. Every step's first check says the mode and the host it actually got ("runs in Architect on the paired Hearth"), and a run in which no check ran fails.

**What each mode offers** (step 6, slice S0): `inventory` gathers every control a person can reach, by where it is, its role and its name, in each view at 1440 x 900 and at 390 x 844 with touch, and every list of actions (the house menu, settings, the command bar, the deliver menu, the plan's and 3D's right-click menus), and compares it with `src/shell/__inventory__/<mode>.json`; `RAC_RECORD=1` writes the file instead. `edits` makes the same hand edits in the run's mode (box selection, dragging a room, the Delete key, the plan's and 3D's right-click menus, the hidden-parts bar) and says what each did; `HAND_EDITS` in the driver is what each mode is meant to do.

One script starts and stops everything it uses (dev server and agent daemon, Chrome or the desktop shell), on ports from 5310 (`RAC_PORT`; `matrix.sh` uses 5730 and up unless `RAC_PORT` is set, and keeps each run's scratch under `work/real-app-matrix`), with its own profile, its own state folder and its own home folder.
Nothing of the owner's is written. **Nothing here may reach a real provider**: the run's home folder holds only a `codex` that is `scripts/fake-codex-app-server.mjs` and inert stand-ins for every other partner (the studio looks in the home folder's `.local/bin` before PATH), and the account policy is pinned to ChatGPT, that is, to the fake.

- `args.mjs`: the steps, what each checks, where its houses live and which mode it forces; the one parser of a run's arguments.
- `driver.mjs`: the steps, each a list of checks; pictures are half-size JPEGs in the run's `shots` folder; the report is `report.json` (with the run's steps and the mode of each).
- `matrix.sh`: the runs of the step 6 plan's matrix, one after another, and a summary.
- `cdp.mjs`: a small DevTools client. The studio's dev handle (`window.__HEARTH_STUDIO__`, development builds only: `src/editor/dev-handle.ts`) gives the driver the store and the project functions the menus call.
- The fake provider is scripted by the driver (`turns`: one script for each turn of the conversation, `finishOnInterrupt` for a stop), with the delays that leave room for the person's own edits in the middle of a turn.
- Step `old` copies three of the owner's saved houses (read-only: the smallest, a middle one, the largest) and reports them by the hash of their file and by counts only.
- Steps `plan`, `three`, `walk`, `phone` and `views` use real pointer, touch and key events (DevTools `Input.*`): a wall drawn with two clicks, a door placed by a click on a wall, a room picked by a click and dragged, a two-finger pinch, arrow keys; the 3D view is read through its dev handle (`window.__HEARTH_THREE__`: triangles in the scene, camera, the pixels drawn again and read back), the walkthrough through `window.__HEARTH_EXPLORE__` and the studio handle (`explore`, `takeShots`). The phone is `Emulation.setDeviceMetricsOverride` 390 x 844 with touch.
