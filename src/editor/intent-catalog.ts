import type { IntentDefinition } from "@/systems/contract";
import { systemsSorted } from "@/systems/registry";

/** Pure aggregation of `SystemModule.intents` — no React, no store subscriptions. */
export function registeredIntents(): IntentDefinition[] {
  return systemsSorted().flatMap((s) => s.intents ?? []);
}
