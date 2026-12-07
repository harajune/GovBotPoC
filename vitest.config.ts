import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: { bindings: { ANTHROPIC_API_KEY: "test-key" } },
    }),
  ],
  test: {
    include: ["src/**/*.test.ts"],
    coverage: { provider: "istanbul", include: ["src/**"], exclude: ["src/**/*.test.ts"], reporter: ["text-summary", "text"] },
  },
});
