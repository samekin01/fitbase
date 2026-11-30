// 料金データ抽出（試験・本番共通）
//
// ジムの公式サイトから料金ページを探して読み、Claude でプランを構造化して取り出す。
// 取り出した金額は、実際に読んだページの文章に含まれているかを機械的に照合する。
//
// 使い方（fitbase/ で実行）。どの段階も途中で止まっても再実行で続きから進む。
//   node scripts/prices/extract.mjs crawl   --out ../price-data/full   公式サイトを読んで本文を保存（AIなし）
//   node scripts/prices/extract.mjs submit  --out ../price-data/full   未処理分を Batch API に送る
//   node scripts/prices/extract.mjs collect --out ../price-data/full   Batch の結果を回収
//   node scripts/prices/extract.mjs direct  --out ../price-data/full   未処理・失敗分を通常の API で処理（再試行用）
//   node scripts/prices/extract.mjs verify  --out ../price-data/full   照合して results.json を作る
//   crawl に --sample 50 を付けると試験用に50件だけ選ぶ。
//
// DB には書き込まない（書き込みは apply.mjs）。

import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";

// ---------------------------------------------------------------
// 設定
// ---------------------------------------------------------------
const COMMAND = process.argv[2];
const args = Object.fromEntries(
  process.argv.slice(3).reduce((acc, a, i, arr) => {
    if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1]?.startsWith("--") || arr[i + 1] == null ? "1" : arr[i + 1]]);
    return acc;
  }, []),
);
const OUT = path.resolve(args.out ?? "../price-data/full");
const PAGES_DIR = path.join(OUT, "pages");
const RAW_DIR = path.join(OUT, "raw");
const MODEL = args.model ?? "claude-opus-5-5";
const CONCURRENCY = Number(args.concurrency ?? 8);
const PRICE_IN = 4 / 1e6; // Claude Opus 5.5 入力 $/token（Batch はこの半額）
const PRICE_OUT = 20 / 1e6; // 出力 $/token
const UA = "FitBaseBot/1.0 (+https://fitbase.jp/about/)";
const PAGE_CHAR_LIMIT = 9000;
const MAX_PRICE_PAGES = 2;

for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const anthropic = new Anthropic();

// ---------------------------------------------------------------
// 対象ジムの選定
// ---------------------------------------------------------------
async function loadGyms() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("gyms")
      .select("id, name, slug, address, website_url, admission_fee, monthly_fee_min, total_price_min, has_trial, trial_fee")
      .eq("status", "published")
      .not("website_url", "is", null)
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}

// 決まった順序の疑似乱数（再実行しても同じ50件になる）
function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function pickSample(gyms, n) {
  // 料金の値がおかしかったジム・パーソナル以外と思われるジムを必ず含める
  const must = [/chocozap/i, /ダンベル小町/, /pulau/i, /BEYOND/i, /ASPI/i, /スポルターズ/, /LeXy/i, /ファディー|FURDI/i, /グランフィット/];
  const picked = new Map();
  for (const re of must) {
    const g = gyms.find((x) => re.test(x.name) && !picked.has(x.id));
    if (g) picked.set(g.id, g);
  }
  const rand = seeded(20261130);
  const rest = gyms.filter((g) => !picked.has(g.id)).map((g) => [rand(), g]).sort((a, b) => a[0] - b[0]);
  for (const [, g] of rest) {
    if (picked.size >= n) break;
    picked.set(g.id, g);
  }
  return [...picked.values()];
}

// ---------------------------------------------------------------
// 取得（robots.txt を守り、文字コードを判定してテキスト化）
// ---------------------------------------------------------------
const robotsCache = new Map();

