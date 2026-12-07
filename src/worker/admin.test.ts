import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anthropicStreamEvents, type Block, type Usage } from "../../test/anthropic-sse";
import { sseResponse } from "../../test/sse";
import {
  ACCESS,
  accessToken,
  adminGet,
  bindings,
  claudeAnswers,
  cookieOf,
  limiter,
  mockClaude,
  ONE_MATCH,
  ORIGIN,
  otherKey,
  reset,
  startSession,
  VERIFIED,
  type Match,
} from "../../test/worker-app";
import type { InteractionItem, InteractionPage, Summary } from "../shared/admin";
import app from "./index";

const USD_JPY = 100;
const PHONE_QUESTION = "090-1234-5678 の者ですが、妊娠したらどんな手続をする？";

let cookie: string;

const env = (overrides: object = {}, matches: Match[] = ONE_MATCH) => bindings(matches, { ...ACCESS, USD_JPY, DAILY_BUDGET_JPY: 1000, ...overrides });

// 時刻を決め、その時刻にセッションを始める。
async function at(time: string) {
  vi.setSystemTime(new Date(time));
  cookie = cookieOf(await startSession());
}

async function ask(question: string, matches: Match[] = ONE_MATCH, overrides: object = {}) {
  const res = await app.request("/api/ask", { method: "POST", headers: { origin: ORIGIN, cookie, "content-type": "application/json" }, body: JSON.stringify({ question }) }, env(overrides, matches));
  await res.text();
  return res;
}

// Claude API が、ms ミリ秒たってから応答し始める。
function claudeAfter(ms: number, blocks: Block[], usage: Partial<Usage> = {}) {
  return mockClaude(() => {
    vi.setSystemTime(Date.now() + ms);
    return sseResponse(anthropicStreamEvents(blocks, usage));
  });
}

function feedback(body: object, c = cookie) {
  return app.request("/api/feedback", { method: "POST", headers: { origin: ORIGIN, cookie: c, "content-type": "application/json" }, body: JSON.stringify(body) }, env());
}

async function list(query = ""): Promise<InteractionPage> {
  const res = await adminGet(`/interactions${query}`, env(), await accessToken());
  expect(res.status).toBe(200);
  return res.json();
}

async function summary(query: string): Promise<Summary> {
  const res = await adminGet(`/summary${query}`, env(), await accessToken());
  expect(res.status).toBe(200);
  return res.json();
}

const idOf = (res: Response) => res.headers.get("x-interaction-id")!;

beforeEach(async () => {
  await reset();
  vi.useFakeTimers({ toFake: ["Date"] });
  await at("2026-12-05T10:00:00+09:00");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("管理用の API の認証", () => {
  it.each([
    ["トークンのない", () => Promise.resolve(null)],
    ["別の鍵で署名した", () => accessToken({ key: otherKey })],
    ["別のアプリケーションの", () => accessToken({ audience: "other-aud" })],
    ["別のチームの", () => accessToken({ issuer: "https://other.cloudflareaccess.com" })],
    ["期限の切れた", () => accessToken({ expiresAt: Math.floor(Date.now() / 1000) - 1 })],
  ])("%s要求には 403 を返す", async (_, token) => {
    for (const path of ["/summary", "/interactions"]) {
      const res = await adminGet(path, env(), await token());
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "forbidden" });
    }
  });

  it("Cloudflare Access の設定がないときは、正しいトークンでも 403 を返す", async () => {
    const token = await accessToken();

    expect((await adminGet("/summary", env({ ACCESS_AUD: "" }), token)).status).toBe(403);
    expect((await adminGet("/summary", env({ ACCESS_ISSUER: "" }), token)).status).toBe(403);
  });

  it("Cloudflare Access の正しいトークンなら応答する", async () => {
    expect((await adminGet("/summary", env(), await accessToken())).status).toBe(200);
  });
});

