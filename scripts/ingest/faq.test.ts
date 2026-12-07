import { describe, expect, it } from "vitest";
import { extractDepartment, normalizeUrl, parseFaqRows, type Category } from "./faq.ts";

const categories: Category[] = [
  { id: "c07", name: "子育て", ministry: "こども家庭庁", freshness: "normal" },
  { id: "c13", name: "防災・災害対応", ministry: "内閣府（防災担当）", freshness: "short" },
];
const header = ["ID", "第一階層", "問い", "回答"];

describe("parseFaqRows", () => {
  it("ID、分野、問い、回答のそろった行だけを、分野の ID と所管、FAQ の更新日を付けて取り出す", () => {
    const { faqs } = parseFaqRows(
      [header, ["A-1", "子育て", "妊娠したら？", "届出をします。"], [null, "子育て", "問い", "回答"], ["A-2", "子育て", "問い", null], ["A-3", "0", "問い", "回答"], ["A-4", null, "問い", "回答"]],
      categories,
    );
    expect(faqs).toEqual([
      { id: "A-1", category_id: "c07", category: "子育て", question: "妊娠したら？", answer: "届出をします。", department: "", ministry: "こども家庭庁", updated_on: "2026-12-02" },
    ]);
  });

  it("問いと回答が同じ FAQ は1件にまとめ、空行は詰める", () => {
    const { faqs } = parseFaqRows([header, ["A-1", "子育て", "問い", "一行目\n\n\n二行目"], ["A-9", "子育て", "問い", "一行目\n二行目"], ["A-2", "子育て", "問い", "別の回答"]], categories);
    expect(faqs.map((f) => [f.id, f.answer])).toEqual([
      ["A-1", "一行目\n二行目"],
      ["A-2", "別の回答"],
    ]);
  });

  it("回答のリンクを取り出し、go.jp と lg.jp のものだけを取得の対象にする", () => {
    const { links } = parseFaqRows([header, ["M-1", "防災・災害対応", "問い", "<内閣府,https://www.bousai.go.jp/a.html>、<県,https://www.pref.chiba.lg.jp/b>、<動画, https://www.youtube.com/watch?v=1>"]], categories);
    expect(links).toEqual([
      { faq_id: "M-1", label: "内閣府", url: "https://www.bousai.go.jp/a.html", fetch: "yes" },
      { faq_id: "M-1", label: "県", url: "https://www.pref.chiba.lg.jp/b", fetch: "yes" },
      { faq_id: "M-1", label: "動画", url: "https://www.youtube.com/watch?v=1", fetch: "no" },
    ]);
  });

  it("categories.csv にない分野があれば止める", () => {
    expect(() => parseFaqRows([header, ["X-1", "新しい分野", "問い", "回答"]], categories)).toThrow("新しい分野");
  });
});

describe("extractDepartment", () => {
  it("「担当：」の後ろを担当課として取り出し、重複を除いて並べる", () => {
    expect(extractDepartment("電話番号：03-0000-0000\n担当：長官官房企画課\n担当: 地方協力課\n担当：長官官房企画課")).toBe("長官官房企画課、地方協力課");
  });

  it("担当の記載がなければ空にする", () => {
    expect(extractDepartment("届出をします。")).toBe("");
  });
});

describe("normalizeUrl", () => {
  it("ページ内の位置（#以降）を除く", () => {
    expect(normalizeUrl("https://www.meti.go.jp/a/soudan.html#open")).toBe("https://www.meti.go.jp/a/soudan.html");
  });
});