async function robotsAllows(url) {
  const u = new URL(url);
  if (!robotsCache.has(u.origin)) {
    let rules = [];
    try {
      const res = await fetch(`${u.origin}/robots.txt`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
      if (res.ok) rules = parseRobots(await res.text());
    } catch {}
    robotsCache.set(u.origin, rules);
  }
  const p = u.pathname + u.search;
  let best = null;
  for (const r of robotsCache.get(u.origin)) {
    if (r.path && p.startsWith(r.path) && (!best || r.path.length > best.path.length)) best = r;
  }
  return !best || best.allow;
}

function parseRobots(txt) {
  // User-agent: * と FitBaseBot のグループだけを見る
  const rules = [];
  let applies = false;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      if (!lastWasAgent) applies = false;
      if (val === "*" || /fitbasebot/i.test(val)) applies = true;
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!applies) continue;
    if (key === "disallow" && val) rules.push({ path: val.replace(/\*.*$/, ""), allow: false });
    if (key === "allow" && val) rules.push({ path: val.replace(/\*.*$/, ""), allow: true });
  }
  return rules;
}

// 同じサイトへは1秒以上あけてアクセスし、同じ URL は一度だけ取得する（チェーン店の共通料金ページなど）
const hostNext = new Map();
const pageCache = new Map();

async function politeWait(host) {
  const now = Date.now();
  const at = Math.max(now, hostNext.get(host) ?? 0);
  hostNext.set(host, at + 1000);
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

function fetchHtml(url) {
  const key = url.replace(/#.*$/, "");
  if (!pageCache.has(key)) {
    pageCache.set(key, fetchHtmlOnce(key));
    if (pageCache.size > 300) pageCache.delete(pageCache.keys().next().value); // メモリを使いすぎないよう古いものから捨てる
  }
  return pageCache.get(key);
}

async function fetchHtmlOnce(url) {
  if (!(await robotsAllows(url))) return { ok: false, error: "robots.txt で禁止" };
  await politeWait(new URL(url).hostname);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, "Accept-Language": "ja,en;q=0.5", Accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const type = res.headers.get("content-type") ?? "";
    if (type && !/html|xml/i.test(type)) return { ok: false, error: `HTML以外 (${type})` };
    const buf = Buffer.from(await res.arrayBuffer());
    let charset = type.match(/charset=([\w-]+)/i)?.[1];
    if (!charset) charset = buf.subarray(0, 4000).toString("latin1").match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1];
    let html;
    try {
      html = new TextDecoder(normalizeCharset(charset)).decode(buf);
    } catch {
      html = buf.toString("utf8");
    }
    return { ok: true, url: res.url || url, html };
  } catch (e) {
    return { ok: false, error: e.name === "TimeoutError" ? "タイムアウト" : String(e.message ?? e).slice(0, 80) };
  }
}

function normalizeCharset(c) {
  if (!c) return "utf-8";
  const l = c.toLowerCase();
  if (/shift.?jis|sjis|x-sjis|windows-31j|cp932/.test(l)) return "shift_jis";
  if (/euc.?jp/.test(l)) return "euc-jp";
  return l;
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&yen;/g, "¥")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function htmlToText(html) {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<head[\s\S]*?<\/head>/i, " ")
    .replace(/<img[^>]*alt=["']([^"']+)["'][^>]*>/gi, " $1 ")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|dt|dd|section|article|table|ul|ol)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  s = decodeEntities(s);
  const lines = [];
  for (const raw of s.split("\n")) {
    const line = raw.replace(/[ \t　]+/g, " ").replace(/\s*\|\s*(\|\s*)+/g, " | ").trim();
    if (!line || line === "|") continue;
    if (lines[lines.length - 1] === line) continue;
    lines.push(line);
  }
  return lines.join("\n");
}