describe("質問と回答の記録", () => {
  it("質問と回答を、個人情報を伏せて、分野、引用した出典、トークン数、利用料、最初の文までの時間とともに記録する", async () => {
    claudeAfter(300, [{ type: "text", text: ["窓口は03-1234-5678です。"], citations: [{ source: "page:p4", cited_text: "ページの本文です。" }] }], {
      input_tokens: 100,
      cache_read_input_tokens: 2000,
      output_tokens: 500,
    });

    const res = await ask(PHONE_QUESTION, [...ONE_MATCH, { id: "page:p4#0", score: 0.7 }]);

    const { items } = await list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: idOf(res),
      createdAt: new Date("2026-12-05T10:00:00+09:00").getTime(),
      category: "子育て",
      question: "［電話番号］ の者ですが、妊娠したらどんな手続をする？",
      answer: "窓口は［電話番号］です。",
      outcome: "answered",
      cited: ["page:p4"],
      stale: true,
      inputTokens: 2100,
      outputTokens: 500,
      firstTextMs: 300,
      totalMs: 300,
      resolved: null,
    } satisfies Partial<InteractionItem>);
    // (100 × 2 + 2000 × 0.1 + 500 × 10) ÷ 100万ドル × 100円
    expect(items[0].costJpy).toBeCloseTo(0.54);
  });

  it.each([
    ["類似度が低く回答できなかった", { matches: [{ id: "faq:A-1#0", score: 0.4 }] }, { outcome: "no_answer", category: null, costJpy: 0 }],
    ["生成AIが答えられないと判断した", { blocks: [{ type: "tool_use", name: "cannot_answer", input: { reason: "答えがない" } }] }, { outcome: "no_answer", category: "子育て" }],
    [
      "聞き返した",
      { blocks: [{ type: "tool_use", name: "ask_clarification", input: { question: "どちらの保険ですか", options: ["国民健康保険", "健康保険"] } }] },
      { outcome: "clarified", answer: "\n\n聞き返し：どちらの保険ですか（国民健康保険／健康保険）" },
    ],
    ["利用料の上限で生成AIを使わなかった", { overrides: { DAILY_BUDGET_JPY: 0 } }, { outcome: "budget", costJpy: 0 }],
    ["検索に失敗した", { overrides: { AI: { run: () => Promise.reject(new Error("AI is down")) } } }, { outcome: "error", category: null }],
  ] as [string, { matches?: Match[]; blocks?: Block[]; overrides?: object }, Partial<InteractionItem>][])(
    "%sときは、その結果を記録する",
    async (_, { matches, blocks = [{ type: "text", text: ["回答"] }], overrides }, expected) => {
      claudeAnswers(blocks);

      await ask("保険のことを知りたい", matches, overrides);

      expect((await list()).items).toEqual([expect.objectContaining(expected)]);
    },
  );

  it("Claude API がエラーを返したときは、エラーとして、見積もった利用料とともに記録する", async () => {
    mockClaude(() => Response.json({ type: "error", error: { type: "invalid_request_error", message: "bad" } }, { status: 400 }));

    await ask("保険証をなくしました");

    const [item] = (await list()).items;
    expect(item.outcome).toBe("error");
    expect(item.costJpy).toBeGreaterThan(0);
  });

  it("自動アクセスとして断った要求は記録しない", async () => {
    claudeAnswers([{ type: "text", text: ["回答"] }]);

    await ask("保険証をなくしました", ONE_MATCH, { SESSION_RATE_LIMITER: limiter(0) });

    expect((await list()).items).toEqual([]);
  });
});

describe("POST /api/feedback", () => {
  it("回答に「解決した／しなかった」を記録し、送り直したら最後のものを残す", async () => {
    claudeAnswers([{ type: "text", text: ["回答"] }]);
    const id = idOf(await ask("保険証をなくしました"));

    expect((await feedback({ interactionId: id, resolved: true })).status).toBe(204);
    expect((await list()).items[0].resolved).toBe(true);
    expect((await feedback({ interactionId: id, resolved: false })).status).toBe(204);
    expect((await list()).items[0].resolved).toBe(false);
  });

  it("別のセッションの回答や、ない回答には 404 を返し、記録しない", async () => {
    claudeAnswers([{ type: "text", text: ["回答"] }]);
    const id = idOf(await ask("保険証をなくしました"));
    const other = cookieOf(await startSession());

    for (const res of [await feedback({ interactionId: id, resolved: true }, other), await feedback({ interactionId: "unknown", resolved: true })]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }
    expect((await list()).items[0].resolved).toBeNull();
  });

  it("セッションがなければ 401 を返す", async () => {
    expect((await feedback({ interactionId: "x", resolved: true }, "")).status).toBe(401);
  });

  it("JSON でない要求には 400 を返す", async () => {
    const res = await app.request("/api/feedback", { method: "POST", headers: { origin: ORIGIN, cookie, "content-type": "application/json" }, body: "{" }, env());

    expect(res.status).toBe(400);
  });

  it.each([
    ["ID がない", { resolved: true }],
    ["解決したかが真偽値でない", { interactionId: "x", resolved: "yes" }],
  ])("%s要求には 400 を返す", async (_, body) => {
    expect((await feedback(body)).status).toBe(400);
  });
});

