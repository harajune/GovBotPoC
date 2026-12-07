import { useState } from "react";
import ReactMarkdown from "react-markdown";
import type { RelatedFaq, SourceCard } from "../shared/ask";
import type { Answer } from "./answer";
import { Button } from "./components/Button";

const CONSULTATION_URL = "https://www.soumu.go.jp/main_sosiki/hyouka/soudan_n/index.html";

// FAQ の回答の中のリンク（<表示名,URL>）を「表示名（URL）」にする。
const faqText = (answer: string) => answer.replace(/<([^,<>]+),\s*(https?:\/\/[^>\s]+)>/g, "$1（$2）");

type Props = {
  answer: Answer;
  question: string;
  onAsk: (question: string) => void;
  // 回答で解決したかを送る。送れないときは undefined にする。
  onFeedback?: (resolved: boolean) => Promise<void>;
};

export function AnswerView({ answer, question, onAsk, onFeedback }: Props) {
  return (
    <section aria-labelledby="answer-heading" className="mt-4 flex flex-col gap-6">
      <h2 id="answer-heading" className="text-std-24B-150">
        回答
      </h2>
      {answer.category && !answer.noAnswer && !answer.fallback && <p className="text-std-16N-170">{answer.category}の質問として回答しています。</p>}

      {answer.text && (
        <>
          <p className="rounded-8 border border-solid-gray-420 bg-solid-gray-50 p-4 text-std-16N-170">
            この回答は、出典の公式の情報をもとにGovBot PoCが生成AIで作成したもので、誤りを含む可能性があります。必ず公式の情報で確かめてください。
          </p>
          <div data-testid="answer" className="flex flex-col gap-4 text-std-16N-170 [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6">
            <ReactMarkdown skipHtml allowedElements={["p", "strong", "em", "ul", "ol", "li", "br"]} unwrapDisallowed>
              {answer.text}
            </ReactMarkdown>
          </div>
        </>
      )}

      {answer.clarify && <Clarify {...answer.clarify} onSelect={(option) => onAsk(`${question}（${option}）`)} />}
      {answer.noAnswer && <NoAnswer />}
      {answer.fallback && <Fallback reason={answer.fallback} faqs={answer.relatedFaqs} />}
      {answer.sources.length > 0 && <Sources sources={answer.sources} cited={answer.cited} />}
      {answer.done && !answer.noAnswer && !answer.clarify && onFeedback && <Feedback onSend={onFeedback} />}
      {answer.done && !answer.noAnswer && !answer.fallback && <RelatedQuestions faqs={answer.relatedFaqs.slice(1, 4)} onAsk={onAsk} />}
    </section>
  );
}

