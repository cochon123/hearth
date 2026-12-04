import { describe, expect, it } from "vitest";
import { desktopErrorMessage, isQuietSaveError } from "./save-error";

const ZOD_DUMP = `[
  {
    "code": "invalid_value",
    "values": ["architecture"],
    "path": ["systemId"],
    "message": "Invalid input: expected \\"architecture\\""
  },
  {
    "expected": "number",
    "code": "invalid_type",
    "path": ["heightMm"],
    "message": "Invalid input: expected number, received undefined"
  }
]`;

describe("isQuietSaveError", () => {
  it("quiets the Zod dump from a bad keep", () => {
    expect(isQuietSaveError(ZOD_DUMP)).toBe(true);
    expect(
      isQuietSaveError(`Error invoking remote method 'hearth:saveHouse': ${ZOD_DUMP}`),
    ).toBe(true);
  });

  it("quiets an incomplete wall from the live house", () => {
    expect(
      isQuietSaveError(
        "Error invoking remote method 'hearth:saveHouse': That wall is not complete enough to put on the plan.",
      ),
    ).toBe(true);
  });

  it("still surfaces a real keep failure", () => {
    expect(isQuietSaveError("That house is not in the library.")).toBe(false);
    expect(isQuietSaveError("Could not save the house in this browser.")).toBe(false);
    expect(isQuietSaveError("ENOSPC: no space left on device")).toBe(false);
    expect(isQuietSaveError('["ENOSPC: no space left on device"]')).toBe(false);
  });
});

describe("desktopErrorMessage", () => {
  it("drops the Electron wrapper so people read only Hearth's words", () => {
    const err = new Error("Error invoking remote method 'hearth:exportPrintPdf': Error: Hearth could not create the PDF.");
    expect(desktopErrorMessage(err, "fallback")).toBe("Hearth could not create the PDF.");
    expect(desktopErrorMessage(new Error("Plain message."), "fallback")).toBe("Plain message.");
    expect(desktopErrorMessage("nope", "fallback")).toBe("fallback");
  });
});