describe("GET /api/admin/summary", () => {
  it("日本時間の日ごとに、KPI、利用料とトークン数、断った件数を返す", async () => {
    // 回答（古い出典を引用、解決した）、回答（解決しなかった）、回答不能、聞き返し
    claudeAfter(100, [{ type: "text", text: ["回答。"], citations: [{ source: "page:p4", cited_text: "ページの本文です。" }] }], { input_tokens: 100, output_tokens: 1000 });
    const first = idOf(await ask("質問1", [...ONE_MATCH, { id: "page:p4#0", score: 0.7 }]));
    claudeAfter(300, [{ type: "text", text: ["回答。"], citations: [{ source: "faq:A-1", cited_text: "子育ての回答1です。" }] }], { input_tokens: 200, output_tokens: 2000 });
    const second = idOf(await ask("質問2"));
    await ask("質問3", [{ id: "faq:A-1#0", score: 0.4 }]);
    claudeAfter(200, [{ type: "text", text: ["確認します。"] }, { type: "tool_use", name: "ask_clarification", input: { question: "どちらですか", options: ["A", "B"] } }], {
      input_tokens: 300,
      output_tokens: 3000,
    });
    await ask("質問4");
    await feedback({ interactionId: first, resolved: true });
    await feedback({ interactionId: second, resolved: false });
    // Turnstile、1分あたりの件数、1日の質問数で1件ずつ断る。
    await startSession(env(), { ...VERIFIED, success: false });
    await ask("質問5", ONE_MATCH, { SESSION_RATE_LIMITER: limiter(0) });
    await ask("質問6", ONE_MATCH, { SESSION_DAILY_LIMIT: 0 });

    const result = await summary("?from=2026-12-05&to=2026-12-06");

    expect(result.days).toHaveLength(2);
    const [day, nextDay] = result.days;
    expect(day).toMatchObject({
      day: "2026-12-05",
      interactions: 4,
      feedback: 2,
      resolutionRate: 0.5,
      noAnswerRate: 0.25,
      inputTokens: 600,
      outputTokens: 6000,
      firstTextMs: { p50: 200, p90: 300 },
      staleRate: 1 / 3,
      rejected: { turnstile: 1, rate_limit: 1, daily_limit: 1 },
    });
    // 1.02円 + 2.04円 + 3.06円を、回答と聞き返しの3件で割る。
    expect(day.costJpy).toBeCloseTo(6.12);
    expect(day.costPerAnswerJpy).toBeCloseTo(2.04);
    expect(nextDay).toEqual({
      day: "2026-12-06",
      interactions: 0,
      feedback: 0,
      resolutionRate: null,
      noAnswerRate: null,
      costJpy: 0,
      costPerAnswerJpy: null,
      inputTokens: 0,
      outputTokens: 0,
      firstTextMs: { p50: null, p90: null },
      staleRate: null,
      rejected: { turnstile: 0, rate_limit: 0, daily_limit: 0 },
    });
    expect(result.today.day).toBe("2026-12-05");
    expect(result.today.spentJpy).toBeCloseTo(6.12);
    expect(result.today).toMatchObject({ reservedJpy: 0, budgetJpy: 1000 });
  });

  it("日本時間の0時で日を分ける", async () => {
    claudeAnswers([{ type: "text", text: ["回答"] }]);
    await at("2026-12-04T23:59:59.999+09:00");
    await ask("前の日の質問");
    await at("2026-12-05T00:00:00+09:00");
    await ask("次の日の質問");

    const { days } = await summary("?from=2026-12-04&to=2026-12-05");

    expect(days.map((d) => [d.day, d.interactions])).toEqual([
      ["2026-12-04", 1],
      ["2026-12-05", 1],
    ]);
  });

  it("分野ごとの質問件数を、多い順に返す", async () => {
    claudeAnswers([{ type: "text", text: ["回答"] }]);
    await ask("子育ての質問1");
    await ask("子育ての質問2");
    await ask("防災の質問", [{ id: "faq:M-1#0", score: 0.8 }]);

    const { categories } = await summary("?from=2026-12-05&to=2026-12-05");

    expect(categories).toEqual([
      { category: "子育て", count: 2 },
      { category: "防災・災害対応", count: 1 },
    ]);
  });

  it("期間を省くと、今日までの7日間を返す", async () => {
    const { from, to, days } = await summary("");

    expect([from, to, days.length]).toEqual(["2026-11-29", "2026-12-05", 7]);
  });

  it.each([
    ["始まりが終わりより後", "?from=2026-12-06&to=2026-12-05"],
    ["32日間", "?from=2026-11-01&to=2026-12-02"],
    ["ない日付", "?from=2026-02-30&to=2026-03-01"],
    ["日付でない", "?from=yesterday"],
  ])("期間の指定が正しくない（%s）ときは 400 を返す", async (_, query) => {
    expect((await adminGet(`/summary${query}`, env(), await accessToken())).status).toBe(400);
  });
});

