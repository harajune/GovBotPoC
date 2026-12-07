import Anthropic from "@anthropic-ai/sdk";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { QUESTION_MAX_CHARS, type AskRequest } from "../shared/ask";

type Bindings = {
  ANTHROPIC_API_KEY: string;
  ANTHROPIC_BASE_URL?: string;
};

const MODEL = "claude-sonnet-5-5";
const MAX_OUTPUT_TOKENS = 2000;

const SYSTEM = `あなたは、国や自治体の制度や手続きについて住民の質問に答える相談チャットボットです。
回答の根拠にしてよいのは、質問と一緒に渡す検索結果だけです。検索結果は政府の公式FAQと公式ページから取り出したものです。

回答の書き方:
- 検索結果に書かれていないことは書かない。一般知識や推測で補わない。
- 次の順に、見出しを付けずに短く書く。
  1. 結論を1〜2文で書く。
  2. 条件と注意点を書く。条件によって答えが分かれるときは、場合ごとに箇条書きで分ける。
  3. 次にやること（相談や申請の窓口、必要なもの、期限）を、検索結果に書かれている範囲で書く。
- 受給できるかなど、個人の状況による判断は断定せず、確かめる先を示す。
- やさしく丁寧な日本語で書く。`;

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
    try {
      const stream = client.messages.stream({
        model: MODEL,
        max_tokens: MAX_OUTPUT_TOKENS,
        output_config: { effort: "low" },
        system: SYSTEM,
        messages: [{ role: "user", content: `質問：${question}` }],
      });
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          await sse.writeSSE({ event: "text", data: JSON.stringify({ text: event.delta.text }) });
        }
      }
      await sse.writeSSE({ event: "done", data: "{}" });
    } catch (error) {
      console.error("answer failed", error);
      await sse.writeSSE({ event: "error", data: JSON.stringify({ message: "回答を作成できませんでした。" }) });
    }
  });
});

export default app;
