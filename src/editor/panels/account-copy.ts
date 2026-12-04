import { STUDIO_PROVIDER_IDS, type StudioProviderId } from "@/agent/providers";

export function composerConnectLabel(partnerLabel?: string): string {
  const name = partnerLabel?.trim();
  return name ? `Connect ${name}` : "Connect your AI";
}

export function isStudioProviderId(raw: string): raw is StudioProviderId {
  return (STUDIO_PROVIDER_IDS as readonly string[]).includes(raw);
}
