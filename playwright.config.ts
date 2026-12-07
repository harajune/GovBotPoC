import { defineConfig, devices } from "@playwright/test";

const MOCK_PORT = 8788;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  expect: { timeout: 10_000 },
  use: { baseURL: "http://127.0.0.1:8787" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    { command: `node e2e/mock-anthropic.ts ${MOCK_PORT}`, port: MOCK_PORT },
    {
      command: `wrangler dev --port 8787 --ip 127.0.0.1 --var ANTHROPIC_API_KEY:test-key --var ANTHROPIC_BASE_URL:http://127.0.0.1:${MOCK_PORT}`,
      url: "http://127.0.0.1:8787",
    },
  ],
});