/** 長いページは「円」「¥」「税」を含む行とその前後を優先して残す */
function trimText(text, limit) {
  if (text.length <= limit) return text;
  const lines = text.split("\n");
  const keep = new Set();
  lines.forEach((l, i) => {
    if (/[0-9０-９][0-9０-９,，.]*\s*(円|万)|[¥￥]\s*[0-9０-９]|税(込|抜|別)/.test(l)) {
      for (let j = Math.max(0, i - 4); j <= Math.min(lines.length - 1, i + 2); j++) keep.add(j);
    }
  });
  let out = "";
  let prev = -2;
  for (let i = 0; i < lines.length; i++) {
    if (!keep.has(i)) continue;
    const add = (i === prev + 1 ? "" : "…\n") + lines[i] + "\n";
    if (out.length + add.length > limit) break;
    out += add;
    prev = i;
  }
  return out.length > 500 ? out : text.slice(0, limit);
}

const STRONG = /料金|価格|プラン|コース|月額|費用|price|pricing|plan|fee|cost/i;
const WEAK = /system|menu|メニュー|入会|体験|trial|course/i;

function findPriceLinks(html, baseUrl) {
  const base = new URL(baseUrl);
  const host = base.hostname.replace(/^www\./, "");
  const found = new Map();
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)(?:#[^"']*)?["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u;
    try {
      u = new URL(decodeEntities(m[1]), base);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol)) continue;
    if (u.hostname.replace(/^www\./, "") !== host) continue;
    if (/\.(pdf|jpe?g|png|gif|webp|zip)$/i.test(u.pathname)) continue;
    const href = u.href.replace(/#.*$/, "");
    if (href.replace(/\/$/, "") === base.href.replace(/#.*$/, "").replace(/\/$/, "")) continue;
    const label = decodeEntities(m[2].replace(/<img[^>]*alt=["']([^"']+)["'][^>]*>/gi, " $1 ").replace(/<[^>]+>/g, " ")).trim();
    let score = 0;
    if (STRONG.test(label)) score += 3;
    if (STRONG.test(u.pathname)) score += 2;
    if (WEAK.test(label)) score += 1;
    if (WEAK.test(u.pathname)) score += 1;
    if (score === 0) continue;
    const prev = found.get(href);
    if (!prev || prev.score < score) found.set(href, { href, label: label.slice(0, 40), score });
  }
  return [...found.values()].sort((a, b) => b.score - a.score);
}

async function crawl(gym) {
  const home = await fetchHtml(gym.website_url);
  if (!home.ok) return { ok: false, error: `トップページ取得失敗: ${home.error}`, pages: [] };
  const pages = [{ url: home.url, text: trimText(htmlToText(home.html), PAGE_CHAR_LIMIT) }];
  for (const link of findPriceLinks(home.html, home.url)) {
    if (pages.length > MAX_PRICE_PAGES) break;
    if (pages.some((p) => p.url === link.href)) continue;
    const page = await fetchHtml(link.href);
    if (!page.ok) continue;
    const text = trimText(htmlToText(page.html), PAGE_CHAR_LIMIT);
    if (text.length < 50) continue;
    pages.push({ url: page.url, text });
  }
  const totalChars = pages.reduce((n, p) => n + p.text.length, 0);
  if (totalChars < 80) return { ok: false, error: "本文がほぼ取得できない（画像のみ・JavaScript描画の可能性）", pages };
  return { ok: true, pages };
}

// ---------------------------------------------------------------
// 抽出（Claude Opus 5.5・構造化出力）
// ---------------------------------------------------------------
const nullableInt = { anyOf: [{ type: "integer" }, { type: "null" }] };

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["gym_type", "gym_type_reason", "plans", "review_needed", "review_reason", "notes"],
  properties: {
    review_needed: { type: "boolean" },
    review_reason: { type: "string" },
    gym_type: { type: "string", enum: ["personal", "self", "fitness_club", "studio", "other"] },
    gym_type_reason: { type: "string" },
    plans: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["plan_type", "name", "price", "tax", "sessions", "duration_weeks", "session_minutes", "evidence", "page"],
        properties: {
          plan_type: { type: "string", enum: ["trial", "single", "monthly", "course", "ticket", "admission", "other"] },
          name: { type: "string" },
          price: { type: "integer" },
          tax: { type: "string", enum: ["included", "excluded", "unknown"] },
          sessions: nullableInt,
          duration_weeks: nullableInt,
          session_minutes: nullableInt,
          evidence: { type: "string" },
          page: { type: "integer" },
        },
      },
    },
    notes: { type: "string" },
  },
};

