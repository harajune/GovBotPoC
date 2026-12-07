import Anthropic from "@anthropic-ai/sdk";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import type { BetaUsage } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import {
  HISTORY_ANSWER_MAX_CHARS,
  HISTORY_MAX_TURNS,
  INTERACTION_ID_HEADER,
  QUESTION_MAX_CHARS,
  type ApiError,
  type AskEvent,
  type AskRequest,
  type FeedbackRequest,
  type Turn,
} from "../shared/ask";
import { answer, costUsd, maxCostUsd } from "./answer";
import { InteractionRecord, saveFeedback } from "./interactions";
import { admin } from "./admin";
import type { AccessBindings } from "./access";
import { search, type SearchBindings } from "./search";
import { issueSession, readSession, verifyTurnstile, type SessionBindings } from "./session";
import { meterOf, type UsageMeter } from "./usage";

export { UsageMeter } from "./usage";

type Bindings = SearchBindings &
  SessionBindings &
  AccessBindings & {
    ANTHROPIC_API_KEY: string;
    ANTHROPIC_BASE_URL?: string;
    USAGE: DurableObjectNamespace<UsageMeter>;
    SESSION_RATE_LIMITER: RateLimit;
    IP_RATE_LIMITER: RateLimit;
    DAILY_BUDGET_JPY: number;
    SESSION_DAILY_LIMIT: number;
    USD_JPY: number;
  };

const app = new Hono<{ Bindings: Bindings }>();

const failure = (error: ApiError) => ({ error });

const isText = (value: unknown, maxChars: number): value is string => typeof value === "string" && value.trim() !== "" && value.length <= maxChars;

// 会話の履歴を確かめる。省いたときは空とし、往復数や長さが上限を超えるか、空の質問や回答があれば null を返す。
function historyOf(value: unknown): Turn[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > HISTORY_MAX_TURNS) return null;
  const turns = value.map((turn: Partial<Turn> | null) => ({ question: turn?.question, answer: turn?.answer }));
  return turns.every((turn) => isText(turn.question, QUESTION_MAX_CHARS) && isText(turn.answer, HISTORY_ANSWER_MAX_CHARS)) ? (turns as Turn[]) : null;
}

app.use("/api/*", secureHeaders());

// POST の要求は、自サイトの画面から送られたものだけを受け付ける。
app.use("/api/*", async (c, next) => {
  if (c.req.method === "POST" && c.req.header("origin") !== new URL(c.req.url).origin) return c.json(failure("forbidden"), 403);
  await next();
});

app.post("/api/session", async (c) => {
  const body = await c.req.json<{ token?: unknown }>().catch(() => ({}) as { token?: unknown });
  if (typeof body.token !== "string" || !(await verifyTurnstile(c, body.token))) {
    await meterOf(c.env).reject("turnstile");
    return c.json(failure("turnstile"), 403);
  }
  await issueSession(c);
  return c.body(null, 204);
});

app.post("/api/ask", async (c) => {
  const sessionId = await readSession(c);
  if (!sessionId) return c.json(failure("session"), 401);

  const limits = await Promise.all([
    c.env.SESSION_RATE_LIMITER.limit({ key: sessionId }),
    c.env.IP_RATE_LIMITER.limit({ key: c.req.header("cf-connecting-ip") ?? "" }),
  ]);
  if (limits.some((l) => !l.success)) {
    await meterOf(c.env).reject("rate_limit");
    return c.json(failure("rate_limit"), 429);
  }

  const body = await c.req.json<Partial<AskRequest>>().catch(() => ({}) as Partial<AskRequest>);
  const question = typeof body.question === "string" ? body.question.trim() : "";
  const history = historyOf(body.history);
  if (!question || question.length > QUESTION_MAX_CHARS || !history) return c.json(failure("invalid"), 400);

  const meter = meterOf(c.env);
  if (!(await meter.countQuestion(sessionId, c.env.SESSION_DAILY_LIMIT))) return c.json(failure("daily_limit"), 429);

  const client = new Anthropic({ apiKey: c.env.ANTHROPIC_API_KEY, baseURL: c.env.ANTHROPIC_BASE_URL });
  const record = new InteractionRecord();
  c.header(INTERACTION_ID_HEADER, record.id);

  return streamSSE(c, async (sse) => {
    const send = (e: AskEvent) => {
      record.observe(e);
      return sse.writeSSE({ event: e.event, data: JSON.stringify(e.data) });
    };

    try {
      let result;
      try {
        result = await search(c.env, question, history.map((turn) => turn.question));
      } catch (error) {
        console.error("search failed", error);
        await send({ event: "error", data: { message: "回答を作成できませんでした。" } });
        return;
      }
      if (!result) {
        await send({ event: "no_answer", data: { reason: "no_match" } });
        await send({ event: "done", data: { sources: [] } });
        return;
      }

      await send({ event: "meta", data: { category: result.category, relatedFaqs: result.relatedFaqs } });

      const reservedJpy = maxCostUsd(question, history, result) * c.env.USD_JPY;
      const reservation = await meter.reserve(reservedJpy, c.env.DAILY_BUDGET_JPY);
      if (!reservation) {
        await send({ event: "fallback", data: { reason: "budget" } });
        await send({ event: "done", data: { sources: [] } });
        return;
      }
      let used: BetaUsage | null = null;
      // 生成AIがエラーを返したときは、予約した額を使ったとみなす。
      let spentJpy = reservedJpy;
      try {
        used = await answer(client, question, history, result, send);
        spentJpy = costUsd(used) * c.env.USD_JPY;
      } catch (error) {
        console.error("answer failed", error);
        await send({ event: "fallback", data: { reason: "error" } });
        await send({ event: "done", data: { sources: [] } });
      } finally {
        await meter.settle(reservation, spentJpy);
        record.charge(used, spentJpy);
      }
    } finally {
      await record.save(c.env.DB, sessionId, question);
    }
  });
});

app.post("/api/feedback", async (c) => {
  const sessionId = await readSession(c);
  if (!sessionId) return c.json(failure("session"), 401);

  const body = await c.req.json<Partial<FeedbackRequest>>().catch(() => ({}) as Partial<FeedbackRequest>);
  if (typeof body.interactionId !== "string" || typeof body.resolved !== "boolean") return c.json(failure("invalid"), 400);

  if (!(await saveFeedback(c.env.DB, sessionId, body.interactionId, body.resolved))) return c.json(failure("not_found"), 404);
  return c.body(null, 204);
});

app.route("/api/admin", admin);

export default app;
