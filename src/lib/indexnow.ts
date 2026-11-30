import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { SITE_URL } from "@/lib/site";

// IndexNow（Bing・Yandex・Naver 等が対応）へ URL の追加・更新・削除を通知する。
// Bing の検索インデックスは ChatGPT 検索や Copilot の情報源にもなるため、
// 公開ページを更新したらすぐに通知して反映を早める。
// INDEXNOW_KEY が未設定、またはローカル環境では何もしない。

const ENDPOINT = "https://api.indexnow.org/indexnow";
export const INDEXNOW_KEY_PATH = "/indexnow-key.txt";

function isEnabled(): boolean {
  return !!process.env.INDEXNOW_KEY && /^https:\/\//.test(SITE_URL) && !SITE_URL.includes("localhost");
}

export async function submitToIndexNow(paths: string[]): Promise<void> {
  if (!isEnabled() || paths.length === 0) return;
  const host = new URL(SITE_URL).host;
  const urlList = [...new Set(paths)].map((p) => new URL(p.endsWith("/") ? p : `${p}/`, SITE_URL).toString());
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host, key: process.env.INDEXNOW_KEY, keyLocation: `${SITE_URL}${INDEXNOW_KEY_PATH}`, urlList }),
    });
    if (!res.ok && res.status !== 202) console.warn(`[indexnow] ${res.status} ${await res.text().catch(() => "")}`);
  } catch (e) {
    console.warn("[indexnow] failed", e);
  }
}

/** 公開ページのキャッシュを再生成し、レスポンス返却後に IndexNow へ通知する */
export function revalidateAndNotify(path: string): void {
  revalidatePath(path);
  after(() => submitToIndexNow([path]));
}
