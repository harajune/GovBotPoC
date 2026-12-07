import { HISTORY_ANSWER_MAX_CHARS, HISTORY_MAX_TURNS, type AskEvent, type AskEvents, type RelatedFaq, type SourceCard, type Turn } from "../shared/ask";

export type Answer = {
  category: string | null;
  relatedFaqs: RelatedFaq[];
  text: string;
  cited: string[];
  pending: number[];
  clarify: AskEvents["clarify"] | null;
  noAnswer: boolean;
  fallback: AskEvents["fallback"]["reason"] | null;
  sources: SourceCard[];
  done: boolean;
};

export const emptyAnswer: Answer = { category: null, relatedFaqs: [], text: "", cited: [], pending: [], clarify: null, noAnswer: false, fallback: null, sources: [], done: false };

const SENTENCE_END = /[。！？]/;

// イベントを回答の表示に反映する。引用の印（［1］）は、引用された文の終わりにまとめて付ける。
export function applyEvent(answer: Answer, event: AskEvent): Answer {
  switch (event.event) {
    case "meta":
      return { ...answer, category: event.data.category, relatedFaqs: event.data.relatedFaqs };
    case "text": {
      const start = answer.text.length;
      const text = answer.text + event.data.text;
      if (answer.pending.length === 0) return { ...answer, text };
      const end = findSentenceEnd(text, start);
      return end < 0 ? { ...answer, text } : { ...answer, text: insertMarkers(text, end, answer.pending), pending: [] };
    }
    case "citation": {
      const cited = answer.cited.includes(event.data.sourceId) ? answer.cited : [...answer.cited, event.data.sourceId];
      const n = cited.indexOf(event.data.sourceId) + 1;
      const trimmed = answer.text.trimEnd();
      const endsSentence = SENTENCE_END.test(trimmed.replace(/(［\d+］)+$/, "").slice(-1)) || /\n\s*$/.test(answer.text);
      if (answer.pending.length === 0 && endsSentence) {
        return { ...answer, cited, text: insertMarkers(answer.text, trimmed.length, [n]) };
      }
      return { ...answer, cited, pending: answer.pending.includes(n) ? answer.pending : [...answer.pending, n] };
    }
    case "clarify":
      return { ...answer, clarify: event.data };
    case "no_answer":
      return { ...answer, noAnswer: true, text: "" };
    case "fallback":
      return { ...answer, fallback: event.data.reason, text: "" };
    case "done": {
      const text = answer.pending.length ? insertMarkers(answer.text, answer.text.trimEnd().length, answer.pending) : answer.text;
      return { ...answer, text, pending: [], sources: event.data.sources, done: true };
    }
    default:
      return answer;
  }
}

// 回答した往復を会話の履歴に足し、直近の往復だけを返す。回答の文は引用の印を除き、長すぎる分を切る。
// 聞き返しと、回答の文がない往復（回答不能など）は足さない。
export function addTurn(history: Turn[], question: string, answer: Answer): Turn[] {
  const text = answer.clarify ? "" : answer.text.replace(/［\d+］/g, "").trim();
  if (!text) return history;
  return [...history, { question, answer: text.slice(0, HISTORY_ANSWER_MAX_CHARS) }].slice(-HISTORY_MAX_TURNS);
}

// from 以降で最初の文の終わり（句点の後ろ、または改行の前）の位置を返す。
function findSentenceEnd(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (SENTENCE_END.test(text[i])) return i + 1;
    if (text[i] === "\n" && i > 0 && text[i - 1] !== "\n") return i;
  }
  return -1;
}

function insertMarkers(text: string, at: number, numbers: number[]): string {
  const before = text.slice(0, at);
  const existing = new Set([...(before.match(/(［\d+］)+$/)?.[0] ?? "").matchAll(/［(\d+)］/g)].map((m) => Number(m[1])));
  const markers = numbers.filter((n) => !existing.has(n)).map((n) => `［${n}］`).join("");
  return before + markers + text.slice(at);
}
