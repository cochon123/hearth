import { companyPage } from "@/company/page";
import { createBrowserPlatform } from "./browser";
import { createCompanyPlatform } from "./company";
import { createDesktopPlatform, readDesktopBridge } from "./desktop";
import type { Platform } from "./types";

export type { Platform } from "./types";

let chosen: Platform | null = null;

function detect(): Platform {
  const bridge = readDesktopBridge();
  if (bridge) return createDesktopPlatform(bridge);
  const company = companyPage();
  return company ? createCompanyPlatform(company) : createBrowserPlatform();
}

/** Choose the Platform of this window, once, at the root. */
export function choosePlatform(): Platform {
  chosen = detect();
  return chosen;
}

/** The Platform of this window, for modules outside React (chosen on first use where the root has not chosen it: a test, a module read before the root). */
export function platform(): Platform {
  return (chosen ??= detect());
}

/** The Platform of this window, for components. It is chosen once and never changes, so this reads no state. */
export function usePlatform(): Platform {
  return platform();
}

/** Tests say which Platform the window has (`createDesktopPlatform(bridge)` for the desktop); null chooses again on next use. */
export function setPlatformForTest(next: Platform | null): void {
  chosen = next;
}
