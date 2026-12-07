import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Cloudflare Access の代わりのサーバーからトークンを得て、Access と同じヘッダに付ける。
async function signIn(page: Page) {
  const token = await (await fetch("http://127.0.0.1:8789/token")).text();
  await page.setExtraHTTPHeaders({ "cf-access-jwt-assertion": token });
}

async function ask(page: Page, question: string) {
  await page.getByLabel("質問", { exact: true }).fill(question);
  await page.getByRole("button", { name: "送信" }).click();
}

async function showPeriod(page: Page, from: string, to: string) {
  await page.getByLabel("開始日").fill(from);
  await page.getByLabel("終了日").fill(to);
  await page.getByRole("button", { name: "表示" }).click();
  await expect(page.getByRole("rowheader", { name: from })).toBeVisible();
}

test("Cloudflare Access のトークンがなければ、管理画面のデータを表示しない", async ({ page, request }) => {
  await page.goto("/admin");

  await expect(page.getByRole("alert")).toHaveText("管理画面を使う権限がありません。");
  await expect(page.getByRole("region", { name: "日ごとの KPI" })).toHaveCount(0);
  for (const path of ["/api/admin/summary", "/api/admin/interactions"]) {
    expect((await request.get(path)).status()).toBe(403);
  }
});

test("期間を選ぶと、日ごとの KPI と利用料、分野ごとの件数を表示する", async ({ page }) => {
  await signIn(page);
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: /^今日（\d{4}-\d{2}-\d{2}）の生成AIの利用料$/ })).toBeVisible();
  await expect(page.getByText("1,000円")).toBeVisible();

  await showPeriod(page, "2026-11-01", "2026-11-02");

  const daily = page.getByRole("region", { name: "日ごとの KPI" });
  await expect(daily.getByRole("row", { name: /2026-11-01/ }).getByRole("cell")).toHaveText(
    ["4", "25.0%", "2", "50.0%", "6円", "2円", "4,500", "900", "1.0秒", "1.2秒", "33.3%", "0", "0", "0"],
  );
  await expect(daily.getByRole("row", { name: /2026-11-02/ }).getByRole("cell")).toHaveText(["0", "—", "0", "—", "0円", "—", "0", "0", "—", "—", "—", "0", "0", "0"]);
  await expect(page.getByRole("region", { name: "分野ごとの質問" }).getByRole("row")).toHaveText(["分野件数", "子育て2", "分野なし1", "防災・災害対応1"]);
  await expect(page.getByRole("status")).toHaveText("4件を表示しています。");
});

test("期間を選び直したあとに、前の期間の読み込みが終わっても、選び直した期間を表示し続ける", async ({ page }) => {
  await signIn(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === "/api/admin/summary" && !url.searchParams.has("from"),
    async (route) => {
      await held;
      await route.continue();
    },
  );
  await page.goto("/admin");
  await showPeriod(page, "2026-11-01", "2026-11-02");

  const first = page.waitForResponse((res) => new URL(res.url()).pathname === "/api/admin/summary" && !new URL(res.url()).searchParams.has("from"));
  release();
  await first;
  // 前の期間の結果が表示に反映されるのを待つ。
  await page.waitForTimeout(500);

  await expect(page.getByRole("region", { name: "日ごとの KPI" }).getByRole("rowheader")).toHaveText(["2026-11-01", "2026-11-02"]);
  await expect(page.getByLabel("開始日")).toHaveValue("2026-11-01");
});

test("質問した記録を、個人情報を伏せた形と、送ったフィードバックとともに検索できる", async ({ page }) => {
  const keyword = `記録の確認${Date.now()}`;
  await page.goto("/");
  await page.getByRole("button", { name: "同意して始める" }).click();
  // キーワードに合わない記録も作る。
  await ask(page, "おいしいラーメン屋を教えて");
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  await ask(page, `${keyword}：090-1234-5678 の者です。妊娠したらどんな手続をする？`);
  await page.getByRole("button", { name: "解決しなかった" }).click();
  await expect(page.getByText("ご回答ありがとうございました。")).toBeVisible();

  await signIn(page);
  await page.goto("/admin");
  await page.getByLabel("キーワード（質問と回答）").fill(keyword);
  await page.getByRole("button", { name: "検索" }).click();

  const log = page.getByTestId("log");
  await expect(log).toHaveCount(1);
  await expect(log).toContainText(`${keyword}：［電話番号］ の者です。妊娠したらどんな手続をする？`);
  await expect(log).toContainText("回答した・子育て・解決しなかった");
  await log.getByText(keyword).click();
  await expect(log).toContainText("妊娠の届出をしてください。");
  await expect(log).toContainText("faq:A-1、page:p1");
});

test("記録を結果とフィードバックで絞り込める", async ({ page }) => {
  await signIn(page);
  await page.goto("/admin");
  await showPeriod(page, "2026-11-01", "2026-11-01");

  await page.getByLabel("結果").selectOption({ label: "回答できなかった" });
  await page.getByRole("button", { name: "検索" }).click();
  await expect(page.getByTestId("log")).toHaveText([/おいしいラーメン屋を教えて/]);

  await page.getByLabel("結果").selectOption({ label: "すべて" });
  await page.getByLabel("フィードバック").selectOption({ label: "解決した" });
  await page.getByRole("button", { name: "検索" }).click();
  await expect(page.getByTestId("log")).toHaveText([/妊娠届はどこに出しますか/]);
});

test("管理画面にアクセシビリティの問題がない（記録を開いたときも含む）", async ({ page }) => {
  await signIn(page);
  await page.goto("/admin");
  await showPeriod(page, "2026-11-01", "2026-11-02");
  await page.getByTestId("log").first().locator("summary").click();

  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();

  expect(violations).toEqual([]);
});
