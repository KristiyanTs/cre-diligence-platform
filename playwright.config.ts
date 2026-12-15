import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 3217);

export default defineConfig({
  testDir: "tests/e2e",
  // Not *.test.ts or *.spec.ts, which Vitest would pick up.
  testMatch: "*.e2e.ts",
  use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${port}` },
  webServer: {
    command: `npm run build && npm run start -- --port ${port}`,
    url: `http://localhost:${port}/api/status`,
    timeout: 180_000,
    // Browser tests never call a paid model, even where a key is set.
    env: { ANSWER_MODE: "no_model" },
  },
});
