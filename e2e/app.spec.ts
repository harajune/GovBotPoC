import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { AMBIGUOUS, ANSWER, CLARIFY } from "./fixtures.ts";

const QUESTION = "妊娠したらどんな手続をする？";

// 画面を開き、利用規約に同意する。
async function open(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "同意して始める" }).click();
}

async function submit(page: Page, question: string) {
  await page.getByLabel("質問", { exact: true }).fill(question);
  await page.getByRole("button", { name: "送信" }).click();
}

// 会話の往復（質問とその回答）。
const exchanges = (page: Page) => page.getByTestId("exchange");
const askedIn = (exchange: ReturnType<typeof exchanges>) => exchange.getByRole("heading", { level: 2 });

function axe(page: Page) {
  return new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
}

test("質問を送ると、分野と回答が少しずつ表示され、表示し終えたことを知らせる", async ({ page }) => {
  await open(page);
  await submit(page, QUESTION);

  await expect(page.getByText("子育ての質問として回答しています。")).toBeVisible();
  const answer = page.getByTestId("answer");
  await expect(answer).toContainText(ANSWER[0][0]);
  await expect(answer).not.toContainText(ANSWER[2][1]);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  await expect(answer).toContainText(ANSWER[2][1]);
});

test("回答は、出典の公式の情報をもとに GovBot PoC が生成AIで作成したもの（加工したことと、その主体）であることを示す", async ({ page }) => {
  await open(page);
  await submit(page, QUESTION);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");

  await expect(page.getByText("この回答は、出典の公式の情報をもとにGovBot PoCが生成AIで作成したもので、誤りを含む可能性があります。")).toBeVisible();
});

test("引用した文の終わりに印を付け、出典カードに分野、所管、更新日を表示する。鮮度は表示せず、古い出典にだけ所管のサイトで確かめるよう添える", async ({ page }) => {
  await open(page);
  await submit(page, QUESTION);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");

  await expect(page.getByTestId("answer")).toContainText("妊娠の届出をしてください。［1］");
  await expect(page.getByTestId("answer")).toContainText("母子健康手帳が交付されます。［2］");
  const sources = page.getByTestId("source");
  await expect(sources).toHaveCount(2);
  await expect(sources.nth(0)).toContainText("［1］ FAQ A-1：妊娠をしたときに必要な手続を教えてください。");
  await expect(sources.nth(0)).toContainText("子育て・こども家庭庁・更新日 2026-12-02");
  await expect(sources.nth(0)).not.toContainText("最新の情報は");
  await expect(sources.nth(1).getByRole("link", { name: "母子健康手帳について" })).toHaveAttribute("href", "https://www.cfa.go.jp/policies/boshihoken/techou");
  await expect(sources.nth(1)).toContainText("子育て・こども家庭庁・更新日 2019-04-01");
  await expect(sources.nth(1)).toContainText("最新の情報は、こども家庭庁のサイトでお確かめください。");
  await expect(sources.filter({ hasText: /🟢|🟡|🔴|新しい情報|古い情報/ })).toHaveCount(0);
});

test("出典カードは、題名と分野・所管・更新日の2行（古い出典は案内を足した3行）に詰めて表示する", async ({ page }) => {
  await open(page);
  await submit(page, QUESTION);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");

  // 1行は 16px × 1.3。上下の余白と枠線を 24px までとする。
  const heightOf = async (index: number) => (await page.getByTestId("source").nth(index).boundingBox())!.height;
  expect(await heightOf(0)).toBeLessThanOrEqual(2 * 16 * 1.3 + 24);
  expect(await heightOf(1)).toBeLessThanOrEqual(3 * 16 * 1.3 + 24);
});

test("FAQ の出典カードを押すと、FAQ の回答の原文を表示する", async ({ page }) => {
  await open(page);
  await submit(page, QUESTION);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");

  const faq = page.getByTestId("source").nth(0);
  const original = faq.getByText("妊娠したら、お住まいの市区町村に妊娠の届出をしてください。");
  await expect(original).toBeHidden();
  await faq.getByText("FAQ A-1").click();
  await expect(original).toBeVisible();
});

