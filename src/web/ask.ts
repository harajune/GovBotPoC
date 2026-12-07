import { EventSourceParserStream } from "eventsource-parser/stream";
import type { ApiError, AskEvent, AskRequest } from "../shared/ask";

// API が要求を断ったときの例外。reason は API が返した理由。
export class Refused extends Error {
  constructor(
    readonly reason: ApiError | null,
    message: string = reason ?? "refused",
  ) {
    super(message);
  }
}

// API から届いたイベントを順に onEvent に渡す。done で終わり、error か途中で切れたときは例外を投げる。
export async function ask(question: string, onEvent: (event: AskEvent) => void): Promise<void> {
  const res = await fetch("/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question } satisfies AskRequest),
  });
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as { error?: ApiError } | null;
    throw new Refused(body?.error ?? null, `HTTP ${res.status}`);
  }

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
