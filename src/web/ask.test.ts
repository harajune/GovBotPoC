import { afterEach, describe, expect, it, vi } from "vitest";
import { sseResponse } from "../../test/sse";
import { ask } from "./ask";

const sse = (event: string, data: object) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function mockApi(response: Response) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
}

afterEach(() => vi.restoreAllMocks());

describe("ask", () => {
  it("回答の文を届いた順に渡し、done で終わる", async () => {
    mockApi(sseResponse([sse("text", { text: "結論です。" }), sse("text", { text: "注意点です。" }), sse("done", {})]));
    const texts: string[] = [];

    await ask("質問", (t) => texts.push(t));

    expect(texts).toEqual(["結論です。", "注意点です。"]);
  });

  it("質問を /api/ask に送る", async () => {
    const fetch = mockApi(sseResponse([sse("done", {})]));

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

  it("API がエラーの状態を返したら失敗する", async () => {
    mockApi(Response.json({ error: "質問は1〜500文字で入力してください。" }, { status: 400 }));

    await expect(ask("質問", () => {})).rejects.toThrow("HTTP 400");
  });
});
