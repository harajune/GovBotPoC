import { env } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import app from "./index";

const ORIGIN = "http://localhost";

it("利用規約の版が変わると、前の版で同意したセッションは使えなくなる", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ success: true, hostname: "localhost", action: "session" }));
  const session = await app.request(`${ORIGIN}/api/session`, { method: "POST", headers: { origin: ORIGIN }, body: JSON.stringify({ token: "token" }) }, env);
  const cookie = session.headers.get("set-cookie")!.split(";")[0];
  // 空の質問は、セッションを確かめた後に 400 で断られる。
  const askWith = (target: typeof app) => target.request("/api/ask", { method: "POST", headers: { origin: ORIGIN, cookie }, body: JSON.stringify({ question: "" }) }, env);
  expect((await askWith(app)).status).toBe(400);

  vi.doMock("../shared/terms", () => ({ TERMS_VERSION: "next" }));
  vi.resetModules();
  const { default: next } = await import("./index");

  expect((await askWith(next)).status).toBe(401);
});
