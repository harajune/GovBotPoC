import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { DailyStats, FeedbackFilter, InteractionItem, Summary } from "../shared/admin";
import { OUTCOMES, type Outcome } from "../shared/interactions";
import { fetchInteractions, fetchSummary, type LogFilter, type Period } from "./admin";
import { Refused } from "./ask";
import { Button } from "./components/Button";
import { Input } from "./components/Input";
import { Select } from "./components/Select";

const OUTCOME_LABEL: Record<Outcome, string> = {
  answered: "回答した",
  clarified: "聞き返した",
  no_answer: "回答できなかった",
  budget: "利用料の上限",
  error: "エラー",
};
const FEEDBACK_LABEL: Record<FeedbackFilter, string> = { resolved: "解決した", unresolved: "解決しなかった", none: "フィードバックなし" };
const NO_FILTER: LogFilter = { outcome: "", category: "", feedback: "", q: "" };

const integer = (value: number) => value.toLocaleString("ja-JP");
const yen = (value: number | null) => (value === null ? "—" : `${value.toLocaleString("ja-JP", { maximumFractionDigits: 2 })}円`);
const percent = (value: number | null) => (value === null ? "—" : `${(value * 100).toFixed(1)}%`);
const seconds = (ms: number | null) => (ms === null ? "—" : `${(ms / 1000).toFixed(1)}秒`);
const timeOf = (ms: number) => new Date(ms).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });
const feedbackOf = (resolved: boolean | null) => FEEDBACK_LABEL[resolved === null ? "none" : resolved ? "resolved" : "unresolved"];

function messageOf(error: unknown) {
  if (error instanceof Refused && error.reason === "forbidden") return "管理画面を使う権限がありません。";
  if (error instanceof Refused && error.reason === "invalid") return "期間か条件の指定が正しくありません。期間は31日までです。";
  return "読み込めませんでした。ページを読み込み直してください。";
}

// 読み込みを始めるたびに呼び、返した関数で、それが最後に始めた読み込みかを確かめる。古い読み込みの結果で表示を上書きしないために使う。
function useLatest() {
  const latest = useRef(0);
  return () => {
    const id = ++latest.current;
    return () => id === latest.current;
  };
}

export function AdminPage() {
  const [period, setPeriod] = useState<Period>({ from: "", to: "" });
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const begin = useLatest();

  // 期間を省くと API が決めた期間を返すので、まだ入力されていなければ、その期間を入力欄に入れる。
  async function load(requested: Period) {
    const isLatest = begin();
    setError(null);
    try {
      const loaded = await fetchSummary(requested);
      if (!isLatest()) return;
      setSummary(loaded);
      setPeriod((p) => (p.from || p.to ? p : { from: loaded.from, to: loaded.to }));
    } catch (e) {
      if (isLatest()) setError(messageOf(e));
    }
  }

  useEffect(() => {
    void load({ from: "", to: "" });
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void load(period);
  }

  return (
    <>
      <h1 className="text-std-28B-150">管理画面</h1>
      <form onSubmit={onSubmit} className="mt-6 flex flex-wrap items-end gap-4">
        <DateField id="from" label="開始日" value={period.from} onChange={(from) => setPeriod({ ...period, from })} />
        <DateField id="to" label="終了日" value={period.to} onChange={(to) => setPeriod({ ...period, to })} />
        <Button type="submit" size="md" variant="solid-fill">
          表示
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-4 text-std-16N-170 text-error-1">
          {error}
        </p>
      )}
      {summary && (
        <>
          <Today today={summary.today} />
          <DailyTable days={summary.days} />
          <Categories categories={summary.categories} />
          <Logs from={summary.from} to={summary.to} categories={summary.categories.flatMap((c) => (c.category ? [c.category] : []))} />
        </>
      )}
    </>
  );
}

