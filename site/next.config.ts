import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // The studio's root AGENTS.md already covers this app.
  agentRules: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default nextConfig;
