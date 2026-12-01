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
import { SCHEMA, SYSTEM, verify, taxIncluded, summarize } from "./shared.mjs";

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