const SYSTEM = `あなたはパーソナルジム検索サイトの料金データ担当です。ジムの公式サイトから取得したページの文章を読み、料金プランを正確に取り出します。

# ジムの種類（gym_type）
- personal: マンツーマン（またはごく少人数）のパーソナルトレーニングが主なサービスのジム
- self: トレーナーが付かない、会員が自分でマシンを使うジム（24時間ジム・コンビニジムなど）
- fitness_club: プール・スタジオ・マシンジムなどを備えた総合フィットネスクラブや会員制スポーツクラブ。パーソナルはオプション扱い
- studio: ピラティス・ヨガ・加圧・EMS・暗闇系などのスタジオやグループレッスン中心の施設
- other: 整体・接骨院・治療院・キックボクシングジムなど上記以外
gym_type_reason には判断の根拠を日本語で1文書く。

# プラン種別（plan_type）
- trial: 体験レッスン・体験トレーニング・カウンセリング付き体験の料金
- single: 1回ごとの料金（都度払い・1回券・1回あたりの単発料金）
- monthly: 毎月払う定額プラン（月4回、月8回、通い放題、月会費など）。price は1か月分の金額
- course: 期間や回数が決まった短期集中コース（2か月16回、3か月24回など）。price はコース全体の総額
- ticket: 有効期限の短期集中を前提としない回数券（10回券など）。price は回数券全体の金額
- admission: 入会金・登録料
- other: 上記以外（年会費、食事指導のみ、オプション、物販など）

# 取り出し方のルール
- 取得したページの文章に実際に書かれている金額だけを取り出す。推測・計算・一般的な相場で補わない。
- price はページに書かれている数字をそのまま整数の円で入れる（「29,800円」→ 29800、「19.8万円」→ 198000）。自分で税込・税抜の換算はしない。
- 税込と税抜が両方書かれている場合は、必ず税込の金額を取る。
- tax は、その金額が税込なら included、税抜（税別）なら excluded、書かれていなければ unknown。
- 同じプランに通常価格とキャンペーン価格がある場合は通常価格を取る。キャンペーン価格しか書かれていなければそれを取り、name に「キャンペーン」と入れる。
- 学割・ペア・法人・会員限定などの割引価格は取らない。性別や年齢で料金が違う場合は一般成人の料金を取る。
- 同じプランが複数の店舗・地域で違う料金の場合は、対象ジム（名前・住所）に当てはまる料金を取る。判断できなければ notes に書き、取り出さない。
- 「〜円から」「〜円〜」と範囲で書かれていれば最も安い金額を取る。
- 0円の体験（無料体験）は price を 0 として trial に入れる。
- evidence には、その金額が書かれている箇所をページの文章からそのまま抜き出す（金額を含む30〜80字程度、言い換えない）。
- page には、その金額が書かれていたページの番号（[ページ1] なら 1）を入れる。
- sessions（回数）、duration_weeks（期間を週で。2か月なら 8）、session_minutes（1回の分数）は、書かれていれば入れ、なければ null。
- 料金が1つも書かれていなければ plans は空配列にし、notes にその旨（「料金はページに記載なし」「料金表が画像のみ」など）を書く。
- notes には、判断に迷った点や注意点を日本語で簡潔に書く。なければ空文字。

# 要確認（review_needed）
次のどれかに当てはまるときは review_needed を true にし、review_reason にどの金額のどこが不確かかを1文で書く。なければ false と空文字。
- 取り出した金額の種別（月額かコース総額か等）を決めきれない（例: 「月額」と書かれているがコース総額と思われる）
- 同じプランの金額がページ内で食い違っている
- 対象店舗の料金かどうか確信が持てない
- 金額や単位の読み取りに自信がない`;

