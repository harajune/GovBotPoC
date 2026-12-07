import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { QUESTION_MAX_CHARS, type AskEvent, type Turn } from "../shared/ask";
import { TERMS_VERSION } from "../shared/terms";
import { addTurn, applyEvent, emptyAnswer, type Answer } from "./answer";
import { AdminPage } from "./AdminPage";
import { ask, Refused, sendFeedback } from "./ask";
import { AnswerView, Consultation } from "./AnswerView";
import { Button } from "./components/Button";
import { Textarea } from "./components/Textarea";
import { startSession } from "./session";
import { Terms } from "./Terms";

// 同意した利用規約の版を保存する場所。
const TERMS_KEY = "govbot:terms";

type Status = "idle" | "answering" | "done" | "error";
type Failure = "turnstile" | "rate_limit" | "daily_limit" | "error";

const STATUS_TEXT: Record<Status, string> = {
  idle: "",
  answering: "回答を作成しています。",
  done: "回答を表示しました。",
  error: "",
};

const FAILURE: Record<Failure, { message: string; consult: boolean }> = {
  turnstile: { message: "人による操作か確かめられませんでした。もう一度送信するか、ページを読み込み直してください。解決しないときは、次の窓口にご相談ください。", consult: true },
  rate_limit: { message: "短い時間に続けて質問されたため、受け付けを止めています。1分ほど待ってから、もう一度お試しください。", consult: false },
  daily_limit: { message: "1日に質問できる数の上限に達しました。明日以降にお試しいただくか、次の窓口にご相談ください。", consult: true },
  error: { message: "回答を作成できませんでした。時間をおいて、もう一度お試しください。", consult: false },
};

function failureOf(error: unknown): Failure {
  const reason = error instanceof Refused ? error.reason : null;
  return reason === "turnstile" || reason === "rate_limit" || reason === "daily_limit" ? reason : "error";
}

export function App() {
  const path = location.pathname;
  return (
    <div className="min-h-screen bg-white text-solid-gray-800">
      <header className="border-b border-solid-gray-420 px-4 py-4">
        <p className="text-std-20B-150">GovBot PoC</p>
      </header>
      {path === "/admin" ? (
        <main className="mx-auto max-w-7xl px-4 py-8">
          <AdminPage />
        </main>
      ) : (
        <main className="mx-auto max-w-3xl px-4 py-8">{path === "/terms" ? <TermsPage /> : <Home />}</main>
      )}
      <footer className="border-t border-solid-gray-420 px-4 py-4 text-std-16N-170">
        <a href="/terms" className="text-key-900 underline">
          利用規約
        </a>
      </footer>
    </div>
  );
}

function TermsPage() {
  return (
    <>
      <h1 className="text-std-28B-150">利用規約</h1>
      <div className="mt-6">
        <Terms />
      </div>
      <p className="mt-6 text-std-16N-170">
        <a href="/" className="text-key-900 underline">
          質問の画面に戻る
        </a>
      </p>
    </>
  );
}

function Home() {
  const [consented, setConsented] = useState(() => localStorage.getItem(TERMS_KEY) === TERMS_VERSION);

  function accept() {
    localStorage.setItem(TERMS_KEY, TERMS_VERSION);
    setConsented(true);
  }

  return (
    <>
      <h1 className="text-std-28B-150">国や自治体の制度や手続きについて質問する</h1>
      {consented ? <Chat /> : <Consent onAccept={accept} />}
    </>
  );
}

function Consent({ onAccept }: { onAccept: () => void }) {
  return (
    <section aria-labelledby="consent-heading" className="mt-6 flex flex-col gap-4">
      <h2 id="consent-heading" className="text-std-24B-150">
        ご利用の前に
      </h2>
      <p className="text-std-16N-170">次の利用規約をお読みになり、同意のうえでご利用ください。</p>
      <Terms />
      <Button type="button" size="lg" variant="solid-fill" onClick={onAccept}>
        同意して始める
      </Button>
    </section>
  );
}

// 会話の1往復。interactionId は、記録した質問と回答の ID。
type Exchange = { id: number; question: string; answer: Answer; interactionId: string | null };

// 新しい往復を表示したら、質問が画面の上に来るまでスクロールする。表示し直すたびには呼ばれないよう、同じ関数を使い回す。
const scrollToStart = (element: HTMLElement | null) => element?.scrollIntoView({ block: "start" });

