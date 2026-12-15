import type { NextConfig } from "next";

const config: NextConfig = {
  // Read from disk at run time, so a deployed build must include them.
  outputFileTracingIncludes: {
    "/api/**": [
      "./data/**", "./evaluation/recordings.json",
      // The search model's library picks this file by the server's system, which the build cannot see. Vercel runs Linux.
      "./node_modules/onnxruntime-node/bin/napi-v6/linux/x64/**",
      // The library loads the package by name at runtime, so the build cannot see it either.
      "./node_modules/onnxruntime-node/package.json", "./node_modules/onnxruntime-node/dist/**", "./node_modules/onnxruntime-common/**",
    ],
  },
  // Otherwise `next dev` writes an AGENTS.md into the project.
  agentRules: false,
  experimental: { agentUpgrade: false },
};
export default config;
