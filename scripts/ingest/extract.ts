import { Defuddle } from "defuddle/node";
import { parseHTML } from "linkedom";
import { extractText, getDocumentProxy, getMeta } from "unpdf";

export function decodeHtml(bytes: Uint8Array, contentType: string | null): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  const charset = /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

// 本文は Markdown（見出しを残す）で返す。更新日は、ヘッダやフッタも含めたページ全体の文字から探す。
export async function extractHtml(html: string, url: string): Promise<{ title: string; site: string; text: string; updatedOn: string | null }> {
  const { document } = parseHTML(html);
  const updatedOn = findUpdatedOn(document.body?.textContent ?? "");
  const result = await Defuddle(document as unknown as Document, url, { markdown: true });
  return { title: result.title ?? "", site: result.site ?? "", text: result.content.trim(), updatedOn };
}

export async function extractPdf(bytes: Uint8Array): Promise<{ title: string; text: string; updatedOn: string | null }> {
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: false });
  const { info } = await getMeta(pdf);
  const title = typeof info?.Title === "string" ? info.Title.trim() : "";
  const joined = text.map((t) => t.trim()).filter(Boolean).join("\n\n");
  return { title, text: joined, updatedOn: findUpdatedOn(joined) };
}

const DATE = String.raw`(?:\d{4}|(?:令和|平成)\s*(?:\d{1,2}|元))\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{4}[/.]\d{1,2}[/.]\d{1,2}`;
const LABEL = String.raw`(?:最終)?更新(?:日時|日)?`;
const UPDATED = new RegExp(String.raw`${LABEL}\s*:?\s*(${DATE})|(${DATE})\s*${LABEL}`, "g");

// 「更新日」「最終更新日」と並んで書かれた日付のうち、最も新しいものを返す。
export function findUpdatedOn(text: string, today = new Date()): string | null {
  let latest: string | null = null;
  for (const m of text.normalize("NFKC").matchAll(UPDATED)) {
    const date = parseDate(m[1] ?? m[2]);
    if (date && date <= isoDateInJapan(today) && (!latest || date > latest)) latest = date;
  }
  return latest;
}

// 和暦は西暦に直す。
function parseDate(text: string): string | null {
  const ja = /^(?:(\d{4})|(令和|平成)\s*(\d{1,2}|元))\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日$/.exec(text);
  if (ja) {
    const [, year, era, eraYear, month, day] = ja;
    const y = year ? Number(year) : (era === "令和" ? 2018 : 1988) + (eraYear === "元" ? 1 : Number(eraYear));
    return toIsoDate(y, Number(month), Number(day));
  }
  const [, year, month, day] = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/.exec(text)!;
  return toIsoDate(Number(year), Number(month), Number(day));
}

function toIsoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1990 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

export function isoDateInJapan(date: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(date);
}
