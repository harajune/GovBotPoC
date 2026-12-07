import { describe, expect, it } from "vitest";
import { CODE_LIST_URL, taxAnswerUrls } from "./taxanswer.ts";

describe("taxAnswerUrls", () => {
  it("タックスアンサーコード一覧から、日本語の各項目のページの URL を重複なく取り出し、一覧や英語のページなどは含めない", () => {
    const html = `<html><body>
      <a href="/taxes/shiraberu/taxanswer/index2.htm">タックスアンサー</a>
      <h2 id="code01">所得税</h2>
      <a href="/taxes/shiraberu/taxanswer/shotoku/1199.htm">No.1199 基礎控除</a>
      <a href="../shotoku/1120.htm">No.1120 医療費を支払ったとき（医療費控除）</a>
      <a href="/taxes/shiraberu/taxanswer/shotoku/1199.htm#a">No.1199 基礎控除</a>
      <a href="/taxes/shiraberu/taxanswer/sozoku/4152.htm">No.4152 相続税の計算</a>
      <a href="/taxes/shiraberu/taxanswer/code/bunya-kakuteishinkoku.htm">確定申告</a>
      <a href="/english/taxes/individual/12001.htm">Income Tax</a>
      <a href="https://www.example.com/taxes/shiraberu/taxanswer/shotoku/1000.htm">ほかのサイト</a>
      <a href="#sidenavi">メニュー</a>
    </body></html>`;

    expect(taxAnswerUrls(html, CODE_LIST_URL)).toEqual([
      "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1199.htm",
      "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1120.htm",
      "https://www.nta.go.jp/taxes/shiraberu/taxanswer/sozoku/4152.htm",
    ]);
  });
});
