interface Frame { url: string }
interface Contents { mainFrame: Frame; isDestroyed(): boolean }

/** Only the live studio main frame may invoke native capabilities. */
export function assertTrustedStudioFrame(
  event: { sender: Contents; senderFrame: Frame | null },
  studio: Contents | undefined,
  origin: string,
): void {
  if (!studio || studio.isDestroyed() || event.sender !== studio ||
      !event.senderFrame || event.senderFrame !== studio.mainFrame) {
    throw new Error("Blocked desktop IPC from a non-studio frame.");
  }
  let actual = "";
  try { actual = new URL(event.senderFrame.url).origin; } catch { /* reject below */ }
  if (actual !== origin) throw new Error("Blocked desktop IPC from a non-studio origin.");
}
