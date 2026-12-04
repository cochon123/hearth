import { beforeEach, describe, expect, it, vi } from "vitest";
import { app, dialog, ipcMain, type BrowserWindow, type IpcMainEvent } from "electron";
import { HEARTH_IPC } from "../src/desktop/ipc";
import { flushQueuedWrites, saveThreadLog } from "../src/desktop/project-io";
import type { AgentRuntime } from "./agent-boot";
import { DesktopLifecycle } from "./lifecycle";
import type { DesktopUpdater } from "./updater";

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    ipcMain: new EventEmitter(),
    app: { quit: vi.fn() },
    dialog: { showMessageBox: vi.fn(async () => ({ response: 0, checkboxChecked: false })) },
  };
});

vi.mock("../src/desktop/project-io", () => ({ flushQueuedWrites: vi.fn(), saveThreadLog: vi.fn() }));

type FlushRequest = { id: number; mode: "background" | "final" };

function standIn({ working = false, question = false, hasTray = true } = {}) {
  const calls: string[] = [];
  const requests: FlushRequest[] = [];
  const edits = { unsent: "", queued: "", saved: "" };
  let visible = true;
  let destroyed = false;
  let stopServer!: () => void;
  const stoppingServer = new Promise<void>((resolve) => { stopServer = resolve; });
  const window = {
    webContents: {
      id: 12,
      send: vi.fn((channel: string, request: FlushRequest) => {
        expect(channel).toBe(HEARTH_IPC.beforeClose);
        calls.push(request.mode);
        requests.push(request);
      }),
      setBackgroundThrottling: vi.fn(),
    },
    close: vi.fn(),
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    show: vi.fn(() => { visible = true; }),
    focus: vi.fn(),
    hide: vi.fn(() => { calls.push("hide"); visible = false; }),
    destroy: vi.fn(() => { calls.push("destroy"); destroyed = true; }),
  };
  const runtime = {
    hasActiveTurn: vi.fn(() => working),
    hasPendingQuestion: vi.fn(() => question),
    interruptActiveTurn: vi.fn(async () => { calls.push("interrupt"); return true; }),
  };
  const backend = {
    runtime: runtime as unknown as AgentRuntime,
    stopAgentRuntime: vi.fn(async () => { calls.push("stop AI"); }),
    stop: vi.fn(async () => { calls.push("stop backend"); await stoppingServer; }),
  };
  const tray = {
    ensure: vi.fn(() => hasTray),
    update: vi.fn(),
    destroy: vi.fn(() => void calls.push("remove tray")),
  };
  const updater = {
    readyToInstall: vi.fn(() => true),
    install: vi.fn(() => void calls.push("install")),
  };
  vi.mocked(flushQueuedWrites).mockImplementation(async () => {
    calls.push("save");
    edits.saved = edits.queued;
  });
  vi.mocked(app.quit).mockImplementation(() => void calls.push("quit"));
  const lifecycle = new DesktopLifecycle({
    backend,
    tray,
    window: () => window as unknown as BrowserWindow,
    showWindow: window.show,
    assertSender: (event) => {
      if (event.sender.id !== window.webContents.id || event.senderFrame?.url !== "http://127.0.0.1:4711") throw new Error("Untrusted");
    },
    session: { flush: async () => undefined },
    library: { persistRecent: () => undefined },
    updater: () => updater as unknown as DesktopUpdater,
  });
  const frame = { sender: window.webContents, senderFrame: { url: "http://127.0.0.1:4711" } } as unknown as IpcMainEvent;
  const ack = (payload: { ok?: boolean; error?: string; id?: number } = {}, sender = frame) => {
    const result = { id: requests.at(-1)?.id, ok: true, ...payload };
    if (result.ok && sender === frame && result.id === requests.at(-1)?.id) edits.queued = edits.unsent;
    ipcMain.emit(HEARTH_IPC.beforeCloseAck, sender, result);
  };

  return { lifecycle, window, runtime, backend, tray, updater, requests, edits, calls, stopServer, frame, ack };
}

