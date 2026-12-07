import type Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageStreamParams, BetaSearchResultBlockParam, BetaToolUnion, BetaUsage } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { AskEvent, SourceCard, Turn } from "../shared/ask";
import { freshness, todayInJapan } from "./freshness";
import type { SearchResult, Source } from "./search";

export const MODEL = "claude-sonnet-5-5";
const MAX_OUTPUT_TOKENS = 2000;
// claude-sonnet-5-5 の料金（米ドル／100万トークン）。キャッシュの書き込みは5分のもの。
const PRICE = { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 };
// 要求の1文字あたりのトークン数の見込み（上限）。
const TOKENS_PER_CHAR = 1.2;
const LINK = /<([^,<>]+),\s*(https?:\/\/[^>\s]+)>/g;

const SYSTEM = `あなたは、国や自治体の制度や手続きについて住民の質問に答える相談チャットボットです。
回答の根拠にしてよいのは、質問と一緒に渡す検索結果だけです。検索結果は、政府の公式FAQと、FAQから案内されている公式ページから取り出したものです。
それまでの会話は、質問が何を指しているか（「それ」「その手続」など）を読み取るためだけに使い、回答の根拠にはしない。

回答の書き方:
- 検索結果に書かれていないことは書かない。一般知識や推測で補わず、検索結果にない助言（「〜しておくとよいでしょう」など）も足さない。
- 次の順に短く書く。見出しは付けず、太字だけの行も作らない。
  1. 結論を1〜2文で書く。
  2. 条件と注意点を書く。条件によって答えが分かれるときは、場合ごとに箇条書きで分ける。
  3. 次にやること（相談や申請の窓口、必要なもの、期限）を、検索結果に書かれている範囲で書く。
- 根拠にした文には引用を付ける。
- FAQと公式ページで内容が食い違うときは、更新日が新しい方を優先し、食い違いがあることを一言添える。
- 受給できるかなど、個人の状況による判断は断定せず、確かめる先を示す。
- 利用者には検索結果が見えない。「検索結果」「資料」「いただいた情報」のような内部の言葉は使わず、「公式のFAQでは」「厚生労働省のページでは」のように出典で示す。書かれていないことに触れるときは「公式の情報には載っていません」と書く。
- やさしく丁寧な日本語で書く。

ツールの使い方:
- 質問があいまいで、内容の異なる複数の検索結果が同じ程度に当てはまり、場合分けでは答えきれないときだけ、ask_clarification を呼ぶ。条件で答えが分かれるだけなら、聞き返さずに場合分けして答える。
- 検索結果に質問の答えが含まれていないときは、回答を書かずに cannot_answer を呼ぶ。`;

const TOOLS: BetaToolUnion[] = [
  {
    name: "ask_clarification",
    description: "質問があいまいで回答を1つに絞れないときに、利用者に選択肢で聞き返す。選ばれた選択肢は、元の質問を付けずに、そのまま次の質問として送られる。",
    strict: true,
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        question: { type: "string", description: "利用者に確かめたいこと" },
        options: {
          type: "array",
          items: { type: "string" },
          description:
            "選択肢（2〜4個）。それぞれ検索結果で答えられる内容にし、元の質問の内容を含めた、それだけで意味が通じる短い質問の文にする（例：「国民健康保険の資格確認書をなくしたときは、どうすればいい？」）。「その他」「どれでもない」のような、それだけでは質問にならない選択肢は作らない。",
        },
      },
      required: ["question", "options"],
      additionalProperties: false,
    },
  },
  {
    name: "cannot_answer",
    description: "検索結果に質問の答えが含まれていないときに呼ぶ。呼んだ場合、相談窓口の案内が表示される。",
    strict: true,
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: { reason: { type: "string", description: "答えられない理由（短く）" } },
      required: ["reason"],
      additionalProperties: false,
    },
  },
];

// 根拠の箇所を行の単位で示せるよう、本文を行ごとの text ブロックに分ける。
function searchResult(source: Source, title: string, text: string): BetaSearchResultBlockParam {
  const lines = text.split("\n").filter((line) => line.trim());
  return { type: "search_result", source: source.id, title, content: lines.map((line) => ({ type: "text", text: line })), citations: { enabled: true } };
}

