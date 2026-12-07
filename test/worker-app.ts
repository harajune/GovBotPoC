// Worker のテストで使う、検索、セッション、Claude API の代わりと、要求を送る手順。
import { env, runInDurableObject } from "cloudflare:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { vi } from "vitest";
import app from "../src/worker/index";
import { meterOf } from "../src/worker/usage";
import { anthropicStreamEvents, type Block, type Usage } from "./anthropic-sse";
import { seed } from "./search-fixtures";
import { parseSSE, sseResponse } from "./sse";

export type Match = { id: string; score: number };
export type Siteverify = { success: boolean; hostname?: string; action?: string };

export const ORIGIN = "http://localhost";
export const VERIFIED: Siteverify = { success: true, hostname: "localhost", action: "session" };
export const ONE_MATCH: Match[] = [{ id: "faq:A-1#0", score: 0.8 }];

// レート制限の代わり。キーごとに、上限の回数までだけ通す。
export function limiter(limit = Infinity) {
  const counts = new Map<string, number>();
  return {
    limit: async ({ key }: { key: string }) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return { success: counts.get(key)! <= limit };
    },
  };
}

export function bindings(matches: Match[], overrides: object = {}) {
  return {
    ...env,
    AI: { run: async () => ({ shape: [1, 2], data: [[0.1, 0.2]] }) },
    VECTORIZE: {
      // Vectorize と同じく、種類で絞り込み、類似度の高い順に topK 件まで返す。
      query: async (_: number[], { topK, filter }: { topK: number; filter?: { kind?: string } }) => {
        const found = matches
          .filter((m) => !filter?.kind || m.id.startsWith(`${filter.kind}:`))
          .toSorted((a, b) => b.score - a.score)
          .slice(0, topK);
        return { count: found.length, matches: found };
      },
    },
    SESSION_RATE_LIMITER: limiter(),
    IP_RATE_LIMITER: limiter(),
    ...overrides,
  };
}

export const meter = () => meterOf(env);

export function postSession(b: object, headers: Record<string, string> = {}, url = `${ORIGIN}/api/session`) {
  return app.request(url, { method: "POST", headers: { origin: new URL(url).origin, "content-type": "application/json", ...headers }, body: JSON.stringify({ token: "token" }) }, b);
}

// Turnstile の確認の結果を決めて、セッションを始める。
export async function startSession(b: object = bindings([]), outcome: Siteverify = VERIFIED, url?: string) {
  const siteverify = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(outcome));
  const res = await postSession(b, {}, url);
  siteverify.mockRestore();
  return res;
}

export const cookieOf = (res: Response) => res.headers.get("set-cookie")?.split(";")[0] ?? "";

export async function statusOf(response: Response | Promise<Response>) {
  const res = await response;
  await res.text();
  return res.status;
}

// Claude API の代わりに応答する。Cloudflare Access の公開鍵の要求には、テスト用の公開鍵を返す。
export function mockClaude(response: () => Response) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => (isAccessCerts(input, init) ? Response.json(ACCESS_KEYS) : response()));
}

export function claudeAnswers(blocks: Block[], usage: Partial<Usage> = {}) {
  return mockClaude(() => sseResponse(anthropicStreamEvents(blocks, usage)));
}

export async function sentToClaude(fetch: ReturnType<typeof mockClaude>) {
  const request = new Request(...(fetch.mock.calls[0] as [RequestInfo, RequestInit]));
  return (await request.json()) as {
    model: string;
    messages: { content: { type: string; source?: string; title?: string; text?: string; content?: { text: string }[]; citations?: { enabled: boolean } }[] }[];
  };
}

export const eventsOf = async (res: Response) => parseSSE(await res.text());


// Durable Object の数と記録を空にし、検索の出典を入れ直す。
export async function reset() {
  await runInDurableObject(meter(), (_, state) => state.storage.deleteAll());
  await env.DB.batch([env.DB.prepare("DELETE FROM feedback"), env.DB.prepare("DELETE FROM interactions")]);
  await seed(env.DB);
}

export const ACCESS = { ACCESS_ISSUER: "https://govbot-test.cloudflareaccess.com", ACCESS_AUD: "test-aud" };
const KID = "test-key";
const accessKey = await generateKeyPair("RS256");
export const otherKey = (await generateKeyPair("RS256")).privateKey;
const ACCESS_KEYS = { keys: [{ ...(await exportJWK(accessKey.publicKey)), kid: KID, alg: "RS256", use: "sig" }] };

const isAccessCerts = (input: RequestInfo | URL, init?: RequestInit) => new Request(input, init).url === `${ACCESS.ACCESS_ISSUER}/cdn-cgi/access/certs`;

type TokenOptions = { issuer?: string; audience?: string; expiresAt?: number; key?: CryptoKey };

// Cloudflare Access が付けるものと同じ形のトークンを作る。
export function accessToken({ issuer = ACCESS.ACCESS_ISSUER, audience = ACCESS.ACCESS_AUD, expiresAt, key = accessKey.privateKey }: TokenOptions = {}) {
  return new SignJWT({ email: "admin@example.com" })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(expiresAt ?? Math.floor(Date.now() / 1000) + 3600)
    .sign(key);
}

// 管理用の API に要求を送る。fetch を差し替えていないときは、Access の公開鍵の要求にだけ答える。
export async function adminGet(path: string, b: object, token: string | null) {
  const headers: Record<string, string> = token ? { "cf-access-jwt-assertion": token } : {};
  if (vi.isMockFunction(globalThis.fetch)) return app.request(`/api/admin${path}`, { headers }, b);
  const keys = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => (isAccessCerts(input, init) ? Response.json(ACCESS_KEYS) : new Response(null, { status: 404 })));
  try {
    return await app.request(`/api/admin${path}`, { headers }, b);
  } finally {
    keys.mockRestore();
  }
}