test("関連する質問を3件表示し、押すとその質問で回答する", async ({ page }) => {
  await open(page);
  await submit(page, QUESTION);

  const related = page.getByRole("region", { name: "関連する質問" }).getByRole("button");
  await expect(related).toHaveText(["妊娠届は本人でなくても届出できますか。", "母子健康手帳はどこで受け取れますか。", "妊婦健康診査の費用は助成されますか。"]);
  await related.nth(1).click();

  await expect(askedIn(exchanges(page).nth(1))).toHaveText("質問：母子健康手帳はどこで受け取れますか。");
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
});

test("聞き返しの選択肢を押すと、元の質問を付けずに選んだ選択肢だけで質問し、回答する。聞き返しは会話に残る", async ({ page }) => {
  await open(page);
  await submit(page, AMBIGUOUS);

  const clarify = page.getByRole("region", { name: CLARIFY.question });
  await expect(clarify.getByRole("button")).toHaveText(CLARIFY.options);
  await clarify.getByRole("button", { name: CLARIFY.options[1] }).click();

  await expect(askedIn(exchanges(page).nth(1))).toHaveText(`質問：${CLARIFY.options[1]}`);
  await expect(exchanges(page).nth(1).getByTestId("answer")).toContainText(ANSWER[0][0]);
  await expect(exchanges(page).nth(0).getByRole("region", { name: CLARIFY.question })).toBeVisible();
});

test("続けて質問すると、それまでの質問と回答が会話として順に残り、前の質問を踏まえて回答する", async ({ page }) => {
  await open(page);
  await submit(page, QUESTION);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");

  await submit(page, "それはどこに出すの？");

  await expect(page.getByLabel("質問", { exact: true })).toHaveValue("");
  await expect(exchanges(page)).toHaveCount(2);
  await expect(askedIn(exchanges(page).nth(0))).toHaveText(`質問：${QUESTION}`);
  await expect(exchanges(page).nth(0).getByTestId("answer")).toContainText(ANSWER[2][1]);
  await expect(askedIn(exchanges(page).nth(1))).toHaveText("質問：それはどこに出すの？");
  await expect(exchanges(page).nth(1).getByTestId("answer")).toContainText(`${QUESTION}」に続けて答えます。`);
});

test("会話を読み返している間も入力欄は画面の下に見えていて、読んでいる位置のまま入力でき、送ると新しい質問が見えるまでスクロールする", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await open(page);
  await submit(page, QUESTION);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByRole("button", { name: "送信" })).toBeInViewport();
  // Playwright の fill はページをスクロールするので、キーボードで入力して送る。
  await page.getByLabel("質問", { exact: true }).focus();
  await page.keyboard.insertText("それはどこに出すの？");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.keyboard.press("Enter");

  await expect(askedIn(exchanges(page).nth(1))).toBeInViewport();
});

test("会話の中をキーボードで移っても、フォーカスした要素が画面の下の入力欄に隠れない", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await open(page);
  await submit(page, QUESTION);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");

  const formTop = async () => (await page.locator("form").boundingBox())!.y;
  const focused = () => page.evaluate(() => ({ inForm: !!document.activeElement?.closest("form"), bottom: document.activeElement!.getBoundingClientRect().bottom }));

  // 画面の上から、Tab で入力欄に着くまで順に移る。
  await page.getByRole("heading", { level: 1 }).click();
  let inForm = false;
  for (let i = 0; i < 20 && !inForm; i++) {
    await page.keyboard.press("Tab");
    const element = await focused();
    inForm = element.inForm;
    if (!inForm) expect(element.bottom).toBeLessThanOrEqual(await formTop());
  }
  expect(inForm).toBe(true);

  // 画面の上を読んでいるときに、入力欄から Shift+Tab で会話に戻る。
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByLabel("質問", { exact: true }).focus();
  await page.keyboard.press("Shift+Tab");
  const back = await focused();
  expect(back.inForm).toBe(false);
  expect(back.bottom).toBeLessThanOrEqual(await formTop());
});

