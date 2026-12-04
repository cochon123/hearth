import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);

/**
 * Resolve a package's JS bin entry so Windows can spawn it with `process.execPath`
 * and `shell: false`. Extensionless `node_modules/.bin/*` shims are `.cmd` there
 * and fail without a shell.
 */
function resolvePackageBin(pkg, binName) {
  const pkgJsonPath = require.resolve(`${pkg}/package.json`);
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
  const field = pkgJson.bin;
  const rel = typeof field === "string" ? field : field?.[binName];
  if (!rel) {
    throw new Error(`Package ${pkg} has no bin named ${binName ?? "(default)"}`);
  }
  return path.resolve(path.dirname(pkgJsonPath), rel);
}

export function nodeSpawn(pkg, binName, args, options = {}) {
  const entry = resolvePackageBin(pkg, binName);
  return spawn(process.execPath, [entry, ...args], {
    shell: false,
    windowsHide: true,
    ...options,
  });
}

export function nodeSpawnSync(pkg, binName, args, options = {}) {
  const entry = resolvePackageBin(pkg, binName);
  return spawnSync(process.execPath, [entry, ...args], {
    shell: false,
    windowsHide: true,
    ...options,
  });
}
