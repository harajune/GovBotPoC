import { Refused } from "./ask";

// サイトキーが渡されないときは、Turnstile のテスト用のサイトキー（必ず成功する）を使う。
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? "1x00000000000000000000AA";
const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type RenderOptions = {
  sitekey: string;
  action: string;
  language: string;
  retry: "never";
  callback: (token: string) => void;
  "error-callback": () => boolean;
};
type Turnstile = { render: (container: HTMLElement, options: RenderOptions) => string; remove: (widgetId: string) => void };

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let script: Promise<Turnstile> | null = null;

function loadTurnstile(): Promise<Turnstile> {
  script ??= new Promise<Turnstile>((resolve, reject) => {
    const element = document.createElement("script");
    element.src = SCRIPT_URL;
    element.async = true;
    element.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile を読み込めませんでした。")));
    element.onerror = () => reject(new Error("Turnstile を読み込めませんでした。"));
    document.head.append(element);
  }).catch((error: unknown) => {
    script = null;
    throw error;
  });
  return script;
}

// Turnstile で人による操作かを確かめ、セッションを得る。確かめている間は container に Turnstile を表示する。
export async function startSession(container: HTMLElement): Promise<void> {
  try {
    const turnstile = await loadTurnstile();
    let widgetId = "";
    const token = await new Promise<string>((resolve, reject) => {
      widgetId = turnstile.render(container, {
        sitekey: SITE_KEY,
        action: "session",
        language: "ja",
        retry: "never",
        callback: resolve,
        "error-callback": () => {
          reject(new Error("Turnstile で確かめられませんでした。"));
          return true;
        },
      });
    }).finally(() => widgetId && turnstile.remove(widgetId));

    const res = await fetch("/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (error) {
    throw new Refused("turnstile", error instanceof Error ? error.message : undefined);
  }
}
