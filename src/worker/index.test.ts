import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anthropicStreamEvents, type Block } from "../../test/anthropic-sse";
import { seed } from "../../test/search-fixtures";
import { parseSSE, sseResponse } from "../../test/sse";
import app from "./index";

type Match = { id: string; score: number };

function bindings(matches: Match[]) {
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
  };
}

function ask(body: unknown, matches: Match[] = [{ id: "faq:A-1#0", score: 0.8 }], b: object = bindings(matches)) {
  return app.request("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, b);
}

function mockClaude(response: () => Response) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => response());
}

function claudeAnswers(blocks: Block[]) {
  return mockClaude(() => sseResponse(anthropicStreamEvents(blocks)));
}

async function sentToClaude(fetch: ReturnType<typeof mockClaude>) {
  const request = new Request(...(fetch.mock.calls[0] as [RequestInfo, RequestInit]));
  return (await request.json()) as {
    model: string;
    messages: { content: { type: string; source?: string; title?: string; text?: string; content?: { text: string }[]; citations?: { enabled: boolean } }[] }[];
  };
}

const eventsOf = async (res: Response) => parseSSE(await res.text());
const names = async (res: Response) => (await eventsOf(res)).map((e) => e.event);

// 子育ての FAQ 12件とページ 6件を、類似度の高い順に交互に並べる。
const manyMatches: Match[] = Array.from({ length: 12 }, (_, i) => [
  { id: `faq:A-${i + 1}#0`, score: 0.9 - i * 0.02 },
  ...(i < 6 ? [{ id: `page:p${i + 1}#0`, score: 0.89 - i * 0.02 }] : []),
]).flat();

beforeEach(() => seed(env.DB));
afterEach(() => vi.restoreAllMocks());

