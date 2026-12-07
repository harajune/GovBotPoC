import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ANSWER } from "./fixtures.ts";

const QUESTION = "妊娠したらどんな手続をする？";

async function submit(page: Page, question: string) {
  await page.getByLabel("質問", { exact: true }).fill(question);
  await page.getByRole("button", { name: "送信" }).click();
}

function axe(page: Page) {
  return new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
}

test("質問を送ると、分野と回答が少しずつ表示され、表示し終えたことを知らせる", async ({ page }) => {
  await page.goto("/");
  await submit(page, QUESTION);

  await expect(page.getByText("子育ての質問として回答しています。")).toBeVisible();
  const answer = page.getByTestId("answer");
  await expect(answer).toContainText(ANSWER[0][0]);
  await expect(answer).not.toContainText(ANSWER[2][1]);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  await expect(answer).toContainText(ANSWER[2][1]);
  await expect(page.getByText("この回答は生成AIが作成したもので、誤りを含む可能性があります。")).toBeVisible();
});

test("引用した文の終わりに印を付け、出典カードに分野、所管、更新日、鮮度を表示する", async ({ page }) => {
  await page.goto("/");
  await submit(page, QUESTION);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");

  await expect(page.getByTestId("answer")).toContainText("妊娠の届出をしてください。［1］");
  await expect(page.getByTestId("answer")).toContainText("母子健康手帳が交付されます。［2］");
  const sources = page.getByTestId("source");
  await expect(sources).toHaveCount(2);
  await expect(sources.nth(0)).toContainText("［1］ FAQ A-1：妊娠をしたときに必要な手続を教えてください。");
  await expect(sources.nth(0)).toContainText("子育て");
  await expect(sources.nth(0)).toContainText("こども家庭庁");
  await expect(sources.nth(0)).toContainText("2026-12-02");
  await expect(sources.nth(0)).toContainText("🟢 新しい情報");
  await expect(sources.nth(1).getByRole("link", { name: "母子健康手帳について" })).toHaveAttribute("href", "https://www.cfa.go.jp/policies/boshihoken/techou");
  await expect(sources.nth(1)).toContainText("🔴 古い情報の可能性があります");
});

test("関連する質問を3件表示し、押すとその質問で回答する", async ({ page }) => {
  await page.goto("/");
  await submit(page, QUESTION);

  const related = page.getByRole("region", { name: "関連する質問" }).getByRole("button");
  await expect(related).toHaveText(["妊娠届は本人でなくても届出できますか。", "母子健康手帳はどこで受け取れますか。", "妊婦健康診査の費用は助成されますか。"]);
  await related.nth(1).click();

  await expect(page.getByLabel("質問", { exact: true })).toHaveValue("母子健康手帳はどこで受け取れますか。");
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
});

test("相談の範囲外の質問には、生成AIの回答ではなく窓口を案内する", async ({ page }) => {
  await page.goto("/");
  await submit(page, "近所のおいしいラーメン屋を教えて");

  await expect(page.getByTestId("no-answer")).toContainText("公式の情報からお答えできませんでした");
  await expect(page.getByRole("link", { name: "行政相談（総務省）" })).toBeVisible();
  await expect(page.getByTestId("answer")).toHaveCount(0);
});

test("生成AIが答えられないと判断したときは、窓口を案内する", async ({ page }) => {
  await page.goto("/");
  await submit(page, "飼い犬の登録はどこでする？");

  await expect(page.getByTestId("no-answer")).toBeVisible();
  await expect(page.getByTestId("answer")).toHaveCount(0);
});

test("生成AIで回答を作れなかったときは、関係しそうな FAQ を表示する", async ({ page }) => {
  await page.goto("/");
  await submit(page, "エラーになる質問");

  const fallback = page.getByTestId("fallback");
  await expect(fallback).toContainText("回答を作成できなかったため");
  await fallback.getByText("妊娠をしたときに必要な手続を教えてください。").click();
  await expect(fallback).toContainText("お住まいの市区町村に妊娠の届出をしてください。");
});

test("検索に失敗したときは、エラーを知らせる", async ({ page }) => {
  await page.goto("/");
  await submit(page, "検索エラーになる質問");

  await expect(page.getByRole("alert")).toHaveText(/回答を作成できませんでした/);
  await expect(page.getByTestId("answer")).toHaveCount(0);
});

test("回答の Markdown の太字は表示し、HTML は表示も実行もしない", async ({ page }) => {
  await page.goto("/");
  const title = await page.title();
  await submit(page, "HTMLを含む回答");

  const answer = page.getByTestId("answer");
  await expect(answer.locator("strong")).toHaveText("大切な点");
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  await expect(answer.locator("img")).toHaveCount(0);
  expect(await page.title()).toBe(title);
});

test("質問は500文字までしか入力できず、文字数を表示する", async ({ page }) => {
  await page.goto("/");
  const input = page.getByLabel("質問", { exact: true });
  await input.fill("あ".repeat(501));

  await expect(input).toHaveValue("あ".repeat(500));
  await expect(page.getByText("500/500文字")).toBeVisible();
});

test("アクセシビリティの問題がない（回答と出典の表示後も含む）", async ({ page }) => {
  await page.goto("/");
  expect((await axe(page)).violations).toEqual([]);

  await submit(page, QUESTION);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  expect((await axe(page)).violations).toEqual([]);
});

test("画面にセキュリティヘッダを付ける", async ({ request }) => {
  const headers = (await request.get("/")).headers();

  expect(headers["content-security-policy"]).toContain("default-src 'self'");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
});

test("API の応答にもセキュリティヘッダを付ける", async ({ request }) => {
  const res = await request.post("/api/ask", { data: { question: "" } });

  expect(res.status()).toBe(400);
  expect(res.headers()["x-content-type-options"]).toBe("nosniff");
});

test("/api/ 以下は画面ではなく API が応答する", async ({ page }) => {
  const res = await page.goto("/api/unknown");

  expect(res?.status()).toBe(404);
  expect(res?.headers()["content-type"]).not.toContain("text/html");
});

test("画面のパス以外の URL でも画面を返す", async ({ page }) => {
  const res = await page.goto("/terms");

  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});
