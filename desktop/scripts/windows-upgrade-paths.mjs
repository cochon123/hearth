import fs from "node:fs";
import path from "node:path";

// The next installer may stage these files with the stock NSIS uninstaller.
// Reserve 19 characters below the legacy 259-character file path limit for
// longer profiles and temporary folder names.
const stagingRoot = "C:\\Users\\long-profile-name\\AppData\\Local\\Temp\\ns00000.tmp\\old-install";
const maxStagedLength = 240;

export function assertWindowsUpgradePaths(appOutDir) {
  for (const entry of fs.readdirSync(appOutDir, { recursive: true, withFileTypes: true })) {
    const relative = path.relative(appOutDir, path.join(entry.parentPath, entry.name));
    const staged = path.win32.join(stagingRoot, relative);
    if (staged.length > maxStagedLength) {
      throw new Error(`Windows upgrade path is ${staged.length} characters (limit ${maxStagedLength}): ${staged}`);
    }
  }
}

export default function afterPack({ electronPlatformName, appOutDir }) {
  if (electronPlatformName === "win32") assertWindowsUpgradePaths(appOutDir);
}
