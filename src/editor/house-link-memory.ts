/**
 * A link to a house service of its own in this process, on the memory: what tests use (the studio never loads it, so the service and its model code stay out of the studio's first load).
 */
import { HouseService } from "@/service/house-service";
import { MemoryStorage } from "@/service/storage";
import { inProcessTransport } from "@/service/client";
import { ReconnectingLink } from "./house-link";

export function memoryHouseLink(service = new HouseService({ storage: new MemoryStorage(), host: "browser", saveDelayMs: 0 })): ReconnectingLink {
  return new ReconnectingLink(async () => inProcessTransport(service));
}
