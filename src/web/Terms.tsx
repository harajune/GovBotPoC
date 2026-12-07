import { TERMS_VERSION } from "../shared/terms";

// 利用規約の本文。同意を求める画面と /terms で同じものを表示する。
export function Terms() {
  return (
    <div className="flex flex-col gap-2 text-std-16N-170">
      <ul className="flex list-disc flex-col gap-2 pl-6">
        <li>このサービスは、国や自治体の制度や手続きについて、公式のFAQと公式のページをもとに生成AIが回答する検証用のサービスです。国や自治体が提供する公式のサービスではありません。</li>
        <li>回答は生成AIが作成するため、誤りを含む可能性があります。手続きなどは、必ず公式の情報や窓口で確かめてください。</li>
        <li>入力した質問は、回答を作成するため、生成AIのAPI（Anthropic社のClaude）に送られます。</li>
        <li>質問と回答は、サービスの改善と評価のために記録し、管理者が確認することがあります。</li>
        <li>個人情報（氏名、住所、電話番号など）は入力しないでください。</li>
        <li>自動的なアクセスを防ぐため、Cloudflare社のTurnstileで人による操作かを確かめます。また、短い時間や1日に送れる質問の数に上限があります。</li>
      </ul>
      <p className="text-solid-gray-600">版：{TERMS_VERSION}</p>
    </div>
  );
}
