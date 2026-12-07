// e2e テストで Claude API の代わりに応答するサーバー。質問の内容で応答を変える。
// 「エラー」→ 500、「犬」→ cannot_answer、「HTML」→ HTML を含む回答、AMBIGUOUS → ask_clarification、
// 会話の履歴がある → 直前の質問に続けて答える回答、それ以外 → 引用付きの回答。
import { createServer } from "node:http";
import { anthropicStreamEvents, type Block } from "../test/anthropic-sse.ts";
import { AMBIGUOUS, ANSWER, CLARIFY, HTML_ANSWER } from "./fixtures.ts";

const CHUNK_DELAY_MS = 400;
const port = Number(process.argv[2]);

type Message = { role: string; content: string | { type: string; source?: string }[] };

function blocksFor(body: string): Block[] {
  const { messages } = JSON.parse(body) as { messages: Message[] };
  const sources = (messages.at(-1)!.content as { type: string; source?: string }[]).filter((c) => c.type === "search_result").map((c) => c.source!);
  if (body.includes("犬")) return [{ type: "tool_use", name: "cannot_answer", input: { reason: "答えがない" } }];
  if (body.includes("HTML")) return [{ type: "text", text: [HTML_ANSWER] }];
  if (body.includes(AMBIGUOUS)) return [{ type: "tool_use", name: "ask_clarification", input: CLARIFY }];
  if (messages.length > 1) return [{ type: "text", text: [`「${messages.at(-3)!.content}」に続けて答えます。`] }];
  return [
    { type: "text", text: ANSWER[0], citations: [{ source: sources[0], cited_text: "妊娠したら、お住まいの市区町村に妊娠の届出をしてください。" }] },
    { type: "text", text: ANSWER[1] },
    { type: "text", text: ANSWER[2], citations: [{ source: sources.find((s) => s.startsWith("page:"))!, cited_text: "届出をすると、母子健康手帳が交付されます。" }] },
  ];
}

createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  if (body.includes("エラー")) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "mock error" } }));
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of anthropicStreamEvents(blocksFor(body))) {
    res.write(event);
    await new Promise((r) => setTimeout(r, CHUNK_DELAY_MS));
  }
  res.end();
}).listen(port, "127.0.0.1");
