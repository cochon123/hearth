import { checkDeliveryBoundary } from "../../scripts/check-delivery-boundary.mjs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDesktopMain } from "./build-main.mjs";
import { nodeSpawnSync } from "./node-cli.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extra = process.argv.slice(2).filter((arg) => arg !== "--skip-build");
const skipBuild = process.argv.includes("--skip-build");
if ((extra.includes("--win") && process.platform !== "win32") ||
    (extra.includes("--linux") && process.platform !== "linux") ||
    (extra.includes("--mac") && process.platform !== "darwin") ||
    (extra.includes("--universal") && process.platform !== "darwin") ||
    extra.some((arg) => ["--arm64", "--x64", "--ia32", "--armv7l"].includes(arg) && arg !== `--${process.arch}`)) {
  throw new Error("Package on the target OS and architecture so native modules match Electron.");
}

function runPackageBin(pkg, binName, args) {
  const result = nodeSpawnSync(pkg, binName, args, { cwd: root, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function runNodeScript(script, args = []) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    stdio: "inherit",
    shell: false,
    windowsHide: true,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

await checkDeliveryBoundary();
runNodeScript(path.join(root, "scripts/sync-brand.mjs"), ["--check"]);
if (!skipBuild) runPackageBin("vite", "vite", ["build"]);
await buildDesktopMain();
runNodeScript(path.join(root, "desktop/scripts/prepare-studio.mjs"));

const defaults = {
  darwin: ["--mac", "dmg", "zip", "--universal"],
  linux: ["--linux", "AppImage", "--linux", "deb"],
  win32: ["--win", "nsis"],
};
const targets = extra.length > 0 ? extra : defaults[process.platform];
if (!targets) throw new Error(`Desktop packaging is unavailable on ${process.platform}.`);
runPackageBin("electron-builder", "electron-builder", [
  "--publish",
  "never",
  "-c",
  "desktop/electron-builder.yml",
  ...targets,
]);
