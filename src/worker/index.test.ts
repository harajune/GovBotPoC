import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { anthropicStreamEvents } from "../../test/anthropic-sse";
import { parseSSE, sseResponse } from "../../test/sse";
import app from "./index";

function ask(body: unknown) {
  return app.request("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, env);
}

function mockClaude(response: () => Response) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => response());
}

afterEach(() => vi.restoreAllMocks());

describe("POST /api/ask", () => {
  it("回答の文を届いた順に text で返し、最後に done を返す", async () => {
    mockClaude(() => sseResponse(anthropicStreamEvents(["育児休業中は、", "給付金を受け取れます。"])));

    const res = await ask({ question: "育休中の給料について知りたい" });

    expect(res.status).toBe(200);
    expect(parseSSE(await res.text())).toEqual([
      { event: "text", data: { text: "育児休業中は、" } },
      { event: "text", data: { text: "給付金を受け取れます。" } },
      { event: "done", data: {} },
    ]);
  });

  it("質問を Claude Sonnet 5.5 に送る", async () => {
    const fetch = mockClaude(() => sseResponse(anthropicStreamEvents(["回答"])));

    await (await ask({ question: "妊娠したらどんな手続をする？" })).text();

    const request = new Request(...(fetch.mock.calls[0] as [RequestInfo, RequestInit]));
    const sent = (await request.json()) as { model: string; messages: { content: string }[] };
    expect(sent.model).toBe("claude-sonnet-5-5");
    expect(JSON.stringify(sent.messages)).toContain("妊娠したらどんな手続をする？");
  });

  it("Claude API がエラーを返したら、error を返す", async () => {
    mockClaude(() => Response.json({ type: "error", error: { type: "invalid_request_error", message: "bad" } }, { status: 400 }));

    const res = await ask({ question: "保険証をなくしました" });

    expect(parseSSE(await res.text())).toEqual([{ event: "error", data: { message: "回答を作成できませんでした。" } }]);
  });

  it.each([
    ["空の質問", ""],
    ["空白だけの質問", "   "],
    ["501文字の質問", "あ".repeat(501)],
  ])("%sは 400 を返し、Claude を呼ばない", async (_, question) => {
    const fetch = mockClaude(() => sseResponse(anthropicStreamEvents(["回答"])));

    const res = await ask({ question });

    expect(res.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("500文字の質問は受け付ける", async () => {
    mockClaude(() => sseResponse(anthropicStreamEvents(["回答"])));

    const res = await ask({ question: "あ".repeat(500) });

    expect(res.status).toBe(200);
  });
});
