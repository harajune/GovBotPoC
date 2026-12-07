import { createParser, type EventSourceMessage } from "eventsource-parser";

export function parseSSE(text: string): { event?: string; data: unknown }[] {
  const events: EventSourceMessage[] = [];
  const parser = createParser({ onEvent: (e) => events.push(e) });
  parser.feed(text);
  return events.map((e) => ({ event: e.event, data: JSON.parse(e.data) }));
}

export function sseResponse(chunks: string[], init: ResponseInit = {}): Response {
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" }, ...init });
}
