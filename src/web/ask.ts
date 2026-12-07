import { EventSourceParserStream } from "eventsource-parser/stream";
import type { AskRequest } from "../shared/ask";

// 回答の文を受け取るたびに onText を呼ぶ。回答が最後まで届かなかったときは例外を投げる。
export async function ask(question: string, onText: (text: string) => void): Promise<void> {
  const res = await fetch("/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question } satisfies AskRequest),
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

  const reader = res.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error("回答が途中で終わりました。");
    if (value.event === "text") onText((JSON.parse(value.data) as { text: string }).text);
    if (value.event === "error") throw new Error((JSON.parse(value.data) as { message: string }).message);
    if (value.event === "done") return;
  }
}