function buildParams(gym, pages) {
  const content =
    `# 対象ジム\n名前: ${gym.name}\n住所: ${gym.address ?? "不明"}\n公式サイト: ${gym.website_url}\n\n` +
    pages.map((p, i) => `# [ページ${i + 1}] ${p.url}\n${p.text}`).join("\n\n");
  return {
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: "user", content }],
  };
}

/** 通常の API（再試行用）。安全上の理由で断られた場合は別モデルで自動的に再回答させる */
async function extractDirect(gym, pages) {
  const res = await anthropic.beta.messages.create({
    ...buildParams(gym, pages),
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  });
  return { ...parseMessage(res), mode: "direct" };
}

function parseMessage(res) {
  const usage = { input: res.usage?.input_tokens ?? 0, output: res.usage?.output_tokens ?? 0 };
  if (res.stop_reason === "refusal") return { ok: false, error: "モデルが回答を拒否", usage };
  if (res.stop_reason === "max_tokens") return { ok: false, error: "出力が上限で途切れた", usage };
  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  try {
    return { ok: true, data: JSON.parse(text), usage, servedBy: res.model };
  } catch {
    return { ok: false, error: "JSON の読み取りに失敗", usage };
  }
}

// ---------------------------------------------------------------
// 照合と判定
// ---------------------------------------------------------------
function normalize(s) {
  return s
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，,．]/g, (c) => (c === "．" ? "." : ""))
    .replace(/\s+/g, "");
}

function priceVariants(price) {
  const v = new Set([String(price)]);
  if (price >= 10000) {
    const man = Math.floor(price / 10000);
    const rest = price % 10000;
    v.add(rest ? `${man}万${rest}` : `${man}万`);
    if (rest % 100 === 0) v.add(`${(price / 10000).toString()}万`);
  }
  return [...v];
}

function verify(plan, pages) {
  const page = pages[plan.page - 1] ?? null;
  const texts = page ? [page.text] : pages.map((p) => p.text);
  const hay = normalize(texts.join("\n"));
  const priceFound = plan.price === 0 ? /無料|0円|¥0/.test(hay) : priceVariants(plan.price).some((v) => hay.includes(v));
  const evidenceFound = hay.includes(normalize(plan.evidence).replace(/…/g, ""));
  return { priceFound, evidenceFound, sourceUrl: page?.url ?? null };
}

function taxIncluded(plan) {
  return plan.tax === "excluded" ? Math.round(plan.price * 1.1) : plan.price;
}

function summarize(d, plans) {
  const gymType = d.gym_type;
  const min = (type) => {
    const xs = plans.filter((p) => p.plan_type === type && p.check.priceFound).map((p) => p.price_tax_in);
    return xs.length ? Math.min(...xs) : null;
  };
  const s = {
    monthly_fee_min: min("monthly"),
    total_price_min: min("course"),
    price_per_session_min: min("single"),
    trial_fee: min("trial"),
    admission_fee: min("admission"),
  };
  const flags = [];
  if (d.review_needed) flags.push(`AIの指摘: ${d.review_reason || "判断に迷いあり"}`);
  if (plans.some((p) => !p.check.priceFound)) flags.push("ページに無い金額がある");
  if (gymType === "personal" && s.monthly_fee_min != null && s.monthly_fee_min < 5000) flags.push("パーソナルなのに月額5,000円未満");
  if (s.total_price_min != null && s.monthly_fee_min != null && s.total_price_min < s.monthly_fee_min) flags.push("コース総額が月額より安い");
  if (s.price_per_session_min != null && s.price_per_session_min > 50000) flags.push("1回料金が50,000円超");
  if (s.total_price_min != null && s.total_price_min > 1000000) flags.push("コース総額が100万円超");
  return { summary: s, flags };
}


