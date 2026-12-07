// e2e テストで Workers AI と Vectorize の代わりに応答する Worker。
// 質問に「ラーメン」を含むと関係の薄い結果を返し、「検索エラー」を含むと失敗する。
import { WorkerEntrypoint } from "cloudflare:workers";

const RELATED = [1];
const UNRELATED = [0];

export class MockAi extends WorkerEntrypoint {
  async run(_model: string, input: { text: string[] }) {
    if (input.text.some((t) => t.includes("検索エラー"))) throw new Error("mock search error");
    return { shape: [input.text.length, 1], data: input.text.map((t) => (t.includes("ラーメン") ? UNRELATED : RELATED)) };
  }
}

export class MockVectorize extends WorkerEntrypoint {
  async query(vector: number[], { topK, filter }: { topK: number; filter?: { kind?: string } }) {
    const matches =
      vector[0] === UNRELATED[0]
        ? [{ id: "faq:A-1#0", score: 0.42 }]
        : [
            { id: "faq:A-1#0", score: 0.81 },
            { id: "page:p1#0", score: 0.78 },
            { id: "faq:A-2#0", score: 0.7 },
            { id: "faq:A-3#0", score: 0.66 },
            { id: "faq:A-4#0", score: 0.61 },
            { id: "page:p2#0", score: 0.6 },
          ];
    const found = matches.filter((m) => !filter?.kind || m.id.startsWith(`${filter.kind}:`)).slice(0, topK);
    return { count: found.length, matches: found };
  }
}

export default { fetch: () => new Response("mock") };
