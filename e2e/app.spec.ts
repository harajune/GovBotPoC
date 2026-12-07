import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ANSWER_CHUNKS } from "./fixtures.ts";

async function submit(page: Page, question: string) {
  await page.getByLabel("質問", { exact: true }).fill(question);
  await page.getByRole("button", { name: "送信" }).click();
}

function axe(page: Page) {
  return new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
}

test("質問を送ると、回答が少しずつ表示され、表示し終えたことを知らせる", async ({ page }) => {
  await page.goto("/");
  await submit(page, "妊娠したらどんな手続をする？");

  const answer = page.getByTestId("answer");
  await expect(answer).toContainText(ANSWER_CHUNKS[0]);
  await expect(answer).not.toContainText(ANSWER_CHUNKS[2]);
  await expect(answer).toHaveText(ANSWER_CHUNKS.join(""));
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  await expect(page.getByText("この回答は生成AIが作成したもので、誤りを含む可能性があります。")).toBeVisible();
});

test("回答を作成できなかったときは、エラーを知らせる", async ({ page }) => {
  await page.goto("/");
  await submit(page, "エラーになる質問");

  await expect(page.getByRole("alert")).toHaveText(/回答を作成できませんでした/);
  await expect(page.getByTestId("answer")).toHaveCount(0);
});

test("質問は500文字までしか入力できず、文字数を表示する", async ({ page }) => {
  await page.goto("/");
  const input = page.getByLabel("質問", { exact: true });
  await input.fill("あ".repeat(501));

  await expect(input).toHaveValue("あ".repeat(500));
  await expect(page.getByText("500/500文字")).toBeVisible();
});

test("アクセシビリティの問題がない（回答の表示後も含む）", async ({ page }) => {
  await page.goto("/");
  expect((await axe(page)).violations).toEqual([]);

  await submit(page, "妊娠したらどんな手続をする？");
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