describe("POST /api/ask", () => {
  it("回答の文を届いた順に text で返し、最後に done を返す", async () => {
    claudeAnswers([{ type: "text", text: ["妊娠したら、", "届出をしてください。"] }]);

    const res = await ask({ question: "妊娠したらどんな手続をする？" });

    expect(res.status).toBe(200);
    const events = (await eventsOf(res)).filter((e) => e.event !== "meta");
    expect(events).toEqual([
      { event: "text", data: { text: "妊娠したら、" } },
      { event: "text", data: { text: "届出をしてください。" } },
      { event: "done", data: { sources: [] } },
    ]);
  });

  it("最も近い FAQ の類似度が 0.50 未満なら、Claude を呼ばずに回答できないことを返す", async () => {
    const fetch = claudeAnswers([{ type: "text", text: ["回答"] }]);

    const res = await ask({ question: "近所のおいしいラーメン屋を教えて" }, [{ id: "faq:A-1#0", score: 0.499 }]);

    expect(await eventsOf(res)).toEqual([
      { event: "no_answer", data: { reason: "no_match" } },
      { event: "done", data: { sources: [] } },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("しきい値は、Vectorize の近似の類似度ではなく正確な類似度で判定する", async () => {
    const fetch = claudeAnswers([{ type: "text", text: ["回答"] }]);
    // Vectorize は returnValues を付けたときだけ正確な類似度を返し、付けなければ近似の値を返す。
    const exact = bindings([{ id: "faq:A-1#0", score: 0.55 }]);
    const vectorize = {
      query: async (vector: number[], options: { topK: number; returnValues?: boolean; filter?: { kind?: string } }) => {
        const result = await exact.VECTORIZE.query(vector, options);
        return options.returnValues ? result : { ...result, matches: result.matches.map((m) => ({ ...m, score: m.score - 0.1 })) };
      },
    };

    await (await ask({ question: "両親の介護に備えて何をしておけばいい？" }, [], { ...exact, VECTORIZE: vectorize })).text();

    expect(fetch).toHaveBeenCalled();
  });

  it("ページの区切りの類似度が高くても、最も近い FAQ が 0.50 未満なら回答できないことを返す", async () => {
    const fetch = claudeAnswers([{ type: "text", text: ["回答"] }]);

    const res = await ask({ question: "今日の天気は？" }, [
      { id: "page:p1#0", score: 0.9 },
      { id: "faq:A-1#0", score: 0.499 },
    ]);

    expect((await eventsOf(res))[0]).toEqual({ event: "no_answer", data: { reason: "no_match" } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("ページの区切りは、類似度が 0.63 以上のものだけを Claude に渡す", async () => {
    const fetch = claudeAnswers([{ type: "text", text: ["回答"] }]);

    await (
      await ask({ question: "両親の介護に備えて何をしておけばいい？" }, [
        { id: "faq:A-1#0", score: 0.57 },
        { id: "page:p1#0", score: 0.63 },
        { id: "page:p2#0", score: 0.629 },
      ])
    ).text();

    const sources = (await sentToClaude(fetch)).messages[0].content.map((c) => c.source);
    expect(sources).toContain("page:p1");
    expect(sources).not.toContain("page:p2");
  });

  it("類似度の高いページの区切りが多くても、FAQ を押し出さずに渡し、関連する FAQ を返す", async () => {
    const fetch = claudeAnswers([{ type: "text", text: ["回答"] }]);
    const pageChunks = Array.from({ length: 30 }, (_, i) => ({ id: `page:p1#${i + 1}`, score: 0.95 }));
    await env.DB.batch(pageChunks.map((c) => env.DB.prepare("INSERT INTO chunks VALUES (?, 'page:p1', 'ページの本文です。')").bind(c.id)));
    const faqs = manyMatches.filter((m) => m.id.startsWith("faq:"));

    const res = await ask({ question: "妊娠したらどんな手続をする？" }, [...pageChunks, ...faqs]);

    const meta = (await eventsOf(res)).find((e) => e.event === "meta");
    expect((meta?.data as { relatedFaqs: unknown[] }).relatedFaqs).toHaveLength(10);
    const content = (await sentToClaude(fetch)).messages[0].content;
    expect(content.filter((c) => c.source?.startsWith("faq:"))).toHaveLength(5);
    expect(content.filter((c) => c.source?.startsWith("page:"))).toHaveLength(5);
  });

  it("最も近い FAQ の類似度が 0.50 なら、Claude に回答させる", async () => {
    const fetch = claudeAnswers([{ type: "text", text: ["回答"] }]);

    await (await ask({ question: "育休中の給料について知りたい" }, [{ id: "faq:A-1#0", score: 0.5 }])).text();

    expect(fetch).toHaveBeenCalledOnce();
  });

  it("質問と、検索で見つかった FAQ 5件とページの区切り5件までを、引用を有効にして Claude Sonnet 5.5 に渡す", async () => {
    const fetch = claudeAnswers([{ type: "text", text: ["回答"] }]);

    await (await ask({ question: "妊娠したらどんな手続をする？" }, manyMatches)).text();

    const sent = await sentToClaude(fetch);
    expect(sent.model).toBe("claude-sonnet-5-5");
    const content = sent.messages[0].content;
    const results = content.filter((c) => c.type === "search_result");
    expect(results.map((r) => r.source)).toEqual(["faq:A-1", "faq:A-2", "faq:A-3", "faq:A-4", "faq:A-5", "page:p1", "page:p2", "page:p3", "page:p4", "page:p5"]);
    expect(results.every((r) => r.citations?.enabled)).toBe(true);
    expect(results[0].title).toContain("更新日：2026-12-02");
    expect(results[0].content?.map((c) => c.text)).toEqual(["問い：子育ての問い1", "子育ての回答1です。", "詳しくはこちら（https://www.cfa.go.jp/a1）"]);
    expect(content.at(-1)?.text).toContain("妊娠したらどんな手続をする？");
  });

  it("分野を FAQ の類似度で重みづけした多数決で決め、関連する FAQ を類似度の順に10件まで返す", async () => {
    claudeAnswers([{ type: "text", text: ["回答"] }]);
    const matches = [{ id: "faq:M-1#0", score: 0.95 }, ...manyMatches];

    const [meta] = await eventsOf(await ask({ question: "妊娠したらどんな手続をする？" }, matches));

    const data = meta.data as { category: string; relatedFaqs: { id: string; question: string; department: string }[] };
    expect(meta.event).toBe("meta");
    expect(data.category).toBe("子育て");
    expect(data.relatedFaqs.map((f) => f.id)).toEqual(["M-1", "A-1", "A-2", "A-3", "A-4", "A-5", "A-6", "A-7", "A-8", "A-9"]);
    expect(data.relatedFaqs[1]).toMatchObject({ question: "子育ての問い1", department: "母子保健課" });
  });

  it("分野の多数決は件数ではなく類似度の合計で決める", async () => {
    claudeAnswers([{ type: "text", text: ["回答"] }]);
    const matches = [
      { id: "faq:M-1#0", score: 0.9 },
      { id: "faq:M-2#0", score: 0.9 },
      { id: "faq:A-1#0", score: 0.55 },
      { id: "faq:A-2#0", score: 0.55 },
      { id: "faq:A-3#0", score: 0.55 },
    ];

    const [meta] = await eventsOf(await ask({ question: "地震に備えたい" }, matches));

    expect((meta.data as { category: string }).category).toBe("防災・災害対応");
  });

  it("引用を citation で返し、引用した出典を初めて引用した順に出典カードとして返す", async () => {
    claudeAnswers([
      { type: "text", text: ["届出をします。"], citations: [{ source: "page:p2", cited_text: "ページの本文です。" }] },
      { type: "text", text: ["母子健康手帳が交付されます。"], citations: [{ source: "faq:A-1", cited_text: "子育ての回答1です。" }, { source: "page:p2", cited_text: "ページの本文です。" }] },
    ]);

    const events = await eventsOf(await ask({ question: "妊娠したらどんな手続をする？" }, manyMatches));

    expect(events.filter((e) => e.event === "citation").map((e) => e.data)).toEqual([
      { sourceId: "page:p2", citedText: "ページの本文です。" },
      { sourceId: "faq:A-1", citedText: "子育ての回答1です。" },
      { sourceId: "page:p2", citedText: "ページの本文です。" },
    ]);
    const done = events.at(-1)!;
    expect(done.event).toBe("done");
    expect((done.data as { sources: object[] }).sources).toEqual([
      expect.objectContaining({ id: "page:p2", kind: "page", title: "子育てのページ2", url: "https://www.cfa.go.jp/p2", category: "子育て", ministry: "こども家庭庁", freshness: "check" }),
      expect.objectContaining({ id: "faq:A-1", kind: "faq", title: "子育ての問い1", department: "母子保健課", updatedOn: "2026-12-02", freshness: "fresh" }),
    ]);
  });

  it("出典カードには、更新日と分野の期間から決めた鮮度を付ける", async () => {
    claudeAnswers([
      {
        type: "text",
        text: ["回答"],
        citations: ["page:p1", "page:p3", "page:p4"].map((source) => ({ source, cited_text: "ページの本文です。" })),
      },
    ]);

    const events = await eventsOf(await ask({ question: "質問" }, manyMatches));

    const sources = (events.at(-1)!.data as { sources: { id: string; freshness: string; updatedOn: string | null }[] }).sources;
    expect(sources.map((s) => [s.id, s.freshness])).toEqual([
      ["page:p1", "fresh"],
      ["page:p3", "check"],
      ["page:p4", "stale"],
    ]);
    expect(sources[1].updatedOn).toBeNull();
  });

  it("cannot_answer を呼んだら、回答できないことを返す", async () => {
    claudeAnswers([{ type: "tool_use", name: "cannot_answer", input: { reason: "答えがない" } }]);

    const events = await eventsOf(await ask({ question: "飼い犬の登録はどこでする？" }));

    expect(events.slice(-2)).toEqual([
      { event: "no_answer", data: { reason: "model" } },
      { event: "done", data: { sources: [] } },
    ]);
  });

  it("ask_clarification を呼んだら、聞き返しの内容と選択肢を返す", async () => {
    claudeAnswers([{ type: "tool_use", name: "ask_clarification", input: { question: "どちらの保険ですか", options: ["国民健康保険", "健康保険"] } }]);

    const events = await eventsOf(await ask({ question: "保険のことを知りたい" }));

    expect(events.find((e) => e.event === "clarify")?.data).toEqual({ question: "どちらの保険ですか", options: ["国民健康保険", "健康保険"] });
  });

  it("Claude API がエラーを返したら、生成AIを使わない結果（関連する FAQ）を返す", async () => {
    mockClaude(() => Response.json({ type: "error", error: { type: "invalid_request_error", message: "bad" } }, { status: 400 }));

    const res = await ask({ question: "保険証をなくしました" });

    expect(await names(res)).toEqual(["meta", "fallback", "done"]);
  });

  it("検索に失敗したら、error を返す", async () => {
    const failing = { ...bindings([]), AI: { run: async () => Promise.reject(new Error("AI is down")) } };

    const res = await ask({ question: "保険証をなくしました" }, [], failing);

    expect(await eventsOf(res)).toEqual([{ event: "error", data: { message: "回答を作成できませんでした。" } }]);
  });

  it.each([
    ["空の質問", ""],
    ["空白だけの質問", "   "],
    ["501文字の質問", "あ".repeat(501)],
  ])("%sは 400 を返し、Claude を呼ばない", async (_, question) => {
    const fetch = claudeAnswers([{ type: "text", text: ["回答"] }]);

    const res = await ask({ question });

    expect(res.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("500文字の質問は受け付ける", async () => {
    claudeAnswers([{ type: "text", text: ["回答"] }]);

    const res = await ask({ question: "あ".repeat(500) });

    expect(res.status).toBe(200);
  });
});
