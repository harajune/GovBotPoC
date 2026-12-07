import Anthropic from "@anthropic-ai/sdk";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { QUESTION_MAX_CHARS, type AskEvent, type AskRequest } from "../shared/ask";
import { answer } from "./answer";
import { search, type SearchBindings } from "./search";

type Bindings = SearchBindings & {
  ANTHROPIC_API_KEY: string;
  ANTHROPIC_BASE_URL?: string;
};

const app = new Hono<{ Bindings: Bindings }>();

app.use("/api/*", secureHeaders());

app.post("/api/ask", async (c) => {
  const body = await c.req.json<Partial<AskRequest>>().catch(() => ({}) as Partial<AskRequest>);
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question || question.length > QUESTION_MAX_CHARS) {
    return c.json({ error: `質問は1〜${QUESTION_MAX_CHARS}文字で入力してください。` }, 400);
  }

  const client = new Anthropic({ apiKey: c.env.ANTHROPIC_API_KEY, baseURL: c.env.ANTHROPIC_BASE_URL });

  return streamSSE(c, async (sse) => {
    const send = (e: AskEvent) => sse.writeSSE({ event: e.event, data: JSON.stringify(e.data) });

    let result;
    try {
      result = await search(c.env, question);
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
    try {
      await answer(client, question, result, send);
    } catch (error) {
      console.error("answer failed", error);
      await send({ event: "fallback", data: { reason: "error" } });
      await send({ event: "done", data: { sources: [] } });
    }
  });
});

export default app;
