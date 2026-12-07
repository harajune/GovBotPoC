export const QUESTION_MAX_CHARS = 500;

export type AskRequest = { question: string };

// 回答の応答に付ける、記録した質問と回答の ID。フィードバックを送るときに使う。
export const INTERACTION_ID_HEADER = "x-interaction-id";

export type FeedbackRequest = { interactionId: string; resolved: boolean };

// API が要求を断ったときの理由。
export type ApiError = "forbidden" | "turnstile" | "session" | "rate_limit" | "invalid" | "daily_limit" | "not_found";

// 鮮度：fresh（🟢）、check（🟡 要確認）、stale（🔴 古い）
export type Freshness = "fresh" | "check" | "stale";

export type RelatedFaq = { id: string; category: string; question: string; answer: string; department: string };

export type SourceCard = {
  id: string;
  kind: "faq" | "page";
  title: string;
  url: string;
  category: string;
  ministry: string;
  department: string;
  updatedOn: string | null;
  fetchedOn: string | null;
  freshness: Freshness;
  // FAQ の回答の原文。ページは null。
  answer: string | null;
};

export type AskEvents = {
  meta: { category: string | null; relatedFaqs: RelatedFaq[] };
  text: { text: string };
  citation: { sourceId: string; citedText: string };
  clarify: { question: string; options: string[] };
  no_answer: { reason: "no_match" | "model" };
  // budget：その日のAPI利用料の上限に達した。
  fallback: { reason: "error" | "budget" };
  done: { sources: SourceCard[] };
  error: { message: string };
};

export type AskEvent = { [K in keyof AskEvents]: { event: K; data: AskEvents[K] } }[keyof AskEvents];
