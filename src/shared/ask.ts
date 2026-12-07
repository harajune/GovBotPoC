export const QUESTION_MAX_CHARS = 500;

export type AskRequest = { question: string };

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
};

export type AskEvents = {
  meta: { category: string | null; relatedFaqs: RelatedFaq[] };
  text: { text: string };
  citation: { sourceId: string; citedText: string };
  clarify: { question: string; options: string[] };
  no_answer: { reason: "no_match" | "model" };
  fallback: { reason: "error" };
  done: { sources: SourceCard[] };
  error: { message: string };
};

export type AskEvent = { [K in keyof AskEvents]: { event: K; data: AskEvents[K] } }[keyof AskEvents];
