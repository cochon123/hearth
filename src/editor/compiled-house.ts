"use client";

/**
 * The house the app holds, as the compiler's building (step 5 of docs/rebuild/PLAN.md). This is the one way from the app's house to the compiler; readers use it, none builds its own.
 *
 * Two ways in (`compile-view.ts` has them, pure):
 *  - the studio on the new model's history (history mode): the house is derived from the history's head, which is the document, so there is nothing to import. The first building of a house
 *    is whole; after an edit the compiler makes only what the new entries touched, and says which keys changed (`CompiledHouse.changed`) so a reader that keeps its own product of each
 *    (the 3D view's meshes) replaces only those.
 *  - the studio on the old house (history mode off): the old house goes through the model's importer and the compiler makes the building whole, as it did.
 *
 * One answer per house version (the store replaces the house at every edit, so the house object *is* the version, and a `WeakMap` on it is the cache), made in an idle moment, one house at a
 * time. A view can cancel versions it has moved past without canceling a different view's request.
 */
import { useEffect, useState } from "react";
import type { HouseModel } from "@/core/model/types";
import { currentShownLive, subscribeShownLive } from "@/editor/store";
import type { Live } from "@/editor/live-session";
import { compileHouse, compileLive, type CompiledHouse, type Parts } from "@/editor/compile-view";

export { compileHouse, compileLive, pairStoreys, type CompiledHouse, type Parts } from "@/editor/compile-view";

const done = new WeakMap<HouseModel, CompiledHouse | null>();
let waiting: { house: HouseModel; signal?: AbortSignal; resolve: (c: CompiledHouse | null) => void }[] = [];
let scheduled = false;
/** The building made last: what the next one of the same house is made from. */
let last: CompiledHouse | null = null;

let parts: Promise<Parts> | null = null;
let loaded: Parts | null = null;
const load = (): Promise<Parts> =>
  (parts ??= Promise.all([import("@hearth/model/live"), import("@hearth/model/adapter"), import("@hearth/compiler")]).then(
    ([live, adapter, c]) =>
      (loaded = { importHouse: adapter.importHouse, compile: c.compile, compileFull: c.compileFull, compileIncremental: c.compileIncremental, revisionOf: live.revisionOf, changesSince: live.changesSince, shapeIdsOf: live.shapeIdsOf, planDrawing: c.planDrawing, planBody: c.planBody }),
  ));

/** The building already made for this house version, or null if none has been (or the house cannot be made): for a reader that can only ask now and is drawn after the building was asked for. */
export function compiledNow(house: HouseModel): CompiledHouse | null {
  return done.get(house) ?? null;
}

/** What the compiler and the model gave, once loaded (null before): for a reader that compiles a house of its own making from a building this file made (the plan's preview of a drag). */
export function compilerParts(): Parts | null {
  return loaded;
}

/** The plan painter, once the compiler has been loaded (it has, whenever a `CompiledHouse` exists); null before. */
export function planPainter(): Pick<Parts, "planDrawing" | "planBody"> | null {
  return loaded;
}

// The history each house version came from, where the studio is on the history. The store holds the history of the version on screen; the view may be a version behind it (it paints between
// the bursts of an assistant's turn), so every version the store passes through is remembered here, by the house derived from it, for as long as that house is held.
const lives = new WeakMap<HouseModel, Live>();
let watching = false;

/**
 * The one place this file reads the store: the history of the line on screen now, and a call each time it changes. It goes through the store's own API for reading the History
 * (`currentShownLive` and `subscribeShownLive` in `store.ts`: the line the canvases draw, which is the main line unless an AI turn draws its preview over it, `view-line.ts`; what changed since a revision is `changesSince` in `live-session.ts`, which `compile-view.ts` reaches through `Parts`).
 */
const storeHistory = {
  now: (): Live | null => currentShownLive(),
  onChange: (listener: (live: Live | null) => void): void => {
    subscribeShownLive(listener);
  },
};

function watch(): void {
  const remember = (live: Live | null): void => {
    if (live) lives.set(live.model, live);
  };
  remember(storeHistory.now());
  if (watching) return;
  watching = true;
  storeHistory.onChange(remember);
}

function idle(job: () => void): void {
  if (typeof requestIdleCallback === "function") requestIdleCallback(() => job(), { timeout: 1000 });
  else setTimeout(job, 0);
}

function schedule(): void {
  if (scheduled || waiting.length === 0) return;
  scheduled = true;
  idle(() => void drain());
}

async function drain(): Promise<void> {
  let p: Parts;
  try {
    p = await load();
  } catch {
    // the compiler could not be loaded (the page is going away, the chunk is gone): nobody is kept waiting, and the next ask tries again
    const lost = waiting;
    waiting = [];
    scheduled = false;
    parts = null;
    for (const w of lost) w.resolve(null);
    return;
  }
  scheduled = false;
  const next = waiting.find((w) => !w.signal?.aborted);
  const batch = waiting;
  waiting = batch.filter((w) => !w.signal?.aborted && w.house !== next?.house);
  for (const w of batch) if (w.signal?.aborted) w.resolve(null);
  if (!next) return;
  let result: CompiledHouse | null = null;
  try {
    const live = lives.get(next.house);
    result = live ? compileLive(p, next.house, live, last) : compileHouse(p, next.house);
  } catch {
    result = null;
  }
  if (result) last = result;
  done.set(next.house, result);
  for (const w of batch) if (!w.signal?.aborted && w.house === next.house) w.resolve(result);
  schedule();
}

/** The building for this house version, or null if its caller gave it up or if the house cannot be made. */
export function compiledHouseOf(house: HouseModel, signal?: AbortSignal): Promise<CompiledHouse | null> {
  if (signal?.aborted) return Promise.resolve(null);
  if (done.has(house)) return Promise.resolve(done.get(house)!);
  watch();
  return new Promise((resolve) => {
    waiting.push({ house, signal, resolve });
    schedule();
  });
}

/** Forget the building made last: the next one is made whole. For tests, and for a reader that changed the house some way the history did not see. */
export function forgetCompiled(): void {
  last = null;
}

/**
 * The building for the house now on screen. While a newer version is being made the last one stays (so the view does not blink off at every edit); `null` until the first one exists,
 * and when this house cannot be made.
 */
export function useCompiledHouse(house: HouseModel, enabled: boolean, { keepPrevious = true } = {}): CompiledHouse | null {
  const [state, setState] = useState<CompiledHouse | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    void compiledHouseOf(house, request.signal).then((c) => {
      if (!request.signal.aborted) setState(c);
    });
    return () => request.abort();
  }, [house, enabled]);
  return enabled && state && (state.house === house || (keepPrevious && state.house.id === house.id)) ? state : null;
}
