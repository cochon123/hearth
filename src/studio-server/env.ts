import fs from "node:fs";
import path from "node:path";

/**
 * The studio server's own settings from `.env` files, the way Next loaded them (so a `HEARTH_DELIVERY_URL` or `HEARTH_ALLOWED_HOSTS` kept in `.env.local` still applies): the real
 * environment first, then `.env.<mode>.local`, `.env.local`, `.env.<mode>`, `.env`. A value already set is never replaced, so the first file to name a setting wins.
 * (Plain Node, no `@/` imports: `vite.config.mts` loads it before anything else is resolved.)
 */
export function loadStudioEnv(root: string, mode: "development" | "production"): string[] {
  const loaded: string[] = [];
  for (const name of [`.env.${mode}.local`, ".env.local", `.env.${mode}`, ".env"]) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    process.loadEnvFile(file);
    loaded.push(name);
  }
  return loaded;
}
