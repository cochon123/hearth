import { AppShell } from "@/editor/shell/AppShell";

/** The frame every layout of this release shares: top bar, sidebar, chat column, house panel, resize handles and the phone's sheets. The arrangement says what fills it. */
export function SharedFrame() {
  return <AppShell />;
}