describe("desktop closing and quitting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ipcMain.removeAllListeners();
  });

  it("routes an app quit through the window until it is safe to exit", () => {
    const { lifecycle, window } = standIn();
    const preventDefault = vi.fn();
    lifecycle.beforeQuit({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(window.close).toHaveBeenCalledOnce();
    lifecycle.allowQuit = true;
    lifecycle.beforeQuit({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(window.close).toHaveBeenCalledOnce();
  });

  it("saves on window close, stops the backend, then lets the app exit", async () => {
    const { lifecycle, calls, edits, requests, backend, stopServer, ack } = standIn();
    edits.unsent = "Kitchen edit";
    const closing = lifecycle.gracefulClose();
    expect(requests.map((r) => r.mode)).toEqual(["background"]);
    await lifecycle.gracefulClose();
    expect(requests).toHaveLength(1);
    ack();
    await expect.poll(() => requests.map((r) => r.mode)).toEqual(["background", "final"]);
    expect(edits.saved).toBe("Kitchen edit");
    edits.unsent = "Last edit";
    ack();
    await expect.poll(() => backend.stop.mock.calls.length).toBe(1);
    expect(edits.saved).toBe("Last edit");
    expect(app.quit).not.toHaveBeenCalled();
    stopServer();
    await closing;
    expect(calls).toEqual(["background", "save", "stop AI", "final", "save", "stop backend", "destroy", "quit"]);
  });

  it("saves before hiding an active design and quits cleanly from the tray", async () => {
    const { lifecycle, calls, edits, requests, window, runtime, tray, backend, stopServer, ack } = standIn({ working: true });
    edits.unsent = "Edit before hiding";
    const closing = lifecycle.gracefulClose();
    expect(tray.ensure).not.toHaveBeenCalled();
    ack();
    await closing;
    expect(edits.saved).toBe("Edit before hiding");
    expect(window.hide).toHaveBeenCalledOnce();
    expect(window.webContents.setBackgroundThrottling).toHaveBeenCalledWith(false);
    expect(runtime.interruptActiveTurn).not.toHaveBeenCalled();
    expect(backend.stop).not.toHaveBeenCalled();

    edits.unsent = "Edit before quitting";
    const quitting = lifecycle.quitHearth();
    await expect.poll(() => requests.map((r) => r.mode)).toEqual(["background", "final"]);
    expect(app.quit).not.toHaveBeenCalled();
    ack();
    await expect.poll(() => backend.stop.mock.calls.length).toBe(1);
    expect(edits.saved).toBe("Edit before quitting");
    expect(app.quit).not.toHaveBeenCalled();
    stopServer();
    await quitting;
    expect(calls).toEqual(["background", "save", "hide", "interrupt", "stop AI", "final", "save", "stop backend", "remove tray", "destroy", "quit"]);
  });

  it("keeps the window open when the design partner is waiting for an answer", async () => {
    const { lifecycle, tray, window, backend, ack } = standIn({ working: true, question: true });
    const closing = lifecycle.gracefulClose();
    ack();
    await closing;
    expect(window.show).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
    expect(tray.ensure).not.toHaveBeenCalled();
    expect(backend.stop).not.toHaveBeenCalled();
    expect(lifecycle.closing).toBe(false);
  });

  it("keeps the window open when the tray is unavailable", async () => {
    const { lifecycle, tray, window, backend, ack } = standIn({ working: true, hasTray: false });
    const closing = lifecycle.gracefulClose();
    ack();
    await closing;
    expect(tray.ensure).toHaveBeenCalledOnce();
    expect(window.hide).not.toHaveBeenCalled();
    expect(backend.stop).not.toHaveBeenCalled();
    expect(dialog.showMessageBox).toHaveBeenCalledWith(window, expect.objectContaining({ title: "Hearth is still working" }));
  });

  it("waits for a trusted reply to the current save and lets the person retry after a failed save", async () => {
    const { lifecycle, requests, window, backend, frame, ack } = standIn({ working: true });
    const closing = lifecycle.gracefulClose();
    ack({ ok: false, error: "Write failed", id: requests[0]!.id - 1 });
    ack({ ok: false, error: "Write failed" }, { ...frame, senderFrame: null } as IpcMainEvent);
    expect(ipcMain.listenerCount(HEARTH_IPC.beforeCloseAck)).toBe(1);
    expect(backend.stop).not.toHaveBeenCalled();
    ack({ ok: false, error: "Write failed" });
    await closing;
    expect(ipcMain.listenerCount(HEARTH_IPC.beforeCloseAck)).toBe(0);
    expect(window.destroy).not.toHaveBeenCalled();
    expect(window.hide).not.toHaveBeenCalled();
    expect(app.quit).not.toHaveBeenCalled();
    expect(dialog.showMessageBox).toHaveBeenCalledWith(window, expect.objectContaining({ detail: expect.stringContaining("Write failed") }));
    const retry = lifecycle.gracefulClose();
    expect(requests[1]!.id).toBeGreaterThan(requests[0]!.id);
    ack();
    await retry;
    expect(window.hide).toHaveBeenCalledOnce();
  });

  it("stays open during a design pass when the quit cannot save or stop, and quits once it can", async () => {
    const { lifecycle, calls, edits, window, tray, backend, requests, stopServer, ack } = standIn({ working: true });
    edits.unsent = "Unsaved edit";
    const failedSave = lifecycle.quitHearth();
    await expect.poll(() => requests.length).toBe(1);
    ack({ ok: false, error: "Write failed" });
    await failedSave;
    expect(edits.saved).toBe("");
    expect(backend.stop).not.toHaveBeenCalled();
    expect(window.show).toHaveBeenCalledOnce();
    expect(dialog.showMessageBox).toHaveBeenLastCalledWith(window, expect.objectContaining({ message: "Hearth stayed open so the last house is not lost.", detail: "Write failed" }));
    expect(lifecycle.closing).toBe(false);

    backend.stop.mockRejectedValueOnce(new Error("Still running"));
    const failedStop = lifecycle.quitHearth();
    await expect.poll(() => requests.length).toBe(2);
    ack();
    await failedStop;
    expect(edits.saved).toBe("Unsaved edit");
    expect(window.show).toHaveBeenCalledTimes(2);
    expect(dialog.showMessageBox).toHaveBeenLastCalledWith(window, expect.objectContaining({ title: "Hearth could not stop", detail: "Still running" }));
    expect(lifecycle.closing).toBe(false);

    const quitting = lifecycle.quitHearth();
    await expect.poll(() => requests.length).toBe(3);
    ack();
    await expect.poll(() => backend.stop.mock.calls.length).toBe(2);
    expect(app.quit).not.toHaveBeenCalled();
    stopServer();
    await quitting;
    expect(tray.destroy).toHaveBeenCalledOnce();
    expect(window.destroy).toHaveBeenCalledOnce();
    expect(calls.slice(-3)).toEqual(["remove tray", "destroy", "quit"]);
    expect(app.quit).toHaveBeenCalledOnce();
  });

  it("hands over to the installer only after saving and stopping, with the window intact", async () => {
    const { lifecycle, calls, window, backend, updater, requests, stopServer, ack } = standIn({ working: true });
    const quitting = lifecycle.quitHearth({ install: true });
    await expect.poll(() => requests.map((r) => r.mode)).toEqual(["final"]);
    ack();
    await expect.poll(() => backend.stop.mock.calls.length).toBe(1);
    expect(updater.install).not.toHaveBeenCalled();
    stopServer();
    await quitting;
    expect(calls).toEqual(["interrupt", "stop AI", "final", "save", "stop backend", "remove tray", "install"]);
    expect(window.destroy).not.toHaveBeenCalled();
    expect(app.quit).not.toHaveBeenCalled();
  });

  it("leaves a house's saved conversation to the window while a design pass runs", () => {
    const { lifecycle } = standIn();
    const pass = { threadId: "th_1", turnId: "tu_1" };
    lifecycle.onAgentRuntimeEvent({ type: "turn.started", ...pass, atMs: 1, houseId: "house_1" });
    lifecycle.onAgentRuntimeEvent({ type: "item.completed", ...pass, atMs: 2, item: { type: "agentMessage", id: "a1", text: "I added a studio." } });
    lifecycle.onAgentRuntimeEvent({ type: "turn.completed", ...pass, status: "completed", durationMs: 1 });
    expect(saveThreadLog).not.toHaveBeenCalled();
  });
});
