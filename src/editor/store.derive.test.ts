import "@/editor/studio-ready.fixtures";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { flushEditorDeriveForTests, houseSync, peekDeriveMemoForTests, useEditorStore } from "./store";
import { buildSampleHouse } from "@/systems/sample";
import { deriveIncremental } from "@/core/registry";
import { SYSTEM_MODULES } from "@/systems/registry";

describe("editor store deferred derive", () => {
  beforeEach(() => {
    houseSync.reset();
    useEditorStore.getState().loadModel(buildSampleHouse());
  });
  afterEach(async () => {
    await houseSync.flushAll();
  });

  it("updates the house immediately without publishing new issues until derive flushes", async () => {
    const issuesBefore = useEditorStore.getState().issues;
    const quantitiesBefore = useEditorStore.getState().quantities;
    let modelTicks = 0;
    let issueTicks = 0;
    let quantityTicks = 0;
    const unsub = useEditorStore.subscribe((state, prev) => {
      if (state.model !== prev.model) modelTicks += 1;
      if (state.issues !== prev.issues) issueTicks += 1;
      if (state.quantities !== prev.quantities) quantityTicks += 1;
    });

    useEditorStore.getState().dispatch({
      type: "house.setName",
      payload: { name: "South porch cabin" },
    });

    expect(useEditorStore.getState().model.name).toBe("South porch cabin");
    expect(useEditorStore.getState().issues).toBe(issuesBefore);
    expect(useEditorStore.getState().quantities).toBe(quantitiesBefore);
    expect(modelTicks).toBe(1);
    expect(issueTicks).toBe(0);
    expect(quantityTicks).toBe(0);

    await flushEditorDeriveForTests();

    expect(issueTicks).toBe(1);
    expect(quantityTicks).toBe(1);
    expect(useEditorStore.getState().issues).not.toBe(issuesBefore);
    unsub();
  });

  it("does not notify a non-model subscriber when only the house identity changed", () => {    const houseId = useEditorStore.getState().model.id;
    let idTicks = 0;
    const unsub = useEditorStore.subscribe((state, prev) => {
      if (state.model.id !== prev.model.id) idTicks += 1;
    });
    useEditorStore.getState().dispatch({
      type: "house.setName",
      payload: { name: "Renamed" },
    });
    expect(useEditorStore.getState().model.id).toBe(houseId);
    expect(idTicks).toBe(0);
    unsub();
  });

  it("incremental derive matches the sync derive on a heavy house", async () => {
    const model = useEditorStore.getState().model;
    expect(Object.keys(model.elements).length).toBeGreaterThan(120);
    let yields = 0;
    const extra = await deriveIncremental(model, SYSTEM_MODULES, {
      yieldBetweenSystems: async () => {
        yields += 1;
      },
      isSuperseded: () => false,
      sliceMs: 0,
    });
    expect(extra).not.toBeNull();
    const live = useEditorStore.getState();
    expect(extra!.issues).toEqual(live.issues);
    expect(extra!.quantities).toEqual(live.quantities);
    expect(yields).toBeGreaterThan(0);
  });

  it("superseded generations never commit", async () => {
    let issueTicks = 0;
    const unsub = useEditorStore.subscribe((state, prev) => {
      if (state.issues !== prev.issues) issueTicks += 1;
    });
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "First" } });
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Second" } });
    await flushEditorDeriveForTests();
    expect(issueTicks).toBe(1);
    expect(useEditorStore.getState().model.name).toBe("Second");
    unsub();
  });

  it("memoizes the derive result by model revision", async () => {
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Memo" } });
    await flushEditorDeriveForTests();
    const model = useEditorStore.getState().model;
    const memo = peekDeriveMemoForTests(model);
    expect(memo).not.toBeNull();
    expect(memo!.issues).toBe(useEditorStore.getState().issues);
    expect(memo!.quantities).toBe(useEditorStore.getState().quantities);
    expect(peekDeriveMemoForTests({ ...model })).toBeNull();
  });
});