function Chat() {
  const [question, setQuestion] = useState("");
  // ページを開いている間の会話。
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [failure, setFailure] = useState<Failure>("error");
  const nextId = useRef(0);
  const turnstile = useRef<HTMLDivElement>(null);
  const session = useRef<Promise<void> | null>(null);

  // セッションを得る。renew のときは、持っているセッションを使わずに確かめ直す。失敗したら、次に呼ばれたときに確かめ直す。
  const ensureSession = useCallback((renew = false) => {
    if (renew || !session.current) {
      session.current = startSession(turnstile.current!).catch((error: unknown) => {
        session.current = null;
        throw error;
      });
    }
    return session.current;
  }, []);

  useEffect(() => {
    ensureSession().catch(() => {});
  }, [ensureSession]);

  // セッションを得てから送る。セッションの期限が切れていたら、確かめ直して1回だけ送り直す。
  async function withSession<T>(request: () => Promise<T>): Promise<T> {
    await ensureSession();
    try {
      return await request();
    } catch (error) {
      if (!(error instanceof Refused && error.reason === "session")) throw error;
      await ensureSession(true);
      return request();
    }
  }

  async function submit(q: string) {
    if (!q.trim() || status === "answering") return;
    const id = nextId.current++;
    const history = exchanges.reduce<Turn[]>((turns, e) => addTurn(turns, e.question, e.answer), []);
    const update = (change: (exchange: Exchange) => Exchange) => setExchanges((prev) => prev.map((e) => (e.id === id ? change(e) : e)));
    const onEvent = (event: AskEvent) => update((e) => ({ ...e, answer: applyEvent(e.answer, event) }));
    setExchanges((prev) => [...prev, { id, question: q, answer: emptyAnswer, interactionId: null }]);
    setQuestion("");
    setStatus("answering");
    try {
      const interactionId = await withSession(() => ask({ question: q, history }, onEvent));
      update((e) => ({ ...e, interactionId }));
      setStatus("done");
    } catch (error) {
      // 回答できなかった質問は会話から除き、送り直せるよう入力欄に戻す。
      setExchanges((prev) => prev.filter((e) => e.id !== id));
      setQuestion(q);
      setFailure(failureOf(error));
      setStatus("error");
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void submit(question);
  }

  return (
    <>
      {exchanges.length > 0 && (
        <ol aria-label="会話" className="mt-6 flex flex-col gap-12">
          {exchanges.map(({ id, question: asked, answer, interactionId }) => (
            <li key={id} ref={scrollToStart} data-testid="exchange" className="flex scroll-mt-4 flex-col gap-4">
              <h2 className="ml-auto w-fit max-w-[85%] rounded-16 bg-key-50 px-4 py-3 text-std-16N-170 break-words whitespace-pre-wrap">
                <span className="sr-only">質問：</span>
                {asked}
              </h2>
              <AnswerView
                answer={answer}
                onAsk={(q) => void submit(q)}
                onFeedback={interactionId ? (resolved) => withSession(() => sendFeedback(interactionId, resolved)) : undefined}
              />
            </li>
          ))}
        </ol>
      )}

      <p role="status" className="mt-6 text-std-16N-170">
        {STATUS_TEXT[status]}
      </p>
      {status === "error" && <FailureMessage failure={failure} />}

      {/* 会話を読み返している間も質問できるよう、入力欄は画面の下に固定する。 */}
      <form onSubmit={onSubmit} className="question-form sticky bottom-0 mt-6 flex flex-col gap-2 border-t border-solid-gray-420 bg-white py-4">
        <div className="flex items-baseline justify-between gap-4">
          <label htmlFor="question" className="text-std-17B-170">
            質問
          </label>
          <p id="question-count" className="text-std-16N-170 text-solid-gray-600">
            {question.length}/{QUESTION_MAX_CHARS}文字
          </p>
        </div>
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Textarea
              id="question"
              className="w-full"
              rows={2}
              maxLength={QUESTION_MAX_CHARS}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              aria-describedby="question-note question-count"
            />
          </div>
          <Button type="submit" size="md" variant="solid-fill" aria-disabled={status === "answering" || undefined}>
            送信
          </Button>
        </div>
        <p id="question-note" className="text-std-16N-170 text-solid-gray-600">
          個人情報（氏名、住所、電話番号など）は入力しないでください。
        </p>
        <div ref={turnstile} />
      </form>
    </>
  );
}

function FailureMessage({ failure }: { failure: Failure }): ReactNode {
  return (
    <div className="mt-2 text-std-16N-170">
      <p role="alert" className="text-error-1">
        {FAILURE[failure].message}
      </p>
      {FAILURE[failure].consult && <Consultation />}
    </div>
  );
}
