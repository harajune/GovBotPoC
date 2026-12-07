import { describe, expect, it } from "vitest";
import { decodeHtml, extractHtml, extractPdf, findUpdatedOn } from "./extract.ts";

const TODAY = new Date("2026-12-07T00:00:00+09:00");

describe("findUpdatedOn", () => {
  it.each([
    ["更新日：2025年4月1日", "2025-04-01"],
    ["最終更新日 2025/04/01", "2025-04-01"],
    ["2026年6月1日 更新", "2026-06-01"],
    ["更新日：令和7年4月1日", "2025-04-01"],
    ["更新日：令和元年5月1日", "2019-05-01"],
    ["更新日：平成31年4月30日", "2019-04-30"],
    ["更新日：２０２５年１２月３日", "2025-12-03"],
  ])("「%s」から更新日 %s を読み取る", (text, expected) => {
    expect(findUpdatedOn(text, TODAY)).toBe(expected);
  });

  it("「更新」と並んでいない日付は使わない", () => {
    expect(findUpdatedOn("令和8年8月3日＜初版＞ 受付は2026年3月31日まで", TODAY)).toBeNull();
  });

  it("複数あるときは最も新しい日付にする", () => {
    expect(findUpdatedOn("2024年1月5日更新 お知らせ 2025年2月6日更新", TODAY)).toBe("2025-02-06");
  });

  it("今日より後の日付と、ありえない日付は使わない", () => {
    expect(findUpdatedOn("更新日：2027年1月1日 更新日：2025年2月30日", TODAY)).toBeNull();
  });
});

describe("decodeHtml", () => {
  const sjis = new Uint8Array([0x8d, 0x58, 0x90, 0x56]); // 「更新」の Shift_JIS

  it("Content-Type の文字コードで読む", () => {
    expect(decodeHtml(sjis, "text/html; charset=Shift_JIS")).toBe("更新");
  });

  it("Content-Type になければ meta の文字コードで読む", () => {
    const head = new TextEncoder().encode('<meta http-equiv="Content-Type" content="text/html; charset=shift_jis">');
    expect(decodeHtml(new Uint8Array([...head, ...sjis]), "text/html")).toContain("更新");
  });
});

describe("extractHtml", () => {
  it("本文を見出し付きの Markdown で返し、本文の外に書かれた更新日も読み取る", async () => {
    const html = `<html><head><title>妊娠したら｜こども家庭庁</title></head><body>
      <nav><a href="/">ホーム</a></nav>
      <main><article><h1>妊娠したら</h1><p>${"妊娠したら、市区町村に妊娠の届出をしてください。".repeat(5)}</p>
      <h2>母子健康手帳</h2><p>${"届出をすると、母子健康手帳が交付されます。".repeat(5)}</p></article></main>
      <footer>最終更新日：2025年4月1日</footer></body></html>`;

    const page = await extractHtml(html, "https://www.cfa.go.jp/a.html");

    expect(page.text).toContain("## 母子健康手帳");
    expect(page.text).toContain("母子健康手帳が交付されます");
    expect(page.updatedOn).toBe("2025-04-01");
  });
});

describe("extractPdf", () => {
  it("PDF の文字を取り出す", async () => {
    const page = await extractPdf(minimalPdf("Maternal and Child Health Handbook"));
    expect(page.text).toContain("Maternal and Child Health Handbook");
  });
});

function minimalPdf(text: string): Uint8Array {
  const content = `BT /F1 12 Tf 10 100 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
