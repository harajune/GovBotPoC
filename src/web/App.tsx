import { useState, type FormEvent } from "react";
import { QUESTION_MAX_CHARS } from "../shared/ask";
import { ask } from "./ask";
import { Button } from "./components/Button";
import { Textarea } from "./components/Textarea";

type Status = "idle" | "answering" | "done" | "error";

const STATUS_TEXT: Record<Status, string> = {
  idle: "",
  answering: "回答を作成しています。",
  done: "回答を表示しました。",
  error: "",
};

export function App() {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [status, setStatus] = useState<Status>("idle");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!question.trim() || status === "answering") return;
    setAnswer("");
    setStatus("answering");
    try {
      await ask(question, (text) => setAnswer((prev) => prev + text));
      setStatus("done");
    } catch {
      setAnswer("");
      setStatus("error");
    }
  }

  return (
    <div className="min-h-screen bg-white text-solid-gray-800">
      <header className="border-b border-solid-gray-420 px-4 py-4">
        <p className="text-std-20B-150">GovBot PoC</p>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="text-std-28B-150">国や自治体の制度や手続きについて質問する</h1>

        <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-2">
          <label htmlFor="question" className="text-std-17B-170">
            質問
          </label>
          <p id="question-note" className="text-std-16N-170 text-solid-gray-600">
            個人情報（氏名、住所、電話番号など）は入力しないでください。
          </p>
          <Textarea
            id="question"
            className="w-full"
            rows={4}
            maxLength={QUESTION_MAX_CHARS}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            aria-describedby="question-note question-count"
          />
          <p id="question-count" className="text-std-16N-170 text-solid-gray-600">
            {question.length}/{QUESTION_MAX_CHARS}文字
          </p>
          <Button type="submit" size="lg" variant="solid-fill" aria-disabled={status === "answering" || undefined}>
            送信
          </Button>
        </form>

        <p role="status" className="mt-6 text-std-16N-170">
          {STATUS_TEXT[status]}
        </p>
        {status === "error" && (
          <p role="alert" className="mt-2 text-std-16N-170 text-error-1">
            回答を作成できませんでした。時間をおいて、もう一度お試しください。
          </p>
        )}

        {answer && (
          <section aria-labelledby="answer-heading" className="mt-4">
            <h2 id="answer-heading" className="text-std-24B-150">
              回答
            </h2>
            <p className="mt-2 rounded-8 border border-solid-gray-420 bg-solid-gray-50 p-4 text-std-16N-170">
              この回答は生成AIが作成したもので、誤りを含む可能性があります。必ず公式の情報で確かめてください。
            </p>
            <div data-testid="answer" className="mt-4 whitespace-pre-wrap text-std-16N-170">
              {answer}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