test("相談の範囲外の質問には、生成AIの回答ではなく窓口を案内する", async ({ page }) => {
  await open(page);
  await submit(page, "近所のおいしいラーメン屋を教えて");

  await expect(page.getByTestId("no-answer")).toContainText("公式の情報からお答えできませんでした");
  await expect(page.getByRole("link", { name: "行政相談（総務省）" })).toBeVisible();
  await expect(page.getByTestId("answer")).toHaveCount(0);
});

test("生成AIが答えられないと判断したときは、窓口を案内する", async ({ page }) => {
  await open(page);
  await submit(page, "飼い犬の登録はどこでする？");

  await expect(page.getByTestId("no-answer")).toBeVisible();
  await expect(page.getByTestId("answer")).toHaveCount(0);
});

test("生成AIで回答を作れなかったときは、関係しそうな FAQ を表示する", async ({ page }) => {
  await open(page);
  await submit(page, "エラーになる質問");

  const fallback = page.getByTestId("fallback");
  await expect(fallback).toContainText("回答を作成できなかったため");
  await fallback.getByText("妊娠をしたときに必要な手続を教えてください。").click();
  await expect(fallback).toContainText("お住まいの市区町村に妊娠の届出をしてください。");
});

test("検索に失敗したときは、エラーを知らせる", async ({ page }) => {
  await open(page);
  await submit(page, "検索エラーになる質問");

  await expect(page.getByRole("alert")).toHaveText(/回答を作成できませんでした/);
  await expect(page.getByTestId("answer")).toHaveCount(0);
});

test("回答の Markdown の太字は表示し、HTML は表示も実行もしない", async ({ page }) => {
  await open(page);
  const title = await page.title();
  await submit(page, "HTMLを含む回答");

  const answer = page.getByTestId("answer");
  await expect(answer.locator("strong")).toHaveText("大切な点");
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  await expect(answer.locator("img")).toHaveCount(0);
  expect(await page.title()).toBe(title);
});

test("質問は500文字までしか入力できず、文字数を表示する", async ({ page }) => {
  await open(page);
  const input = page.getByLabel("質問", { exact: true });
  await input.fill("あ".repeat(501));

  await expect(input).toHaveValue("あ".repeat(500));
  await expect(page.getByText("500/500文字")).toBeVisible();
});

test("アクセシビリティの問題がない（同意の画面、回答と出典の表示後、会話が続いた後も含む）", async ({ page }) => {
  await page.goto("/");
  expect((await axe(page)).violations).toEqual([]);

  await page.getByRole("button", { name: "同意して始める" }).click();
  await submit(page, QUESTION);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  expect((await axe(page)).violations).toEqual([]);

  await submit(page, "それはどこに出すの？");
  await expect(exchanges(page).nth(1).getByTestId("answer")).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  const results = await axe(page);
  expect(results.violations).toEqual([]);
  // axe は、aria で参照する id の重複を、違反ではなく要確認として返す。
  expect(results.incomplete.filter((r) => r.id === "duplicate-id-aria")).toEqual([]);
});

test("画面にセキュリティヘッダを付ける", async ({ request }) => {
  const headers = (await request.get("/")).headers();

  expect(headers["content-security-policy"]).toContain("default-src 'self'");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
});

test("API は自サイトの画面以外からの要求を断り、その応答にもセキュリティヘッダを付ける", async ({ request }) => {
  const res = await request.post("/api/ask", { data: { question: "保険証をなくしました" } });

  expect(res.status()).toBe(403);
  expect(await res.json()).toEqual({ error: "forbidden" });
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

test("初めて使うときは利用規約への同意を求め、同意するまで質問できない。同意は次に開いたときも引き継ぐ", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "ご利用の前に" })).toBeVisible();
  await expect(page.getByText("入力した質問は、回答を作成するため、生成AIのAPI（Anthropic社のClaude）に送られます。")).toBeVisible();
  await expect(page.getByLabel("質問", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "同意して始める" }).click();
  await expect(page.getByLabel("質問", { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("質問", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "ご利用の前に" })).toHaveCount(0);
});