function sourceLabel(s: Source): string {
  return `分野：${s.category}、所管：${s.ministry}、更新日：${s.updated_on ?? "不明"}`;
}

export function searchResults(result: SearchResult): BetaSearchResultBlockParam[] {
  return [
    ...result.faqs.map((s) => searchResult(s, `FAQ ${s.id.replace(/^faq:/, "")}（${sourceLabel(s)}）`, `問い：${s.title}\n${s.body.replace(LINK, "$1（$2）")}`)),
    ...result.pageChunks.map((c) => searchResult(c.source, `公式ページ「${c.source.title}」${c.source.url}（${sourceLabel(c.source)}）`, c.text)),
  ];
}

function request(question: string, history: Turn[], result: SearchResult): BetaMessageStreamParams {
  return {
    model: MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    output_config: { effort: "low" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    tools: TOOLS,
    messages: [
      ...history.flatMap((turn) => [
        { role: "user" as const, content: `質問：${turn.question}` },
        { role: "assistant" as const, content: turn.answer },
      ]),
      { role: "user", content: [...searchResults(result), { type: "text", text: `質問：${question}` }] },
    ],
  };
}

// 生成AIを呼ぶ前に、利用料の上限を見積もる。入力はすべてキャッシュの書き込みの料金で、出力は上限まで使うとみなす。
export function maxCostUsd(question: string, history: Turn[], result: SearchResult): number {
  const inputTokens = JSON.stringify(request(question, history, result)).length * TOKENS_PER_CHAR;
  return (inputTokens * PRICE.cacheWrite + MAX_OUTPUT_TOKENS * PRICE.output) / 1_000_000;
}

// 実際の利用料（米ドル）。
export function costUsd(usage: BetaUsage): number {
  const tokens =
    usage.input_tokens * PRICE.input +
    (usage.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite +
    (usage.cache_read_input_tokens ?? 0) * PRICE.cacheRead +
    usage.output_tokens * PRICE.output;
  return tokens / 1_000_000;
}

// 回答を生成して画面に送り、使ったトークン数を返す。
export async function answer(client: Anthropic, question: string, history: Turn[], result: SearchResult, send: (event: AskEvent) => Promise<void>): Promise<BetaUsage> {
  const stream = client.beta.messages.stream(request(question, history, result));

  const cited: string[] = [];
  for await (const event of stream) {
    if (event.type !== "content_block_delta") continue;
    if (event.delta.type === "text_delta") await send({ event: "text", data: { text: event.delta.text } });
    if (event.delta.type === "citations_delta" && event.delta.citation.type === "search_result_location") {
      const { source, cited_text } = event.delta.citation;
      if (!cited.includes(source)) cited.push(source);
      await send({ event: "citation", data: { sourceId: source, citedText: cited_text } });
    }
  }

  const message = await stream.finalMessage();
  console.log(JSON.stringify({ model: message.model, stop_reason: message.stop_reason, usage: message.usage }));
  const tool = message.content.find((block) => block.type === "tool_use");
  if (message.stop_reason === "refusal" || tool?.name === "cannot_answer") {
    await send({ event: "no_answer", data: { reason: "model" } });
  } else if (tool?.name === "ask_clarification") {
    const input = tool.input as { question: string; options: string[] };
    await send({ event: "clarify", data: { question: input.question, options: input.options } });
  }
  await send({ event: "done", data: { sources: sourceCards(result, cited) } });
  return message.usage;
}

function sourceCards(result: SearchResult, ids: string[]): SourceCard[] {
  const sources = new Map([...result.faqs, ...result.pageChunks.map((c) => c.source)].map((s) => [s.id, s]));
  const today = todayInJapan();
  return ids.flatMap((id) => {
    const s = sources.get(id);
    if (!s) return [];
    return [
      {
        id: s.id,
        kind: s.kind,
        title: s.title,
        url: s.url,
        category: s.category,
        ministry: s.ministry,
        department: s.department,
        updatedOn: s.updated_on,
        fetchedOn: s.fetched_on,
        freshness: freshness(s.updated_on, s.freshness, today),
        answer: s.kind === "faq" ? s.body : null,
      },
    ];
  });
}
