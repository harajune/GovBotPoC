import { createRemoteJWKSet, jwtVerify } from "jose";

// ACCESS_ISSUER：Cloudflare Access のチームのドメイン（https://<チーム名>.cloudflareaccess.com）、ACCESS_AUD：アプリケーションの AUD タグ
export type AccessBindings = { ACCESS_ISSUER: string; ACCESS_AUD: string };

const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

// Cloudflare Access が付けたトークンを、Access の公開鍵で確かめる。Access の設定がないときは、すべて断る。
export async function verifyAccess(env: AccessBindings, token: string | undefined): Promise<boolean> {
  if (!env.ACCESS_ISSUER || !env.ACCESS_AUD || !token) return false;
  let keys = keySets.get(env.ACCESS_ISSUER);
  if (!keys) {
    keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", env.ACCESS_ISSUER));
    keySets.set(env.ACCESS_ISSUER, keys);
  }
  try {
    await jwtVerify(token, keys, { issuer: env.ACCESS_ISSUER, audience: env.ACCESS_AUD, algorithms: ["RS256"] });
    return true;
  } catch {
    return false;
  }
}
