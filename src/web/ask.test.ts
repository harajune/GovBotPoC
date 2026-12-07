import { afterEach, describe, expect, it, vi } from "vitest";
import type { AskEvent } from "../shared/ask";
import { sseResponse } from "../../test/sse";
import { ask, sendFeedback } from "./ask";

const sse = (event: string, data: object) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function mockApi(response: Response) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
}

afterEach(() => vi.restoreAllMocks());

describe("ask", () => {
  it("届いたイベントを順に渡し、done で終わる", async () => {
    mockApi(sseResponse([sse("meta", { category: "子育て", relatedFaqs: [] }), sse("text", { text: "結論です。" }), sse("done", { sources: [] })]));
    const events: AskEvent[] = [];

    await ask("質問", (e) => events.push(e));

    expect(events).toEqual([
      { event: "meta", data: { category: "子育て", relatedFaqs: [] } },
      { event: "text", data: { text: "結論です。" } },
      { event: "done", data: { sources: [] } },
    ]);
  });

  it("記録した質問と回答の ID を返す", async () => {
    mockApi(sseResponse([sse("done", { sources: [] })], { headers: { "content-type": "text/event-stream", "x-interaction-id": "i-1" } }));

    expect(await ask("質問", () => {})).toBe("i-1");
  });

  it("質問を /api/ask に送る", async () => {
    const fetch = mockApi(sseResponse([sse("done", { sources: [] })]));

    await ask("保険証をなくしました", () => {});

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/ask");
    expect(JSON.parse(init.body as string)).toEqual({ question: "保険証をなくしました" });
  });

  it("error を受け取ったら、そのメッセージで失敗する", async () => {
    mockApi(sseResponse([sse("text", { text: "途中" }), sse("error", { message: "回答を作成できませんでした。" })]));

    await expect(ask("質問", () => {})).rejects.toThrow("回答を作成できませんでした。");
  });

  it("done が届く前に終わったら失敗する", async () => {
    mockApi(sseResponse([sse("text", { text: "途中" })]));

    await expect(ask("質問", () => {})).rejects.toThrow("回答が途中で終わりました。");
  });

  it("API が断ったら、断った理由とともに失敗する", async () => {
    mockApi(Response.json({ error: "rate_limit" }, { status: 429 }));

    await expect(ask("質問", () => {})).rejects.toMatchObject({ reason: "rate_limit", message: "HTTP 429" });
  });
});

describe("sendFeedback", () => {
  it("回答の ID と、解決したかを /api/feedback に送る", async () => {
    const fetch = mockApi(new Response(null, { status: 204 }));

    await sendFeedback("i-1", false);

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/feedback");
    expect(JSON.parse(init.body as string)).toEqual({ interactionId: "i-1", resolved: false });
  });

  it("API が断ったら、断った理由とともに失敗する", async () => {
    mockApi(Response.json({ error: "session" }, { status: 401 }));

    await expect(sendFeedback("i-1", true)).rejects.toMatchObject({ reason: "session" });
  });
});
