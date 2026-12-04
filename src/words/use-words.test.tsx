import { act, cleanup, render, screen } from "@testing-library/react";
import { setLanguage } from "@hearth/words";
import { afterEach, describe, expect, it } from "vitest";
import { useWords } from "./use-words";

afterEach(() => {
  cleanup();
  act(() => setLanguage("en"));
});

function ViewName() {
  const words = useWords();
  return (
    <p>
      {words.t("shell:view.plan")} {words.measure({ value: 3600, unit: "mm" }, { units: "imperial" })} {words.money({ amount: 12400, currency: "USD" }, { whole: true })}
    </p>
  );
}

describe("useWords", () => {
  it("gives a component the words of the language spoken now, and renders it again when the language changes", () => {
    render(<ViewName />);
    expect(screen.getByText(`Plan 11'-10" $12,400`)).toBeTruthy();
    act(() => setLanguage("qps"));
    expect(screen.getByText(`⟦Þłàñ⟧ ⟦11'-10"⟧ $12,400`)).toBeTruthy();
    act(() => setLanguage("en"));
    expect(screen.getByText(`Plan 11'-10" $12,400`)).toBeTruthy();
  });
});
