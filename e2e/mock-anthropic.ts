// e2e テストで Claude API の代わりに応答するサーバー。質問に「エラー」を含むとエラーを返す。
import { createServer } from "node:http";
import { anthropicStreamEvents } from "../test/anthropic-sse.ts";
import { ANSWER_CHUNKS } from "./fixtures.ts";

const CHUNK_DELAY_MS = 400;

const port = Number(process.argv[2]);

createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  if (body.includes("エラー")) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "mock error" } }));
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of anthropicStreamEvents(ANSWER_CHUNKS)) {
    res.write(event);
    await new Promise((r) => setTimeout(r, CHUNK_DELAY_MS));
  }
  res.end();
}).listen(port, "127.0.0.1");
