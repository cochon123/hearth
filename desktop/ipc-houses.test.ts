import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyHouse } from "../packages/engine/src/core/samples/empty";
import { HEARTH_IPC } from "../src/desktop/ipc";
import { ProjectSession } from "../src/desktop/project-session";
import { registerHouseIpc, type HouseIpcContext } from "./ipc-houses";
import { HouseLibrary } from "./house-library";

const { handle, showSaveDialog, requestDelivery } = vi.hoisted(() => ({
  handle: vi.fn(),
  showSaveDialog: vi.fn(),
  requestDelivery: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { getPath: () => "/downloads" }, BrowserWindow: class {},
  dialog: { showSaveDialog }, ipcMain: { handle }, shell: {},
}));
vi.mock("../src/delivery/client", () => ({ requestDelivery }));

function printHandler(window: HouseIpcContext["window"]) {
  const session = new ProjectSession();
  const library = new HouseLibrary({ userData: () => "/hearth-test", session });
  vi.spyOn(library, "idAllowed").mockReturnValue(false);
  registerHouseIpc({ library, session, window, assertSender: vi.fn(), houses: () => undefined });
  const handlers = handle.mock.calls.filter(([channel]) => channel === HEARTH_IPC.exportPrintPdf);
  expect(handlers).toHaveLength(1);
  return handlers[0]![1] as (event: object, payload: unknown) => Promise<unknown>;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("the desktop sheet set", () => {
  it("forwards the source document from print IPC to the delivery service", async () => {
    const win = { isDestroyed: () => false } as ReturnType<HouseIpcContext["window"]>;
    const print = printHandler(() => win);
    const write = vi.spyOn(fs.promises, "writeFile").mockResolvedValue();
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: "/downloads/house.pdf" });
    requestDelivery.mockResolvedValue(new Response("drawing"));
    const model = createEmptyHouse();
    const document = { spaces: { courtyard: { intent: "open-to-sky" } } };
    const editor = { priceOverrides: {}, contingencyPct: 10 };

    await expect(print({}, structuredClone({ model, editor, document }))).resolves.toEqual({ fileName: "house.pdf" });
    expect(requestDelivery).toHaveBeenCalledWith({ kind: "print", model, editor, document }, expect.any(AbortSignal));
    expect(write).toHaveBeenCalledWith("/downloads/house.pdf", Buffer.from("drawing"));
  });

  it("returns without showing the dialog when its window is gone", async () => {
    const print = printHandler(() => null);
    await expect(print({}, {})).resolves.toBeNull();
    expect(showSaveDialog).not.toHaveBeenCalled();
    expect(requestDelivery).not.toHaveBeenCalled();
  });
});
