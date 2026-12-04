/**
 * What the studio may ask of the desktop app about ChatGPT and the account: what state it is in, to sign in, and which AI the person's account uses. Each handler first checks who is asking (`assertSender`); what
 * ChatGPT is and how it is signed in is `chatgpt.ts`'s.
 */
import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import type { CodexStatus } from "../src/desktop/bridge";
import { HEARTH_IPC } from "../src/desktop/ipc";
import { applyAccountSettings, toAccountSettings } from "../src/agent/host/account-settings";
import type { ChatGpt } from "./chatgpt";

export interface ChatGptIpcContext {
  chatgpt: ChatGpt;
  /** Throws unless the event comes from the studio's own page. */
  assertSender(event: IpcMainInvokeEvent | IpcMainEvent): void;
  /** What the AI host says of ChatGPT, once it is up. */
  hostStatus(): CodexStatus | undefined;
  /** The AI host is started again (the account's AI changed). */
  restartAgentHost(): Promise<void>;
}

export function registerChatGptIpc(ctx: ChatGptIpcContext): void {
  const { chatgpt } = ctx;

  ipcMain.handle(HEARTH_IPC.getCodexStatus, async (event) => {
    ctx.assertSender(event);
    return chatgpt.status(ctx.hostStatus());
  });

  ipcMain.handle(HEARTH_IPC.getAccountSettings, async (event) => {
    ctx.assertSender(event);
    return toAccountSettings();
  });

  ipcMain.handle(HEARTH_IPC.setAccountSettings, async (event, payload?: { mode?: "machine" | "hearth"; provider?: string }) => {
    ctx.assertSender(event);
    const next = await applyAccountSettings(payload ?? {});
    await ctx.restartAgentHost();
    return next;
  });

  ipcMain.handle(HEARTH_IPC.loginCodex, async (event, options?: { deviceAuth?: boolean }) => {
    ctx.assertSender(event);
    return chatgpt.login(options);
  });
}
