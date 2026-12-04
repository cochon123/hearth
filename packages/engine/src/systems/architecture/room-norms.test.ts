import { describe, expect, it } from "vitest";
import { diagnosticMeta } from "@/core/validation";
import type { RoomNormsTable } from "./room-norms";
import { ROOM_NORMS, roomClearWidthMm, roomNormsDigest } from "./room-norms";

const NORMS: RoomNormsTable = {
  version: 1,
  homes: 50_000,
  sources: [],
  rooms: {
    bedroom: {
      samples: 1000,
      areaM2: { low: 7.5, typical: 13, high: 28 },
      clearWidthM: { low: 2.4, typical: 3.3, high: 4.8 },
      elongation: { low: 1, typical: 1.2, high: 2 },
    },
    hall: { samples: 1000, clearWidthM: { low: 0.9, typical: 1.2, high: 2 } },
  },
};

function rect(w: number, h: number) {
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
}

describe("room norms", () => {
  it("measures clear width as a rectangle's short side", () => {
    expect(roomClearWidthMm(rect(3000, 4000))).toBeGreaterThan(2950);
    expect(roomClearWidthMm(rect(3000, 4000))).toBeLessThan(3050);
  });

  it("registers every norms code in the catalog", () => {
    for (const code of [
      "arch.norms.room.small",
      "arch.norms.room.narrow",
      "arch.norms.room.elongated",
      "arch.norms.kitchen.missing",
      "arch.norms.bath.missing",
    ]) {
      expect(diagnosticMeta(code)?.systemId).toBe("architecture");
    }
  });

  it("writes a checklist line from the table", () => {
    expect(roomNormsDigest(NORMS)).toBe("bedrooms at least 7.5 m² and 2.4 m wide (typical 13 m²); halls at least 0.9 m wide");
  });

  it("ships a table measured from openly licensed homes", () => {
    expect(ROOM_NORMS.homes).toBeGreaterThan(10_000);
    expect(ROOM_NORMS.sources.every((s) => s.license === "CC BY 4.0")).toBe(true);
    for (const type of ["bedroom", "bathroom", "kitchen"] as const) {
      const norm = ROOM_NORMS.rooms[type];
      expect(norm?.areaM2?.low).toBeGreaterThan(0);
      expect(norm!.areaM2!.low).toBeLessThan(norm!.areaM2!.typical);
      expect(norm!.areaM2!.typical).toBeLessThan(norm!.areaM2!.high);
    }
  });
});
