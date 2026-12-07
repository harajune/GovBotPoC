// 国税庁のタックスアンサーの各項目の URL を、タックスアンサーコード一覧から取り出し、data/extra_pages.csv に書き出す。
import { parseHTML } from "linkedom";
import { readCsv, writeCsv } from "./csv.ts";
import { decodeHtml } from "./extract.ts";
import { normalizeUrl, type Category } from "./faq.ts";
import { USER_AGENT, type ExtraPage } from "./fetch.ts";

export const CODE_LIST_URL = "https://www.nta.go.jp/taxes/shiraberu/taxanswer/code/index.htm";
const ITEM_PATH = /^\/taxes\/shiraberu\/taxanswer\/[a-z]+\/\d{4}\.htm$/;

export function taxAnswerUrls(html: string, baseUrl: string): string[] {
  const { document } = parseHTML(html);
  const urls = [...document.querySelectorAll("a[href]")].map((a) => new URL(a.getAttribute("href")!, baseUrl));
  return [...new Set(urls.filter((u) => u.hostname === "www.nta.go.jp" && ITEM_PATH.test(u.pathname)).map((u) => normalizeUrl(u.href)))];
}

if (import.meta.main) {
  const [dataDir = "data"] = process.argv.slice(2);
  const categories = readCsv<Category>(new URL("./categories.csv", import.meta.url).pathname);
  const tax = categories.find((c) => c.name === "税");
  if (!tax) throw new Error("categories.csv に「税」の分野がありません");
  const res = await fetch(CODE_LIST_URL, { headers: { "user-agent": USER_AGENT } });
  if (!res.ok) throw new Error(`${CODE_LIST_URL} を取得できません：${res.status}`);
  const urls = taxAnswerUrls(decodeHtml(new Uint8Array(await res.arrayBuffer()), res.headers.get("content-type")), CODE_LIST_URL);
  writeCsv<ExtraPage>(`${dataDir}/extra_pages.csv`, ["url", "category_id"], urls.map((url) => ({ url, category_id: tax.id })));
  console.log(`タックスアンサー ${urls.length}件`);
}
