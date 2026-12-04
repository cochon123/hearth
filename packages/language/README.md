# @hearth/language

How the design partner reads and changes a house in one step. It sits beside the catalogue of specific actions; it
does not replace it. Imports `@hearth/engine` and `@hearth/rules`, never `src/`.

## The house as text

`houseToText(model)` / `textToHouse(text)`. One line per piece, every field written out, nothing left out:

```
hearth-text 1
house name="Willow Street house" id="house_1" schemaVersion=1 ...
setting units "metric"
level lvl_ground name="Ground" elevationMm=0 heightMm=2700 order=0

# Ground
wall gf_ext_s name="South wall" levelId=lvl_ground a=(0, 8500) b=(12000, 8500) ...   # 12 m · Laundry | Stair | Study
window gf_win_study name="Study window" levelId=lvl_ground wallId=gf_ext_s offsetMm=5300 widthMm=1200 ...   # Study
```

* **Names.** Each piece has a readable name. An id that already reads well (`gf_ext_s`) is its own name. Ids Hearth
  makes (`wall_7410442b54`) become `<storey>_<kind>_<tail>` or the piece's own name, and the real id is written as
  `id="..."`. A name depends only on the piece's own name, storey and id, so an edit elsewhere does not rename it.
  A piece added in text keeps the name it was given, and that name is its id.
* **Exact.** Numbers, text (quotes, line breaks, unicode), lists, records, `-0`, huge and tiny numbers are written and
  read back exactly. `text → house → text` is identical and `house → text → house` is equal (tests cover every bench
  starting house and 250 and 1,500 walls). Text that is not written by the writer (a hand edit) is read, and written
  back in the writer's form.
* **References.** A field that holds the id of another piece is written with that piece's name, bare
  (`wallId=gf_ext_s`). Text that only looks like an id (`materialId="oak"`) stays quoted, and no piece is ever given a
  name that equals such a text, so the two cannot be mistaken.
* **Notes.** Everything after `#` is written for the reader (length, area, the rooms a wall or opening bounds) and is
  ignored when reading.
* **No limit.** The read has no cap on walls or list length. It has filters (storey, kind, names, a word).

## Scripts in a sandbox

`runScript(doc, source)` runs a short script against the house document inside **QuickJS compiled to WebAssembly**
(`quickjs-emscripten-core` with the single-file browser build, which also runs in Node and has no Node-only imports; loaded on first use).

Why this, and not `new Function`, `node:vm` or a worker:

* The script runs in its *own* JavaScript engine with its own heap. There is no `process`, `require`, `fetch`, file
  access, timer, module loader or `WebAssembly` in it, because none of those exist in that engine — not because a list
  of names was blocked. `constructor.constructor("return process")()` reaches an empty room.
* A time limit (default 3 s) stops `while (true) {}`; a memory limit (default 128 MB) stops a script that keeps growing;
  a stack limit stops runaway recursion; an answer longer than 2,000,000 characters is refused, not cut.
* It is the same engine in Node, the browser and a company's server worker. `node:vm` is not a security boundary and
  does not exist in a browser; a worker thread still shares the process and has file and network access.
* The cost: a call blocks its thread for up to the time limit. Moving it to a worker is part of the house service.

A script sees `house`, `measure` and `log` (see `SCRIPT_GUIDE` in `src/prelude.ts`). It gets plain data and hands plain
data back. A question must leave the house unchanged; a change is whatever differs when it ends.

## One transaction, on a private copy

`house_change` takes either text edits (`edit: [{find, replace}]`, `add: "lines"`) or a script. Both end in the same
place: a target house. `planTransaction(base, target)` writes the difference as engine commands; `applyTransaction`
checks each with the engine's own admission rules and applies them to a clone. **Accepted whole or refused whole**; a
refusal changes nothing and lists every reason with the name of the piece it is about (a missing field, a storey the house
does not have, a reference to a piece that is not there, a piece that would be left behind in a removed wall, a
setting that cannot be changed, an attempt to record an engineer's sign-off).

An accepted step goes into a *private copy* (`Session`/`PrivateCopy`). While a copy is open every action, including the
whole catalogue, sees and changes the copy (`languageLens`), so nothing half-done is on screen or saved. `house_keep`
puts the whole difference into the house as one change after checking that nothing it touches changed in the house in
the meantime (the conservative rule from the plan: stop and tell). `house_discard` throws it away. A copy still open
when a pass ends is kept if the pass finished, and thrown away if it was stopped or failed.

Pictures: a context may supply `captureModel`. The studio draws the plan of the copy on the side; the 3D view shows only
the house on screen, so it is not offered for a copy rather than showing the wrong house.

## What comes back

After each accepted step: what was added, changed and removed, then the **difference of the readiness ledger from where
the pass started** (`@hearth/rules` `diffLedgers`): every problem it opened, made worse or changed in full — stable id,
place (storey, room, pieces, by name), measured value, required value, what would satisfy it, the rule's source, and the
checks' own sentence — and the closed or no-longer-owed ones one per line. Nothing is capped.

## Where it plugs in

`LANGUAGE_EXTENSION` goes to `createToolCatalog(screenTools, extension)`. The studio registry includes it; the actions
are offered to the model only when `HEARTH_LANGUAGE_TOOLS=1` (bench: `--language`).
