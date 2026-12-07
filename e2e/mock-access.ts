// e2e テストで Cloudflare Access の代わりをするサーバー。公開鍵（/cdn-cgi/access/certs）と、管理画面を開くためのトークン（/token）を返す。
import { createServer } from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const port = Number(process.argv[2]);
const ISSUER = `http://127.0.0.1:${port}`;
const AUDIENCE = "e2e-aud";
const KID = "e2e-key";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const certs = { keys: [{ ...(await exportJWK(publicKey)), kid: KID, alg: "RS256", use: "sig" }] };

createServer(async (req, res) => {
  if (req.url === "/cdn-cgi/access/certs") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(certs));
    return;
  }
  if (req.url === "/token") {
    const token = await new SignJWT({ email: "admin@example.com" }).setProtectedHeader({ alg: "RS256", kid: KID }).setIssuer(ISSUER).setAudience(AUDIENCE).setIssuedAt().setExpirationTime("1h").sign(privateKey);
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(token);
    return;
  }
  res.writeHead(404);
  res.end();
}).listen(port, "127.0.0.1");