// ---------------------------------------------------------------
// 実行
// ---------------------------------------------------------------
const readJson = (p, fallback) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : fallback);
const writeJson = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2));
const pagesPath = (id) => path.join(PAGES_DIR, `${id}.json`);
const rawPath = (id) => path.join(RAW_DIR, `${id}.json`);
const batchesPath = () => path.join(OUT, "batches.json");

async function runPool(items, n, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    }),
  );
}

/** Batch に送ったがまだ回収していないジム */
function pendingIds() {
  const ids = new Set();
  for (const b of readJson(batchesPath(), [])) if (!b.collected) for (const id of b.ids) ids.add(id);
  return ids;
}

/** 本文が取れていて、まだ AI の結果がないジム（retry なら失敗分も含める） */
function todoIds({ retry = false } = {}) {
  const pending = pendingIds();
  const gyms = readJson(path.join(OUT, "gyms.json"), []);
  return gyms
    .map((g) => g.id)
    .filter((id) => {
      if (pending.has(id)) return false;
      const page = readJson(pagesPath(id), null);
      if (!page?.ok) return false;
      const raw = readJson(rawPath(id), null);
      return !raw || (retry && !raw.ok);
    });
}

async function cmdCrawl() {
  fs.mkdirSync(PAGES_DIR, { recursive: true });
  let gyms = await loadGyms();
  if (args.sample) gyms = pickSample(gyms, Number(args.sample));
  writeJson(path.join(OUT, "gyms.json"), gyms);
  const todo = gyms.filter((g) => !fs.existsSync(pagesPath(g.id)));
  console.log(`対象 ${gyms.length} 件、未取得 ${todo.length} 件`);
  let done = 0;
  let failed = 0;
  await runPool(todo, CONCURRENCY, async (gym) => {
    const c = await crawl(gym);
    writeJson(pagesPath(gym.id), { gym, ok: c.ok, error: c.error ?? null, pages: c.pages, crawledAt: new Date().toISOString() });
    done++;
    if (!c.ok) failed++;
    if (done % 50 === 0 || done === todo.length) console.log(`[${done}/${todo.length}] 取得失敗 ${failed} 件`);
  });
}

async function cmdSubmit() {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const ids = todoIds({ retry: Boolean(args.retry) });
  if (!ids.length) return console.log("送るものはありません");
  const requests = ids.map((id) => {
    const p = readJson(pagesPath(id));
    return { custom_id: id, params: buildParams(p.gym, p.pages) };
  });
  const mb = (Buffer.byteLength(JSON.stringify(requests)) / 1e6).toFixed(1);
  const batch = await anthropic.messages.batches.create({ requests });
  const batches = readJson(batchesPath(), []);
  batches.push({ id: batch.id, createdAt: new Date().toISOString(), ids, collected: false });
  writeJson(batchesPath(), batches);
  console.log(`Batch ${batch.id} を送信（${ids.length} 件、${mb} MB）`);
}

async function cmdCollect() {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const batches = readJson(batchesPath(), []);
  for (const b of batches.filter((x) => !x.collected)) {
    const info = await anthropic.messages.batches.retrieve(b.id);
    const c = info.request_counts;
    console.log(`Batch ${b.id}: ${info.processing_status}（処理中 ${c.processing}・成功 ${c.succeeded}・失敗 ${c.errored}・期限切れ ${c.expired}）`);
    if (info.processing_status !== "ended") continue;
    let ok = 0;
    let ng = 0;
    for await (const r of await anthropic.messages.batches.results(b.id)) {
      if (r.result.type === "succeeded") {
        const parsed = parseMessage(r.result.message);
        writeJson(rawPath(r.custom_id), { ...parsed, mode: "batch" });
        parsed.ok ? ok++ : ng++;
      } else {
        writeJson(rawPath(r.custom_id), { ok: false, error: `Batch ${r.result.type}`, usage: { input: 0, output: 0 }, mode: "batch" });
        ng++;
      }
    }
    b.collected = true;
    b.collectedAt = new Date().toISOString();
    writeJson(batchesPath(), batches);
    console.log(`  回収: 成功 ${ok} 件・失敗 ${ng} 件（失敗分は direct --retry で再処理できます）`);
  }
}

