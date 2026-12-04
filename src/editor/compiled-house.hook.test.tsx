import { describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createSampleHouse } from "@/core/samples/two-storey";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { useCompiledHouse } from "./compiled-house";

const NOW = "2026-11-28T09:00:00.000Z";

describe("the building a view holds while the house is replaced", () => {
  it("never draws the storeys of a house the model no longer holds, when the view asks to follow the model exactly", async () => {
    const built = createSampleHouse(NOW);
    const emptied: HouseModel = { ...createEmptyHouse(NOW), id: built.id };
    const { result, rerender } = renderHook(({ house }) => useCompiledHouse(house, true, { keepPrevious: false }), { initialProps: { house: built } });
    await waitFor(() => expect(result.current?.house).toBe(built));
    expect(result.current!.storeyOfLevel.size).toBe(built.levels.length);

    rerender({ house: emptied });
    // not the old building, not even for one frame: the new one is made in an idle moment
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current?.house).toBe(emptied));
    expect(result.current!.storeyOfLevel.size).toBe(emptied.levels.length);
  });

  it("keeps the last building of the same house while the next is made, for the views that must not blink", async () => {
    const built = createSampleHouse(NOW);
    const edited: HouseModel = { ...built, name: "Edited" };
    const { result, rerender } = renderHook(({ house }) => useCompiledHouse(house, true), { initialProps: { house: built } });
    await waitFor(() => expect(result.current?.house).toBe(built));
    const before = result.current;

    rerender({ house: edited });
    expect(result.current).toBe(before);
    await act(async () => undefined);
    await waitFor(() => expect(result.current?.house).toBe(edited));
  });
});