test("利用規約のページで、質問を生成AIに送ることと、質問と回答を記録することを示す", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "利用規約" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("利用規約");
  await expect(page.getByText("生成AIのAPI（Anthropic社のClaude）に送られます")).toBeVisible();
  await expect(page.getByText("質問と回答は、サービスの改善と評価のために記録し")).toBeVisible();
});

test("Turnstile で確かめられないときは、やり直し方と窓口を案内し、送り直せば確かめ直して回答する", async ({ page }) => {
  await page.route("https://challenges.cloudflare.com/**", (route) => route.abort());
  await open(page);
  await submit(page, QUESTION);

  await expect(page.getByRole("alert")).toHaveText(/人による操作か確かめられませんでした/);
  await expect(page.getByRole("link", { name: "行政相談（総務省）" })).toBeVisible();

  await page.unroute("https://challenges.cloudflare.com/**");
  await page.getByRole("button", { name: "送信" }).click();
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  await expect(page.getByTestId("answer")).toContainText(ANSWER[0][0]);
});

test("セッションの期限が切れていたら、確かめ直してから回答する", async ({ page }) => {
  const sessions: string[] = [];
  page.on("response", (res) => res.url().endsWith("/api/session") && sessions.push(String(res.status())));
  let expired = true;
  await page.route("**/api/ask", async (route) => {
    if (!expired) return route.fallback();
    expired = false;
    await route.fulfill({ status: 401, json: { error: "session" } });
  });
  await open(page);
  await submit(page, "近所のおいしいラーメン屋を教えて");

  await expect(page.getByTestId("no-answer")).toBeVisible();
  expect(sessions).toEqual(["204", "204"]);
});

test("短い時間に続けて質問しすぎたときは、少し待つよう案内する", async ({ page }) => {
  await open(page);
  for (let i = 0; i < 5; i++) {
    await submit(page, "近所のおいしいラーメン屋を教えて");
    await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  }

  await submit(page, "近所のおいしいラーメン屋を教えて");

  await expect(page.getByRole("alert")).toHaveText(/1分ほど待ってから/);
});

test("1日に質問できる数の上限に達したときは、窓口を案内する", async ({ page }) => {
  await page.route("**/api/ask", (route) => route.fulfill({ status: 429, json: { error: "daily_limit" } }));
  await open(page);
  await submit(page, QUESTION);

  await expect(page.getByRole("alert")).toHaveText(/1日に質問できる数の上限に達しました/);
  await expect(page.getByRole("link", { name: "行政相談（総務省）" })).toBeVisible();
});

test("その日の生成AIの利用量が上限に達したときは、そのことを示し、関係しそうな FAQ を表示する", async ({ page }) => {
  const sse = (event: string, data: object) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const faq = { id: "A-1", category: "子育て", question: "妊娠をしたときに必要な手続を教えてください。", answer: "お住まいの市区町村に妊娠の届出をしてください。", department: "" };
  await page.route("**/api/ask", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: [sse("meta", { category: "子育て", relatedFaqs: [faq] }), sse("fallback", { reason: "budget" }), sse("done", { sources: [] })].join(""),
    }),
  );
  await open(page);
  await submit(page, QUESTION);

  const fallback = page.getByTestId("fallback");
  await expect(fallback).toContainText("本日の生成AIの利用量が上限に達し");
  await expect(fallback.getByText(faq.question)).toBeVisible();
  await expect(page.getByTestId("answer")).toHaveCount(0);
});

test("回答の下で、解決したかを送れる", async ({ page }) => {
  await open(page);
  await submit(page, QUESTION);
  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");

  await page.getByRole("button", { name: "解決した", exact: true }).click();

  await expect(page.getByText("ご回答ありがとうございました。")).toBeVisible();
  await expect(page.getByRole("button", { name: "解決した", exact: true })).toHaveCount(0);
});

test("回答できなかったときは、解決したかを尋ねない", async ({ page }) => {
  await open(page);
  await submit(page, "おいしいラーメン屋を教えて");

  await expect(page.getByRole("status")).toHaveText("回答を表示しました。");
  await expect(page.getByText("この回答で解決しましたか？")).toHaveCount(0);
});
