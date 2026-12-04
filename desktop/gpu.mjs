import fs from "node:fs";
import { spawnSync } from "node:child_process";

const NVIDIA_ENV_KEYS = [
  "__NV_PRIME_RENDER_OFFLOAD",
  "__GLX_VENDOR_LIBRARY_NAME",
  "__VK_LAYER_NV_optimus",
];
/** Read before main.ts runs: when one changes, the app starts again with them set. */
export const EARLY_ENV_KEYS = NVIDIA_ENV_KEYS;
const X11_SWITCH = "--ozone-platform=x11";
const WAYLAND_SWITCH = "--ozone-platform=wayland";

export function nvidiaDriverUsable(run = spawnSync) {
  const result = run("nvidia-smi", ["--query-gpu=driver_version", "--format=csv,noheader"], {
    timeout: 1500,
    stdio: "ignore",
    windowsHide: true,
  });
  return !result.error && result.status === 0;
}

/** Select an available adapter before Electron creates its GPU process. */
export function electronGpuConfig(
  env = process.env,
  {
    platform = process.platform,
    nvidiaDriver = fs.existsSync("/proc/driver/nvidia/version"),
    probeNvidia = nvidiaDriverUsable,
    argv = process.argv,
  } = {},
) {
  const next = { ...env };
  delete next.ELECTRON_RUN_AS_NODE;
  const linux = platform === "linux";
  // NVIDIA frames never reach the screen in a native Wayland window: there
  // Chromium can only draw with the integrated GPU, a walkthrough at a third
  // of the speed. So on a Wayland desktop with a working NVIDIA GPU, Hearth
  // opens an X11 window through XWayland and draws with NVIDIA. Chromium never
  // hears of a touchpad pinch there; two-finger slides still arrive.
  // Electron no longer reads the old platform hint; someone who set it gets the switch instead.
  const askedX11 = linux && (next.ELECTRON_OZONE_PLATFORM_HINT === "x11" || argv.includes(X11_SWITCH));
  const askedWayland = linux && !askedX11 && (next.ELECTRON_OZONE_PLATFORM_HINT === "wayland" || argv.includes(WAYLAND_SWITCH));
  const waylandSession = linux && (next.XDG_SESSION_TYPE === "wayland" || Boolean(next.WAYLAND_DISPLAY));
  const lowPower = next.HEARTH_GPU_PREFERENCE === "low-power";
  // Asking the NVIDIA driver wakes the GPU, for nothing when it will not draw.
  const nvidiaWanted = linux && nvidiaDriver && !lowPower && !askedWayland;
  const nvidiaUnavailable = nvidiaWanted && !probeNvidia();
  const nvidia = nvidiaWanted && !nvidiaUnavailable;
  const x11 = askedX11 || (waylandSession && nvidia);
  const args = x11 && !argv.includes(X11_SWITCH) ? [X11_SWITCH] : [];
  const preferHighPerformance = !lowPower && !nvidiaUnavailable;

  if (linux && !nvidia) {
    // Desktop launchers can supply PRIME variables too ("Launch using Discrete
    // Graphics Card"). Leaving them set would still select NVIDIA and make
    // Chromium fall back to CPU rendering, or draw nothing on Wayland.
    delete next.__NV_PRIME_RENDER_OFFLOAD;
    delete next.__VK_LAYER_NV_optimus;
    if (next.__GLX_VENDOR_LIBRARY_NAME === "nvidia") delete next.__GLX_VENDOR_LIBRARY_NAME;
  } else if (nvidia) {
    next.__NV_PRIME_RENDER_OFFLOAD ??= "1";
    next.__GLX_VENDOR_LIBRARY_NAME ??= "nvidia";
  }
  // Only a native Wayland window hears touchpad pinches on Linux.
  const touchpadPinch = !linux || (waylandSession && !x11);
  return { env: next, args, preferHighPerformance, nvidiaUnavailable, touchpadPinch };
}
