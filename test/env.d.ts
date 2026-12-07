declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    ANTHROPIC_API_KEY: string;
    TURNSTILE_SECRET_KEY: string;
    SESSION_SECRET: string;
    USAGE: DurableObjectNamespace<import("../src/worker/usage").UsageMeter>;
    DAILY_BUDGET_JPY: number;
    SESSION_DAILY_LIMIT: number;
    USD_JPY: number;
    ACCESS_ISSUER: string;
    ACCESS_AUD: string;
  }
}
