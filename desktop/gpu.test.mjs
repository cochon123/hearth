import test from "node:test";
import assert from "node:assert/strict";
import { electronGpuConfig, nvidiaDriverUsable } from "./gpu.mjs";

const prime = { __NV_PRIME_RENDER_OFFLOAD: "1", __GLX_VENDOR_LIBRARY_NAME: "nvidia", __VK_LAYER_NV_optimus: "NVIDIA_only" };

test("broken NVIDIA drivers fall back to the available adapter, including inherited PRIME selection", () => {
  const original = { ...prime, DISPLAY: ":0", ELECTRON_RUN_AS_NODE: "1" };
  const config = electronGpuConfig(original, { platform: "linux", nvidiaDriver: true, probeNvidia: () => false });
  assert.deepEqual(config, { env: { DISPLAY: ":0" }, args: [], preferHighPerformance: false, nvidiaUnavailable: true, touchpadPinch: false });
  assert.equal(original.__GLX_VENDOR_LIBRARY_NAME, "nvidia");
});

test("working NVIDIA drivers retain high performance and request PRIME offload", () => {
  const config = electronGpuConfig({}, { platform: "linux", nvidiaDriver: true, probeNvidia: () => true });
  assert.deepEqual(config, {
    env: { __NV_PRIME_RENDER_OFFLOAD: "1", __GLX_VENDOR_LIBRARY_NAME: "nvidia" },
    args: [],
    preferHighPerformance: true,
    nvidiaUnavailable: false,
    touchpadPinch: false,
  });
});

test("low-power launches clear inherited NVIDIA selection without probing", () => {
  const config = electronGpuConfig({ ...prime, HEARTH_GPU_PREFERENCE: "low-power" }, {
    platform: "linux", nvidiaDriver: true, probeNvidia: () => assert.fail("must not probe"),
  });
  assert.deepEqual(config, { env: { HEARTH_GPU_PREFERENCE: "low-power" }, args: [], preferHighPerformance: false, nvidiaUnavailable: false, touchpadPinch: false });
});

test("other adapters and platforms do not require NVIDIA utilities", () => {
  for (const options of [{ platform: "linux", nvidiaDriver: false }, { platform: "darwin", nvidiaDriver: true }, { platform: "win32", nvidiaDriver: true }]) {
    const config = electronGpuConfig({ ELECTRON_RUN_AS_NODE: "1" }, { ...options, probeNvidia: () => assert.fail("must not probe") });
    // An X11 desktop never hears a touchpad pinch.
    assert.deepEqual(config, { env: {}, args: [], preferHighPerformance: true, nvidiaUnavailable: false, touchpadPinch: options.platform !== "linux" });
  }
  assert.equal(electronGpuConfig({ __GLX_VENDOR_LIBRARY_NAME: "mesa" }, { platform: "linux", nvidiaDriver: true, probeNvidia: () => false }).env.__GLX_VENDOR_LIBRARY_NAME, "mesa");
});

test("Wayland sessions keep Electron's own native window, without starting twice", () => {
  const config = electronGpuConfig({ XDG_SESSION_TYPE: "wayland" }, { platform: "linux", nvidiaDriver: false, argv: [] });
  assert.deepEqual(config, { env: { XDG_SESSION_TYPE: "wayland" }, args: [], preferHighPerformance: true, nvidiaUnavailable: false, touchpadPinch: true });
});

test("the old X11 hint becomes the switch Electron still reads, once", () => {
  const hint = { WAYLAND_DISPLAY: "wayland-0", ELECTRON_OZONE_PLATFORM_HINT: "x11" };
  assert.deepEqual(electronGpuConfig(hint, { platform: "linux", nvidiaDriver: false, argv: ["hearth"] }).args, ["--ozone-platform=x11"]);
  assert.deepEqual(electronGpuConfig(hint, { platform: "linux", nvidiaDriver: false, argv: ["hearth", "--ozone-platform=x11"] }).args, []);
  assert.deepEqual(electronGpuConfig(hint, { platform: "darwin", nvidiaDriver: false, argv: ["hearth"] }).args, []);
  assert.equal(electronGpuConfig(hint, { platform: "linux", nvidiaDriver: false, argv: ["hearth"] }).touchpadPinch, false);
});

test("a Wayland desktop with a working NVIDIA GPU opens an X11 window drawn by NVIDIA", () => {
  const wayland = { XDG_SESSION_TYPE: "wayland" };
  const config = electronGpuConfig(wayland, { platform: "linux", nvidiaDriver: true, probeNvidia: () => true, argv: ["hearth"] });
  assert.deepEqual(config, {
    env: { ...wayland, __NV_PRIME_RENDER_OFFLOAD: "1", __GLX_VENDOR_LIBRARY_NAME: "nvidia" },
    args: ["--ozone-platform=x11"],
    preferHighPerformance: true,
    nvidiaUnavailable: false,
    // So two fingers zoom instead.
    touchpadPinch: false,
  });
  // Started again with the switch, it does not start a third time.
  assert.deepEqual(electronGpuConfig(config.env, { platform: "linux", nvidiaDriver: true, probeNvidia: () => true, argv: ["hearth", ...config.args] }), { ...config, args: [] });
  // "Launch using Discrete Graphics Card" sets PRIME variables of its own; they are kept.
  const launcher = { ...wayland, ...prime };
  assert.deepEqual(electronGpuConfig(launcher, { platform: "linux", nvidiaDriver: true, probeNvidia: () => true, argv: [] }).env, launcher);
});

test("a native Wayland window, by request or for lack of NVIDIA, keeps the integrated GPU and touchpad pinches", () => {
  const wayland = { XDG_SESSION_TYPE: "wayland", ...prime };
  const cleared = { XDG_SESSION_TYPE: "wayland" };
  // Asked for, NVIDIA is not even woken to check.
  const asked = electronGpuConfig(wayland, { platform: "linux", nvidiaDriver: true, probeNvidia: () => assert.fail("probed NVIDIA"), argv: ["hearth", "--ozone-platform=wayland"] });
  assert.deepEqual(asked, { env: cleared, args: [], preferHighPerformance: true, nvidiaUnavailable: false, touchpadPinch: true });
  const lowPower = electronGpuConfig({ ...wayland, HEARTH_GPU_PREFERENCE: "low-power" }, { platform: "linux", nvidiaDriver: true, probeNvidia: () => assert.fail("probed NVIDIA"), argv: [] });
  assert.deepEqual(lowPower.args, []);
  // A broken driver stays on Wayland.
  const broken = electronGpuConfig(wayland, { platform: "linux", nvidiaDriver: true, probeNvidia: () => false, argv: [] });
  assert.deepEqual(broken, { env: cleared, args: [], preferHighPerformance: false, nvidiaUnavailable: true, touchpadPinch: true });
  assert.deepEqual(electronGpuConfig(wayland, { platform: "linux", nvidiaDriver: false, argv: [] }).args, []);
});

test("NVIDIA health checks reject driver errors, missing utilities and timeouts with a bounded probe", () => {
  for (const result of [{ status: 0 }, { status: 1 }, { status: null, error: new Error("ENOENT") }, { status: null, error: new Error("ETIMEDOUT") }]) {
    const usable = nvidiaDriverUsable((exe, args, options) => {
      assert.equal(exe, "nvidia-smi");
      assert.deepEqual(args, ["--query-gpu=driver_version", "--format=csv,noheader"]);
      assert.equal(options.timeout, 1500);
      return result;
    });
    assert.equal(usable, result.status === 0);
  }
});
