import path from "node:path";
import { app } from "electron";

export function packaged(): boolean {
  return app.isPackaged;
}

function resourcesDir(): string {
  if (packaged()) return process.resourcesPath;
  return path.join(app.getAppPath(), "desktop", "resources");
}

/**
 * The built studio (Vite's output). Packaged, it sits in the app's resources. Unpackaged it is `dist/studio` (`pnpm build`), or the folder named by `HEARTH_STUDIO_DIST`
 * (the real-app check serves a build with its test handles from there). A packaged app takes no folder from the environment.
 */
export function studioDistDir(): string {
  if (packaged()) return path.join(process.resourcesPath, "studio");
  const chosen = process.env.HEARTH_STUDIO_DIST;
  return chosen ? path.resolve(chosen) : path.join(app.getAppPath(), "dist", "studio");
}

export function logoPath(): string {
  const packagedLogo = path.join(resourcesDir(), "hearth-logo.png");
  const devLogo = path.join(app.getAppPath(), "public", "hearth-logo.png");
  return packaged() ? packagedLogo : devLogo;
}
