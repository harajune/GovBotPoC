import { EventSourceParserStream } from "eventsource-parser/stream";
import type { AskEvent, AskRequest } from "../shared/ask";

// API から届いたイベントを順に onEvent に渡す。done で終わり、error か途中で切れたときは例外を投げる。
export async function ask(question: string, onEvent: (event: AskEvent) => void): Promise<void> {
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
    const event = { event: value.event, data: JSON.parse(value.data) } as AskEvent;
    if (event.event === "error") throw new Error(event.data.message);
    onEvent(event);
    if (event.event === "done") return;
  }
}
