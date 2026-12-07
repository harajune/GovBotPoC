import { defineConfig, devices } from "@playwright/test";

const MOCK_PORT = 8788;
// wrangler.jsonc の e2e の ACCESS_ISSUER と同じにする。
const ACCESS_PORT = 8789;
const STATE = "--persist-to .wrangler/e2e";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  expect: { timeout: 10_000 },
  use: { baseURL: "http://127.0.0.1:8787" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    { command: `node e2e/mock-anthropic.ts ${MOCK_PORT}`, port: MOCK_PORT },
    { command: `node e2e/mock-access.ts ${ACCESS_PORT}`, port: ACCESS_PORT },
    {
      // e2e の環境（CLOUDFLARE_ENV=e2e）でビルドした Worker を、Workers AI と Vectorize の代わりの Worker、手元の D1 と一緒に動かす。
      command: [
        `wrangler d1 migrations apply DB --local --env e2e ${STATE}`,
        `wrangler d1 execute DB --local --env e2e ${STATE} --yes --file e2e/fixtures.sql`,
        `wrangler dev -c dist/govbot_poc/wrangler.json -c e2e/mock-cloudflare/wrangler.jsonc ${STATE} --port 8787 --ip 127.0.0.1 --var ANTHROPIC_API_KEY:test-key --var ANTHROPIC_BASE_URL:http://127.0.0.1:${MOCK_PORT}`,
      ].join(" && "),
      url: "http://127.0.0.1:8787",
      timeout: 120_000,
    },
  ],
});