describe("GET /api/admin/interactions", () => {
  it("結果、分野、フィードバック、キーワードで絞り込む", async () => {
    claudeAnswers([{ type: "text", text: ["母子健康手帳を受け取ります。"] }]);
    const later = () => vi.setSystemTime(Date.now() + 1000);
    const answered = idOf(await ask("妊娠したらどうする？"));
    later();
    const unresolved = idOf(await ask("地震に備えたい", [{ id: "faq:M-1#0", score: 0.8 }]));
    later();
    const noAnswer = idOf(await ask("ラーメン屋を教えて（100%おいしい店）", [{ id: "faq:A-1#0", score: 0.4 }]));
    await feedback({ interactionId: answered, resolved: true });
    await feedback({ interactionId: unresolved, resolved: false });
    const ids = async (query: string) => (await list(query)).items.map((i) => i.id);

    expect(await ids("?outcome=no_answer")).toEqual([noAnswer]);
    expect(await ids(`?category=${encodeURIComponent("防災・災害対応")}`)).toEqual([unresolved]);
    expect(await ids("?feedback=resolved")).toEqual([answered]);
    expect(await ids("?feedback=unresolved")).toEqual([unresolved]);
    expect(await ids("?feedback=none")).toEqual([noAnswer]);
    expect(await ids(`?q=${encodeURIComponent("妊娠")}`)).toEqual([answered]);
    expect(await ids(`?q=${encodeURIComponent("母子健康手帳")}`)).toEqual([unresolved, answered]);
    expect(await ids(`?q=${encodeURIComponent("100%")}`)).toEqual([noAnswer]);
    expect(await ids(`?q=${encodeURIComponent("_")}`)).toEqual([]);
  });

  it("期間の外の記録は返さない", async () => {
    claudeAnswers([{ type: "text", text: ["回答"] }]);
    await ask("今日の質問");

    expect((await list("?from=2026-12-04&to=2026-12-04")).items).toEqual([]);
    expect((await list("?from=2026-12-05&to=2026-12-05")).items).toHaveLength(1);
  });

  it("新しい順に50件ずつ返し、次の50件を続けて読める", async () => {
    const overrides = { SESSION_DAILY_LIMIT: 100 };
    const created: string[] = [];
    for (let i = 0; i < 51; i++) {
      vi.setSystemTime(new Date("2026-12-05T10:00:00+09:00").getTime() + (i < 50 ? 0 : 1000));
      created.push(idOf(await ask(`質問${i}`, [{ id: "faq:A-1#0", score: 0.4 }], overrides)));
    }

    const first = await list();
    const second = await list(`?before=${first.next}`);

    expect(first.items).toHaveLength(50);
    expect(first.items[0].id).toBe(created[50]);
    expect(second.items).toHaveLength(1);
    expect(second.next).toBeNull();
    expect(new Set([...first.items, ...second.items].map((i) => i.id))).toEqual(new Set(created));
  });

  it.each([
    ["結果", "?outcome=unknown"],
    ["フィードバック", "?feedback=yes"],
    ["続きの位置", "?before=abc"],
    ["101文字のキーワード", `?q=${"あ".repeat(101)}`],
  ])("%sの指定が正しくないときは 400 を返す", async (_, query) => {
    expect((await adminGet(`/interactions${query}`, env(), await accessToken())).status).toBe(400);
  });
});