// 出典を、題名と、分野・所管・更新日の2行で並べる。FAQ は押すと回答の原文を開く。
function Sources({ sources, cited }: { sources: SourceCard[]; cited: string[] }) {
  return (
    <section aria-labelledby="sources-heading">
      <h3 id="sources-heading" className="text-std-20B-150">
        出典
      </h3>
      <ul className="mt-2 flex flex-col gap-2">
        {sources.map((s) => {
          const label = `［${cited.indexOf(s.id) + 1}］`;
          return (
            <li key={s.id} data-testid="source" className="rounded-8 border border-solid-gray-420 px-3 py-2 text-dns-16N-130">
              {s.kind === "faq" ? (
                <details>
                  <summary className="cursor-pointer">
                    <span className="text-dns-16B-130">
                      {label} FAQ {s.id.replace(/^faq:/, "")}：{s.title}
                    </span>
                    <SourceMeta source={s} />
                  </summary>
                  <p className="mt-2 border-t border-solid-gray-420 pt-2 whitespace-pre-wrap">{faqText(s.answer ?? "")}</p>
                </details>
              ) : (
                <>
                  <span className="block text-dns-16B-130">
                    {label}{" "}
                    <a href={s.url} className="text-key-900 underline" target="_blank" rel="noreferrer">
                      {s.title}
                    </a>
                  </span>
                  <SourceMeta source={s} />
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// 分野、所管、更新日を1行で示す。古い出典には、所管のサイトで確かめるよう添える。
function SourceMeta({ source: s }: { source: SourceCard }) {
  return (
    <span className="block text-solid-gray-600">
      {s.category}・{s.ministry}・更新日 {s.updatedOn ?? `不明（${s.fetchedOn}に取得）`}
      {s.freshness === "stale" && <span className="block">最新の情報は、{s.ministry}のサイトでお確かめください。</span>}
    </span>
  );
}

function Feedback({ onSend }: { onSend: (resolved: boolean) => Promise<void> }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");

  async function send(resolved: boolean) {
    if (state === "sending") return;
    setState("sending");
    try {
      await onSend(resolved);
      setState("sent");
    } catch {
      setState("error");
    }
  }

  return (
    <section aria-labelledby="feedback-heading">
      <h3 id="feedback-heading" className="text-std-17B-170">
        この回答で解決しましたか？
      </h3>
      {state !== "sent" && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" size="md" variant="outline" aria-disabled={state === "sending" || undefined} onClick={() => void send(true)}>
            解決した
          </Button>
          <Button type="button" size="md" variant="outline" aria-disabled={state === "sending" || undefined} onClick={() => void send(false)}>
            解決しなかった
          </Button>
        </div>
      )}
      <p aria-live="polite" className="mt-2 text-std-16N-170">
        {state === "sent" && "ご回答ありがとうございました。"}
      </p>
      {state === "error" && (
        <p role="alert" className="text-std-16N-170 text-error-1">
          送れませんでした。時間をおいて、もう一度お試しください。
        </p>
      )}
    </section>
  );
}

function RelatedQuestions({ faqs, onAsk }: { faqs: RelatedFaq[]; onAsk: (question: string) => void }) {
  if (faqs.length === 0) return null;
  return (
    <section aria-labelledby="related-heading">
      <h3 id="related-heading" className="text-std-20B-150">
        関連する質問
      </h3>
      <ul className="mt-2 flex flex-col gap-2">
        {faqs.map((f) => (
          <li key={f.id}>
            <Button type="button" size="md" variant="text" className="text-left" onClick={() => onAsk(f.question)}>
              {f.question}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Clarify({ question, options, onSelect }: { question: string; options: string[]; onSelect: (option: string) => void }) {
  return (
    <section aria-labelledby="clarify-heading">
      <h3 id="clarify-heading" className="text-std-17B-170">
        {question}
      </h3>
      <ul className="mt-2 flex flex-wrap gap-2">
        {options.map((option) => (
          <li key={option}>
            <Button type="button" size="md" variant="outline" onClick={() => onSelect(option)}>
              {option}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Consultation() {
  return (
    <ul className="mt-2 list-disc pl-6">
      <li>お住まいの市区町村の窓口</li>
      <li>
        <a href={CONSULTATION_URL} className="text-key-900 underline" target="_blank" rel="noreferrer">
          行政相談（総務省）
        </a>
        ：国の行政についての困りごとや、どこに相談したらよいか分からないときの相談を受け付けています。
      </li>
    </ul>
  );
}

function NoAnswer() {
  return (
    <div data-testid="no-answer" className="text-std-16N-170">
      <p>この質問には、公式の情報からお答えできませんでした。次の窓口にご相談ください。</p>
      <Consultation />
    </div>
  );
}

const FALLBACK_REASON: Record<NonNullable<Answer["fallback"]>, string> = {
  error: "回答を作成できなかったため",
  budget: "本日の生成AIの利用量が上限に達し、回答を作成できないため",
};

function Fallback({ reason, faqs }: { reason: NonNullable<Answer["fallback"]>; faqs: RelatedFaq[] }) {
  return (
    <div data-testid="fallback" className="text-std-16N-170">
      <p>{FALLBACK_REASON[reason]}、関係しそうなFAQを表示します。解決しないときは、次の窓口にご相談ください。</p>
      <Consultation />
      <ul className="mt-4 flex flex-col gap-2">
        {faqs.map((f) => (
          <li key={f.id}>
            <details className="rounded-8 border border-solid-gray-420 p-4">
              <summary className="cursor-pointer text-std-17B-170">{f.question}</summary>
              <p className="mt-2 whitespace-pre-wrap">{faqText(f.answer)}</p>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}