function DateField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-std-16B-170">
        {label}
      </label>
      <Input id={id} type="date" blockSize="md" required value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-10">
      <h2 id={id} className="text-std-24B-150">
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Today({ today }: { today: Summary["today"] }) {
  const items: [string, string][] = [
    ["使った額", yen(today.spentJpy)],
    ["回答の作成中に確保している額", yen(today.reservedJpy)],
    ["1日の上限", yen(today.budgetJpy)],
    ["残り", yen(Math.max(0, today.budgetJpy - today.spentJpy - today.reservedJpy))],
  ];
  return (
    <Section id="today-heading" title={`今日（${today.day}）の生成AIの利用料`}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-std-16N-170">
        {items.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="font-bold">{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

// 列が多い表は、横にスクロールして読めるようにする。
function Table({ label, head, children }: { label: string; head: string[]; children: ReactNode }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto focus-visible:outline focus-visible:outline-4 focus-visible:outline-black">
      <table className="w-full border-collapse text-std-16N-170 [&_td]:border [&_td]:border-solid-gray-420 [&_td]:px-3 [&_td]:py-2 [&_td]:text-right [&_td]:whitespace-nowrap [&_th]:border [&_th]:border-solid-gray-420 [&_th]:px-3 [&_th]:py-2 [&_th]:whitespace-nowrap">
        <thead className="bg-solid-gray-50">
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const DAILY_HEAD = [
  "日付",
  "対話件数",
  "回答不能率",
  "フィードバック",
  "解決率",
  "利用料",
  "1回答あたり",
  "入力トークン",
  "出力トークン",
  "最初の文まで（中央値）",
  "最初の文まで（90%）",
  "古い出典を引用した回答",
  "断った件数（Turnstile）",
  "断った件数（短時間の連続）",
  "断った件数（1日の上限）",
];

function DailyTable({ days }: { days: DailyStats[] }) {
  return (
    <Section id="daily-heading" title="日ごとの KPI">
      <Table label="日ごとの KPI" head={DAILY_HEAD}>
        {days.map((d) => (
          <tr key={d.day}>
            <th scope="row">{d.day}</th>
            <td>{integer(d.interactions)}</td>
            <td>{percent(d.noAnswerRate)}</td>
            <td>{integer(d.feedback)}</td>
            <td>{percent(d.resolutionRate)}</td>
            <td>{yen(d.costJpy)}</td>
            <td>{yen(d.costPerAnswerJpy)}</td>
            <td>{integer(d.inputTokens)}</td>
            <td>{integer(d.outputTokens)}</td>
            <td>{seconds(d.firstTextMs.p50)}</td>
            <td>{seconds(d.firstTextMs.p90)}</td>
            <td>{percent(d.staleRate)}</td>
            <td>{integer(d.rejected.turnstile)}</td>
            <td>{integer(d.rejected.rate_limit)}</td>
            <td>{integer(d.rejected.daily_limit)}</td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

function Categories({ categories }: { categories: Summary["categories"] }) {
  return (
    <Section id="categories-heading" title="分野ごとの質問">
      {categories.length === 0 ? (
        <p className="text-std-16N-170">この期間の質問はありません。</p>
      ) : (
        <Table label="分野ごとの質問" head={["分野", "件数"]}>
          {categories.map((c) => (
            <tr key={c.category ?? ""}>
              <th scope="row" className="text-left">
                {c.category ?? "分野なし"}
              </th>
              <td>{integer(c.count)}</td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}

function Logs({ from, to, categories }: Period & { categories: string[] }) {
  const [filter, setFilter] = useState<LogFilter>(NO_FILTER);
  const [applied, setApplied] = useState<LogFilter>(NO_FILTER);
  const [items, setItems] = useState<InteractionItem[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const begin = useLatest();

  // 条件に合う記録を読む。before を渡したときは、読んだものの続きを足す。
  async function load(conditions: LogFilter, before?: string) {
    const isLatest = begin();
    setError(null);
    try {
      const page = await fetchInteractions({ from, to }, conditions, before);
      if (!isLatest()) return;
      setItems((prev) => (before && prev ? [...prev, ...page.items] : page.items));
      setNext(page.next);
      setApplied(conditions);
    } catch (e) {
      if (isLatest()) setError(messageOf(e));
    }
  }

  // 期間が変わったら、入力されている条件で読み直す。
  useEffect(() => {
    void load(filter);
  }, [from, to]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void load(filter);
  }

  return (
    <Section id="logs-heading" title="質問と回答の記録">
      <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-4">
        <Field id="outcome" label="結果">
          <Select id="outcome" blockSize="md" value={filter.outcome} onChange={(e) => setFilter({ ...filter, outcome: e.target.value as Outcome | "" })}>
            <option value="">すべて</option>
            {OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {OUTCOME_LABEL[o]}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="category" label="分野">
          <Select id="category" blockSize="md" value={filter.category} onChange={(e) => setFilter({ ...filter, category: e.target.value })}>
            <option value="">すべて</option>
            {[...new Set([...categories, filter.category].filter(Boolean))].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field id="feedback" label="フィードバック">
          <Select id="feedback" blockSize="md" value={filter.feedback} onChange={(e) => setFilter({ ...filter, feedback: e.target.value as FeedbackFilter | "" })}>
            <option value="">すべて</option>
            {Object.entries(FEEDBACK_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="keyword" label="キーワード（質問と回答）">
          <Input id="keyword" type="search" blockSize="md" maxLength={100} value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
        </Field>
        <Button type="submit" size="md" variant="solid-fill">
          検索
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-4 text-std-16N-170 text-error-1">
          {error}
        </p>
      )}
      {items && (
        <>
          <p role="status" className="mt-4 text-std-16N-170">
            {items.length === 0 ? "条件に合う記録はありません。" : `${integer(items.length)}件を表示しています。`}
          </p>
          <ol className="mt-2 flex flex-col gap-2">
            {items.map((item) => (
              <LogItem key={item.id} item={item} />
            ))}
          </ol>
          {next && (
            <Button type="button" size="md" variant="outline" className="mt-4" onClick={() => void load(applied, next)}>
              さらに表示
            </Button>
          )}
        </>
      )}
    </Section>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-std-16B-170">
        {label}
      </label>
      {children}
    </div>
  );
}

function LogItem({ item }: { item: InteractionItem }) {
  const details: [string, string][] = [
    ["回答", item.answer || "（なし）"],
    ["引用した出典", item.cited.join("、") || "（なし）"],
    ["古い出典の引用", item.stale ? "あり" : "なし"],
    ["トークン（入力／出力）", `${integer(item.inputTokens)}／${integer(item.outputTokens)}`],
    ["利用料", yen(item.costJpy)],
    ["最初の文まで／全体", `${seconds(item.firstTextMs)}／${seconds(item.totalMs)}`],
  ];
  return (
    <li data-testid="log" className="rounded-8 border border-solid-gray-420">
      <details>
        <summary className="cursor-pointer px-4 py-3 text-std-16N-170 focus-visible:outline focus-visible:outline-4 focus-visible:outline-black">
          <span className="text-solid-gray-600">
            {timeOf(item.createdAt)}・{OUTCOME_LABEL[item.outcome]}・{item.category ?? "分野なし"}・{feedbackOf(item.resolved)}
          </span>
          <span className="block font-bold whitespace-pre-wrap">{item.question}</span>
        </summary>
        <dl className="flex flex-col gap-2 border-t border-solid-gray-420 px-4 py-3 text-std-16N-170">
          {details.map(([term, value]) => (
            <div key={term}>
              <dt className="font-bold">{term}</dt>
              <dd className="whitespace-pre-wrap">{value}</dd>
            </div>
          ))}
        </dl>
      </details>
    </li>
  );
}
