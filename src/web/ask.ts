import { EventSourceParserStream } from "eventsource-parser/stream";
import { INTERACTION_ID_HEADER, type ApiError, type AskEvent, type AskRequest, type FeedbackRequest } from "../shared/ask";

// API が要求を断ったときの例外。reason は API が返した理由。
export class Refused extends Error {
  constructor(
    readonly reason: ApiError | null,
    message: string = reason ?? "refused",
  ) {
    super(message);
  }
}

export async function refusalOf(res: Response): Promise<Refused> {
  const body = (await res.json().catch(() => null)) as { error?: ApiError } | null;
  return new Refused(body?.error ?? null, `HTTP ${res.status}`);
}

// API から届いたイベントを順に onEvent に渡し、記録した質問と回答の ID を返す。done で終わり、error か途中で切れたときは例外を投げる。
export async function ask(question: string, onEvent: (event: AskEvent) => void): Promise<string | null> {
  const res = await fetch("/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question } satisfies AskRequest),
  });
  if (!res.ok || !res.body) throw await refusalOf(res);

  const reader = res.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error("回答が途中で終わりました。");
    const event = { event: value.event, data: JSON.parse(value.data) } as AskEvent;
    if (event.event === "error") throw new Error(event.data.message);
    onEvent(event);
    if (event.event === "done") return res.headers.get(INTERACTION_ID_HEADER);
  }
}

// 回答で解決したかを送る。
export async function sendFeedback(interactionId: string, resolved: boolean): Promise<void> {
  const res = await fetch("/api/feedback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ interactionId, resolved } satisfies FeedbackRequest),
  });
  if (!res.ok) throw await refusalOf(res);
}
