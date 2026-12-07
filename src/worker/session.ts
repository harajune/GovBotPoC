import type { Context } from "hono";
import { getSignedCookie, setSignedCookie } from "hono/cookie";
import { TERMS_VERSION } from "../shared/terms";

export type SessionBindings = { TURNSTILE_SECRET_KEY: string; SESSION_SECRET: string };
type SessionEnv = { Bindings: SessionBindings };

const COOKIE = "session";
const SESSION_TTL_SECONDS = 2 * 60 * 60;
const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const ACTION = "session";
// Turnstile のテスト用の秘密鍵（必ず成功する）。成功の応答のホスト名は example.com に決まっていて、action は付かない。
const TEST_SECRET = "1x0000000000000000000000000000000AA";
const LOCAL_HOSTS = ["localhost", "127.0.0.1"];

type Siteverify = { success: boolean; hostname?: string; action?: string };

// Turnstile のトークンを確かめる。成功し、自サイトで、セッションを得るための確認であることを求める。
export async function verifyTurnstile<E extends SessionEnv>(c: Context<E>, token: string): Promise<boolean> {
  const secret = c.env.TURNSTILE_SECRET_KEY;
  const res = await fetch(SITEVERIFY_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret, response: token, remoteip: c.req.header("cf-connecting-ip") }),
  });
  if (!res.ok) return false;
  const outcome = await res.json<Siteverify>();
  const { hostname } = new URL(c.req.url);
  // テスト用の秘密鍵は、手元で動かすときだけ受け付ける。
  const expected = secret === TEST_SECRET && LOCAL_HOSTS.includes(hostname) ? { hostname: "example.com", action: undefined } : { hostname, action: ACTION };
  return outcome.success && outcome.hostname === expected.hostname && outcome.action === expected.action;
}

// 署名付きの Cookie で、有効期限と同意した利用規約の版を持つセッションを発行する。サーバーには保存しない。
export async function issueSession<E extends SessionEnv>(c: Context<E>): Promise<void> {
  const value = [crypto.randomUUID(), Date.now() + SESSION_TTL_SECONDS * 1000, TERMS_VERSION].join(".");
  await setSignedCookie(c, COOKIE, value, c.env.SESSION_SECRET, { prefix: "host", httpOnly: true, sameSite: "Strict", maxAge: SESSION_TTL_SECONDS });
}

// 有効なセッションの ID を返す。ないとき、期限が切れたとき、利用規約の版が古いときは null を返す。
export async function readSession<E extends SessionEnv>(c: Context<E>): Promise<string | null> {
  const value = await getSignedCookie(c, c.env.SESSION_SECRET, COOKIE, "host");
  if (!value) return null;
  const [id, expiresAt, terms] = value.split(".");
  return Number(expiresAt) > Date.now() && terms === TERMS_VERSION ? id : null;
}
