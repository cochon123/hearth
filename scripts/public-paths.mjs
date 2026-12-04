// What stays out of the public repository (github.com/cochon123/hearth).
//
// The public copy is this tree minus everything listed here. `scripts/public-export.mjs` builds it, and checks that
// nothing left behind imports a file taken out, so the public copy installs, type-checks and builds on its own.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isPrivateDeliveryModule } from "./check-delivery-boundary.mjs";

/** True in the public copy, where the delivery service's source is absent: checks that read private files skip them there, and only there. */
export const IS_PUBLIC_COPY = !fs.existsSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/delivery/server"));

/** Folders (trailing slash) and file-name prefixes kept private. */
export const PRIVATE_PREFIXES = [
  // The hosted delivery service and the server it runs on.
  "deploy/",
  // Business plans, internal rebuild notes, review screenshots.
  "docs/business/",
  "docs/rebuild/",
  "docs/pr-pictures/",
  // Third-party agent skills: reinstalled from skills-lock.json rather than redistributed.
  ".claude/skills/",
  ".agents/skills/",
  // Tools that drive the drawing generators, and what they froze of their output.
  "tools/drawings/",
  "tools/plan-parity/",
  "tools/bench/old-schedules/",
  "tools/bench/schedules-",
  "tools/bench/old-foundation/",
  "tools/bench/foundation-",
  "packages/compiler/fixtures/schedules-",
  "packages/compiler/fixtures/foundation-",
];

/** Single files kept private. */
export const PRIVATE_FILES = [
  "scripts/build-delivery.mjs",
  "src/export/readiness-notice.test.ts",
  // The BIM barrel re-exports the IFC writer; nothing public imports it.
  "packages/engine/src/core/bim/index.ts",
  "packages/engine/src/core/bim/bim.test.ts",
  "src/export/foundation-marks.ts",
  "tools/bench/quantities-delivery.test.ts",
  "tools/bench/render.ts",
  "tools/bench/review-163-165.test.ts",
  "packages/compiler/scripts/bench-drawn.ts",
  "tools/compiler-compare/layers.ts",
  // A QA pass whose pictures live on one machine.
  "src/explore/render/QA.md",
];

/** package.json scripts that only work beside the private files. */
export const PRIVATE_SCRIPTS = ["delivery:build", "delivery:serve"];

export function isPrivatePath(input) {
  const name = input.replaceAll("\\", "/");
  return isPrivateDeliveryModule(name) || PRIVATE_FILES.includes(name) || PRIVATE_PREFIXES.some((prefix) => name.startsWith(prefix));
}