async function cmdDirect() {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const ids = todoIds({ retry: Boolean(args.retry) });
  console.log(`通常の API で ${ids.length} 件を処理`);
  let done = 0;
  await runPool(ids, Math.min(CONCURRENCY, 5), async (id) => {
    const p = readJson(pagesPath(id));
    let r;
    try {
      r = await extractDirect(p.gym, p.pages);
    } catch (e) {
      r = { ok: false, error: String(e.message ?? e).slice(0, 200), usage: { input: 0, output: 0 }, mode: "direct" };
    }
    writeJson(rawPath(id), r);
    done++;
    console.log(`[${done}/${ids.length}] ${r.ok ? "OK" : `失敗 ${r.error}`} ${p.gym.name}`);
  });
}

function cmdVerify() {
  const gyms = readJson(path.join(OUT, "gyms.json"), []);
  const tokens = { input: 0, output: 0 };
  let cost = 0;
  const results = [];
  for (const gym of gyms) {
    const page = readJson(pagesPath(gym.id), null);
    if (!page) continue;
    const base = { gym, pages: page.pages.map((p) => ({ url: p.url, chars: p.text.length })) };
    if (!page.ok) {
      results.push({ ...base, status: "fetch_failed", error: page.error });
      continue;
    }
    const raw = readJson(rawPath(gym.id), null);
    if (raw?.usage) {
      const rate = raw.mode === "batch" ? 0.5 : 1;
      tokens.input += raw.usage.input;
      tokens.output += raw.usage.output;
      cost += (raw.usage.input * PRICE_IN + raw.usage.output * PRICE_OUT) * rate;
    }
    if (!raw) {
      results.push({ ...base, status: "error", error: "未処理" });
      continue;
    }
    if (!raw.ok) {
      results.push({ ...base, status: "error", error: raw.error, usage: raw.usage });
      continue;
    }
    const d = raw.data;
    const plans = d.plans.map((p) => ({ ...p, price_tax_in: taxIncluded(p), check: verify(p, page.pages) }));
    const { summary, flags } = summarize(d, plans);
    results.push({
      ...base,
      status: plans.length === 0 ? "not_found" : flags.length ? "needs_review" : "extracted",
      gym_type: d.gym_type,
      gym_type_reason: d.gym_type_reason,
      plans,
      notes: d.notes,
      summary,
      flags,
      usage: raw.usage,
      servedBy: raw.servedBy,
      mode: raw.mode,
    });
  }
  const meta = { model: MODEL, ranAt: new Date().toISOString(), count: results.length, tokens, costUsd: Number(cost.toFixed(2)) };
  writeJson(path.join(OUT, "results.json"), { meta, results });
  const c = {};
  for (const r of results) c[r.status] = (c[r.status] ?? 0) + 1;
  console.log(JSON.stringify(c), `入力 ${tokens.input.toLocaleString()}・出力 ${tokens.output.toLocaleString()} トークン、約 $${cost.toFixed(2)}`);
}

const COMMANDS = { crawl: cmdCrawl, submit: cmdSubmit, collect: cmdCollect, direct: cmdDirect, verify: cmdVerify };
if (!COMMANDS[COMMAND]) {
  console.error(`使い方: node scripts/prices/extract.mjs <${Object.keys(COMMANDS).join("|")}> --out DIR`);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });
Promise.resolve(COMMANDS[COMMAND]()).catch((e) => {
  console.error(e);
  process.exit(1);
});
