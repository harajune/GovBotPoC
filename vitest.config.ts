import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: { provider: "istanbul", include: ["src/**", "scripts/**"], exclude: ["**/*.test.ts", "**/*.csv"], reporter: ["text-summary", "text"] },
    projects: [
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            remoteBindings: false,
            miniflare: {
              bindings: {
                ANTHROPIC_API_KEY: "test-key",
                TURNSTILE_SECRET_KEY: "test-turnstile-secret",
                SESSION_SECRET: "test-session-secret",
                TEST_MIGRATIONS: await readD1Migrations("./migrations"),
              },
            },
          }),
        ],
        test: { name: "worker", include: ["src/**/*.test.ts"], setupFiles: ["./test/apply-migrations.ts"] },
      },
      { test: { name: "scripts", include: ["scripts/**/*.test.ts"], environment: "node" } },
    ],
  },
});
