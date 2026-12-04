import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { rectangularLot } from "@/core/site";
import { PlanSite } from "./plan-site";

function draw(site: Parameters<typeof PlanSite>[0]["site"]) {
  return render(
    <svg>
      <PlanSite site={site} scale={0.05} line="#000" setback="#999" />
    </svg>,
  ).container;
}

describe("PlanSite", () => {
  it("draws nothing until there is a lot", () => {
    expect(draw(undefined).querySelector("[data-hearth-plan-site]")).toBeNull();
    expect(draw({ soil: "clay" }).querySelector("[data-hearth-plan-site]")).toBeNull();
  });

  it("draws the lot lines, the setbacks and names the street", () => {
    const lot = rectangularLot({ minX: 0, minY: 0, maxX: 10000, maxY: 8000 }, 20000, 30000);
    const layer = draw({ ...lot })!.querySelector("[data-hearth-plan-site]")!;
    expect(layer.querySelectorAll("polygon")).toHaveLength(2);
    expect(layer.textContent).toBe("STREET");
  });
});
