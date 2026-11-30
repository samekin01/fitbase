// サイト分析用データの収集（GA4・Search Console・自前ヒートマップ・Clarity）
//
// 使い方（fitbase/ で実行）:
//   node scripts/analytics/collect.mjs                 直近28日と、その前の28日を取得
//   node scripts/analytics/collect.mjs --days 7        期間を変える
//   node scripts/analytics/collect.mjs --out ../analytics
//   node scripts/analytics/collect.mjs --index-only --inspect 100   URL 検査だけ（未調査・調査日が古い順に100件）
//
// 出力: <out>/snapshots/<YYYY-MM-DD>/ に ga4.json / gsc.json / heatmap.json / clarity.json / index.json / signals.json / meta.json
//       <out>/index-status.json に URL ごとのインデックス状況を蓄積（毎回 --inspect 件ずつ追加調査）
// signals.json は「改善候補になりそうな箇所」を機械的に抜き出したもの。解釈と提案は site-analysis スキルが行う。
// 個人を特定する情報は扱わない（すべて集計値）。DB・本番サイトには書き込まない。

import fs from "node:fs";
import path from "node:path";
import { JWT } from "google-auth-library";
import { createClient } from "@supabase/supabase-js";

// ---------------------------------------------------------------
// 設定
// ---------------------------------------------------------------
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1]?.startsWith("--") || arr[i + 1] == null ? "1" : arr[i + 1]]);
    return acc;
  }, []),
);
const DAYS = Number(args.days ?? 28);
const OUT_ROOT = path.resolve(args.out ?? "../analytics");
const GSC_LAG = 3; // Search Console は2〜3日遅れて確定する
const INSPECT_LIMIT = args.inspect === "all" ? Infinity : Number(args.inspect ?? 80); // URL 検査 API で調べる件数（上限 2,000件/日）

for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const today = new Date();
const ymd = (d) => d.toLocaleDateString("sv-SE"); // ローカル日付の YYYY-MM-DD
const daysAgo = (n) => {
  const d = new Date(today);
  d.setDate(d.getDate() - n);
  return ymd(d);
};
const SNAP_DIR = path.join(OUT_ROOT, "snapshots", ymd(today));
const INDEX_ONLY = Boolean(args["index-only"]); // URL 検査だけ行い index-status.json を更新する（スナップショットは作らない）
if (!INDEX_ONLY) fs.mkdirSync(SNAP_DIR, { recursive: true });

const warnings = [];

// 応答しない API で全体が止まらないよう、すべての通信に 60 秒の上限を付ける
const _fetch = globalThis.fetch;
globalThis.fetch = (url, opts = {}) => _fetch(url, { signal: AbortSignal.timeout(60000), ...opts });
const log = (msg) => console.error(`[${new Date().toLocaleTimeString("ja-JP")}] ${msg}`);

// ---------------------------------------------------------------
// Google 認証
// ---------------------------------------------------------------
const cred = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY);
const jwt = new JWT({
  email: cred.client_email,
  key: cred.private_key,
  scopes: ["https://www.googleapis.com/auth/analytics.readonly", "https://www.googleapis.com/auth/webmasters.readonly"],
});
const token = async () => (await jwt.getAccessToken()).token;

// ---------------------------------------------------------------
// GA4
// ---------------------------------------------------------------
const GA4 = process.env.GA4_PROPERTY_ID;
const CUR = { startDate: `${DAYS}daysAgo`, endDate: "yesterday" };
const PREV = { startDate: `${DAYS * 2}daysAgo`, endDate: `${DAYS + 1}daysAgo` };

async function ga4(body) {
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${GA4}:runReport`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`GA4 ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  const dims = (json.dimensionHeaders ?? []).map((h) => h.name);
  const mets = (json.metricHeaders ?? []).map((h) => h.name);
  return (json.rows ?? []).map((r) => {
    const o = {};
    dims.forEach((d, i) => (o[d] = r.dimensionValues[i].value));
    mets.forEach((m, i) => (o[m] = Number(r.metricValues[i].value)));
    // 期間比較のときは dateRange が付く
    return o;
  });
}

// 本番ドメインのアクセスだけを対象にし、管理画面は除く（ローカル開発のアクセスも同じプロパティに入るため）
const HOST = new URL(process.env.GSC_SITE_URL).hostname;
const notAdmin = (field) => ({ notExpression: { filter: { fieldName: field, stringFilter: { matchType: "BEGINS_WITH", value: "/admin" } } } });
const onHost = { filter: { fieldName: "hostName", stringFilter: { matchType: "EXACT", value: HOST } } };
const scope = (field, extra = []) => ({ andGroup: { expressions: [onHost, notAdmin(field), ...extra] } });

const SITE_METRICS = ["sessions", "activeUsers", "newUsers", "screenPageViews", "engagementRate", "averageSessionDuration", "keyEvents"].map(
  (name) => ({ name }),
);

async function collectGa4() {
  const [totals, daily, landing, landingPrev, pages, channels, devices, events, outbound, sourceMedium] = await Promise.all([
    ga4({ dateRanges: [CUR, PREV], metrics: SITE_METRICS, dimensionFilter: scope("landingPage") }),
    ga4({ dateRanges: [CUR], dimensions: [{ name: "date" }], metrics: SITE_METRICS.slice(0, 4), orderBys: [{ dimension: { dimensionName: "date" } }], dimensionFilter: scope("landingPage") }),
    ga4({
      dateRanges: [CUR],
      dimensions: [{ name: "landingPage" }],
      metrics: ["sessions", "engagementRate", "bounceRate", "averageSessionDuration", "screenPageViewsPerSession", "keyEvents"].map((name) => ({ name })),
      orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      limit: 200,
      dimensionFilter: scope("landingPage"),
    }),
    ga4({
      dateRanges: [PREV],
      dimensions: [{ name: "landingPage" }],
      metrics: [{ name: "sessions" }, { name: "engagementRate" }],
      orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      limit: 200,
      dimensionFilter: scope("landingPage"),
    }),
    ga4({
      dateRanges: [CUR],
      dimensions: [{ name: "pagePath" }],
      metrics: ["screenPageViews", "activeUsers", "userEngagementDuration", "bounceRate"].map((name) => ({ name })),
      orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }],
      limit: 300,
      dimensionFilter: scope("pagePath"),
    }),
    ga4({
      dateRanges: [CUR, PREV],
      dimensions: [{ name: "sessionDefaultChannelGroup" }],
      metrics: ["sessions", "engagementRate", "keyEvents"].map((name) => ({ name })),
      dimensionFilter: scope("landingPage"),
    }),
    ga4({ dateRanges: [CUR], dimensions: [{ name: "deviceCategory" }], metrics: ["sessions", "engagementRate", "bounceRate"].map((name) => ({ name })), dimensionFilter: scope("landingPage") }),
    ga4({ dateRanges: [CUR, PREV], dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }], limit: 100, dimensionFilter: scope("pagePath") }),
    ga4({
      dateRanges: [CUR],
      dimensions: [{ name: "pagePath" }, { name: "linkDomain" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: scope("pagePath", [{ filter: { fieldName: "eventName", stringFilter: { value: "click" } } }]),
      orderBys: [{ metric: { metricName: "eventCount" }, desc: true }],
      limit: 300,
    }).catch((e) => (warnings.push(`GA4 外部リンククリック: ${e.message}`), [])),
    ga4({
      dateRanges: [CUR],
      dimensions: [{ name: "sessionSourceMedium" }],
      metrics: ["sessions", "engagementRate"].map((name) => ({ name })),
      orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      limit: 30,
      dimensionFilter: scope("landingPage"),
    }),
  ]);
  // サイト独自のイベント（data-track）をジム別・種類別に集計
  const gymActions = await ga4({
    dateRanges: [CUR],
    dimensions: [{ name: "eventName" }, { name: "pagePath" }],
    metrics: [{ name: "eventCount" }],
    dimensionFilter: scope("pagePath", [{ filter: { fieldName: "eventName", stringFilter: { matchType: "BEGINS_WITH", value: "gym_" } } }]),
    orderBys: [{ metric: { metricName: "eventCount" }, desc: true }],
    limit: 300,
  });
  return { period: { current: CUR, previous: PREV }, totals, daily, landing, landingPrev, pages, channels, devices, events, outbound, sourceMedium, gymActions };
}

// ---------------------------------------------------------------
// Search Console
// ---------------------------------------------------------------
const GSC = process.env.GSC_SITE_URL;
const G_CUR = { startDate: daysAgo(DAYS + GSC_LAG - 1), endDate: daysAgo(GSC_LAG) };
const G_PREV = { startDate: daysAgo(DAYS * 2 + GSC_LAG - 1), endDate: daysAgo(DAYS + GSC_LAG) };

async function gsc(range, extra = {}) {
  const rows = [];
  for (let startRow = 0; ; startRow += 25000) {
    const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(GSC)}/searchAnalytics/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...range, rowLimit: 25000, startRow, dataState: "final", ...extra }),
    });
    if (!res.ok) throw new Error(`GSC ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const json = await res.json();
    const got = json.rows ?? [];
    rows.push(...got);
    if (got.length < 25000 || !extra.dimensions) break;
  }
  return rows.map((r) => {
    const o = { clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position };
    (extra.dimensions ?? []).forEach((d, i) => (o[d] = r.keys[i]));
    return o;
  });
}

async function collectGsc() {
  const [totals, totalsPrev, daily, queryPage, pages, pagesPrev, queries, queriesPrev, devices] = await Promise.all([
    gsc(G_CUR),
    gsc(G_PREV),
    gsc(G_CUR, { dimensions: ["date"] }),
    gsc(G_CUR, { dimensions: ["query", "page"] }),
    gsc(G_CUR, { dimensions: ["page"] }),
    gsc(G_PREV, { dimensions: ["page"] }),
    gsc(G_CUR, { dimensions: ["query"] }),
    gsc(G_PREV, { dimensions: ["query"] }),
    gsc(G_CUR, { dimensions: ["device"] }),
  ]);
  return { period: { current: G_CUR, previous: G_PREV }, totals: totals[0] ?? null, totalsPrev: totalsPrev[0] ?? null, daily, queryPage, pages, pagesPrev, queries, queriesPrev, devices };
}

// ---------------------------------------------------------------
// Google のインデックス状況（サイトマップ送信状況と、URL 検査 API による抽出調査）
// 結果は <out>/index-status.json に URL ごとの最新状態として蓄積し、毎回まだ調べていない URL・古い URL を優先して調べる
// ---------------------------------------------------------------
const pageType = (p) =>
  p === "/" ? "top"
  : p.startsWith("/gyms/") ? "gym"
  : p.startsWith("/station/") ? "station"
  : /^\/(aichi|gifu|mie|shizuoka)\/[^/]+\/[^/]+\/$/.test(p) ? "ward"
  : /^\/(aichi|gifu|mie|shizuoka)\/[^/]+\/$/.test(p) ? "city"
  : /^\/(aichi|gifu|mie|shizuoka)\/$/.test(p) ? "prefecture"
  : /^\/(articles|features|rankings)\/.+/.test(p) ? "content"
  : "other";

async function collectIndex(gs) {
  const auth = { Authorization: `Bearer ${await token()}` };
  const smRes = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(GSC)}/sitemaps`, { headers: auth });
  const sitemaps = smRes.ok ? (await smRes.json()).sitemap ?? [] : (warnings.push(`サイトマップ一覧 ${smRes.status}`), []);

  const xml = await (await fetch(new URL("/sitemap.xml", GSC))).text();
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

  const histPath = path.join(OUT_ROOT, "index-status.json");
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, "utf8")) : {};
  // 種類ごとに均等に、未調査 → 調査日が古い順に選ぶ
  const byType = new Map();
  for (const u of urls) (byType.get(pageType(new URL(u).pathname)) ?? byType.set(pageType(new URL(u).pathname), []).get(pageType(new URL(u).pathname))).push(u);
  for (const list of byType.values()) list.sort((a, b) => (hist[a]?.checkedAt ?? "").localeCompare(hist[b]?.checkedAt ?? "") || Math.random() - 0.5);
  // 検索に表示されている URL（サイトマップ外の旧 URL を含む）は毎回調べる
  const searchUrls = [...new Set((gs?.pages ?? []).map((r) => r.page))].slice(0, 40);
  const picked = [...searchUrls];
  for (const list of byType.values()) for (let i = list.length - 1; i >= 0; i--) if (searchUrls.includes(list[i])) list.splice(i, 1);
  // 同じ日に調べ済みの URL は調べ直さない（1日の上限を節約）
  for (const list of byType.values()) for (let i = list.length - 1; i >= 0; i--) if (hist[list[i]]?.checkedAt === ymd(today)) list.splice(i, 1);
  while (picked.length < INSPECT_LIMIT) {
    let added = false;
    for (const list of byType.values()) if (list.length && picked.length < INSPECT_LIMIT) (picked.push(list.shift()), (added = true));
    if (!added) break;
  }

  log(`URL 検査: ${picked.length} 件（サイトマップ ${urls.length} 件）`);
  let done = 0;
  let stop = false;
  const queue = [...picked];
  const inspectOne = async (u) => {
    const res = await fetch("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ inspectionUrl: u, siteUrl: GSC, languageCode: "ja" }),
    });
    if (!res.ok) {
      warnings.push(`URL 検査 ${res.status}: ${(await res.text()).slice(0, 150)}`);
      stop = true;
      return;
    }
    const r = (await res.json()).inspectionResult?.indexStatusResult ?? {};
    hist[u] = {
      type: pageType(new URL(u).pathname),
      inSitemap: urls.includes(u),
      checkedAt: ymd(today),
      verdict: r.verdict,
      coverageState: r.coverageState,
      lastCrawlTime: r.lastCrawlTime ?? null,
      googleCanonical: r.googleCanonical ?? null,
      userCanonical: r.userCanonical ?? null,
    };
    if (++done % 20 === 0) log(`URL 検査 ${done}/${picked.length}`);
  };
  // 1件7秒ほどかかるので並列で調べる（API の上限は毎分600件）
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (queue.length && !stop) await inspectOne(queue.shift()).catch((e) => warnings.push(`URL 検査: ${e.message}`));
    }),
  );
  // サイトマップから消えた URL は履歴からも外す
  const keep = new Set([...urls, ...searchUrls]);
  for (const u of Object.keys(hist)) if (!keep.has(u)) delete hist[u];
  fs.writeFileSync(histPath, JSON.stringify(hist, null, 1));

  const summary = {};
  for (const [u, h] of Object.entries(hist)) {
    if (!h.inSitemap) continue;
    const t = (summary[h.type] ??= { sitemapUrls: 0, checked: 0, indexed: 0, states: {} });
    t.checked++;
    if (h.verdict === "PASS") t.indexed++;
    t.states[h.coverageState] = (t.states[h.coverageState] ?? 0) + 1;
  }
  for (const u of urls) (summary[pageType(new URL(u).pathname)] ??= { sitemapUrls: 0, checked: 0, indexed: 0, states: {} }).sitemapUrls++;
  const canonicalMismatch = Object.entries(hist)
    .filter(([, h]) => h.googleCanonical && h.userCanonical && h.googleCanonical !== h.userCanonical)
    .map(([u, h]) => ({ url: u, googleCanonical: h.googleCanonical }));
  return {
    sitemapUrlCount: urls.length,
    inspectedThisRun: picked.length,
    sitemaps: sitemaps.map((s) => ({ path: s.path, lastSubmitted: s.lastSubmitted, lastDownloaded: s.lastDownloaded, errors: s.errors, warnings: s.warnings })),
    byType: summary,
    canonicalMismatch,
    searchUrls: searchUrls.map((u) => ({ url: u, ...hist[u] })),
    note: "byType は index-status.json に蓄積した全調査結果の集計（今回調べた分だけではない）。indexed / checked が推定インデックス率",
  };
}

// ---------------------------------------------------------------
// 自前ヒートマップ（page_clicks）
// ---------------------------------------------------------------
async function collectHeatmap() {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const since = new Date(today);
  since.setDate(since.getDate() - DAYS);
  const rows = [];
  for (let from = 0; from < 300000; from += 1000) {
    const { data, error } = await supabase
      .from("page_clicks")
      .select("path, x_pct, y_pct, viewport_width")
      .gte("created_at", since.toISOString())
      .range(from, from + 999);
    if (error) throw new Error(`page_clicks: ${error.message}`);
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const byPath = new Map();
  for (const r of rows) {
    let p = byPath.get(r.path);
    if (!p) byPath.set(r.path, (p = { path: r.path, clicks: 0, mobile: 0, bands: [0, 0, 0, 0, 0], grid: {} }));
    p.clicks++;
    if (r.viewport_width < 768) p.mobile++;
    const y = Number(r.y_pct);
    p.bands[Math.min(4, Math.floor(y / 20))]++;
    // 10%×10% のマスごとの件数（クリックが集中している場所を言葉で説明するため）
    const key = `${Math.min(9, Math.floor(Number(r.x_pct) / 10))},${Math.min(9, Math.floor(y / 10))}`;
    p.grid[key] = (p.grid[key] ?? 0) + 1;
  }
  const paths = [...byPath.values()]
    .sort((a, b) => b.clicks - a.clicks)
    .map((p) => ({
      ...p,
      mobileShare: p.clicks ? p.mobile / p.clicks : 0,
      bandShare: p.bands.map((b) => (p.clicks ? b / p.clicks : 0)),
      hotCells: Object.entries(p.grid)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([cell, n]) => ({ cell, n })),
      grid: undefined,
      bands: undefined,
    }));
  return { days: DAYS, totalClicks: rows.length, note: "bandShare はページ縦方向を5等分した各区間のクリック割合（上→下）。hotCells の cell は 'x,y'（各0〜9、10%刻み）", paths };
}

// ---------------------------------------------------------------
// Microsoft Clarity（CLARITY_API_TOKEN があるときだけ。1日10回までの制限があり、直近1〜3日分しか取れない）
// ---------------------------------------------------------------
async function collectClarity() {
  const t = process.env.CLARITY_API_TOKEN;
  if (!t) return { skipped: "CLARITY_API_TOKEN が未設定（Clarity の設定 → データエクスポート で発行）" };
  const call = async (q) => {
    const res = await fetch(`https://www.clarity.ms/export-data/api/v1/project-live-insights?${q}`, { headers: { Authorization: `Bearer ${t}` } });
    if (!res.ok) throw new Error(`Clarity ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  };
  return { numOfDays: 3, byUrl: await call("numOfDays=3&dimension1=URL"), byDevice: await call("numOfDays=3&dimension1=Device") };
}

// ---------------------------------------------------------------
// 改善候補の機械抽出
// ---------------------------------------------------------------
// 検索順位ごとの CTR の目安（日本語の一般的な検索での経験値。厳密な値ではなく比較用）
const EXPECTED_CTR = [0, 0.28, 0.16, 0.11, 0.08, 0.06, 0.045, 0.035, 0.03, 0.025, 0.02];
const expectedCtr = (pos) => (pos <= 10 ? EXPECTED_CTR[Math.max(1, Math.round(pos))] : pos <= 20 ? 0.01 : 0.003);
const pathOf = (url) => {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
};

function buildSignals(ga, gs, hm) {
  const s = {};

  // 1. 表示回数は多いのに CTR が順位の目安より低い（タイトル・説明文の改善候補）
  s.lowCtr = gs.queryPage
    .filter((r) => r.impressions >= 30 && r.position <= 15)
    .map((r) => ({ ...r, path: pathOf(r.page), expected: expectedCtr(r.position), missedClicks: Math.round(r.impressions * expectedCtr(r.position) - r.clicks) }))
    .filter((r) => r.missedClicks >= 2 && r.ctr < r.expected * 0.6)
    .sort((a, b) => b.missedClicks - a.missedClicks)
    .slice(0, 40);

  // 2. あと少しで1ページ目上位（順位 4〜20、表示回数あり）。本文・内部リンク強化の候補
  s.strikingDistance = gs.queryPage
    .filter((r) => r.position >= 4 && r.position <= 20 && r.impressions >= 20)
    .map((r) => ({ ...r, path: pathOf(r.page), gainIfTop3: Math.round(r.impressions * 0.11 - r.clicks) }))
    .sort((a, b) => b.gainIfTop3 - a.gainIfTop3)
    .slice(0, 40);

  // 3. 同じ検索語で複数ページが表示されている（カニバリゼーション）
  const byQuery = new Map();
  for (const r of gs.queryPage) (byQuery.get(r.query) ?? byQuery.set(r.query, []).get(r.query)).push(r);
  s.cannibalization = [...byQuery.entries()]
    .map(([query, rs]) => {
      const total = rs.reduce((a, r) => a + r.impressions, 0);
      const sig = rs.filter((r) => r.impressions / total >= 0.15 && r.impressions >= 10);
      return { query, impressions: total, pages: sig.map((r) => ({ path: pathOf(r.page), impressions: r.impressions, position: Math.round(r.position * 10) / 10 })) };
    })
    .filter((q) => q.pages.length >= 2)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 20);

  // 4. 検索クリックが前期間から大きく変動したページ
  const prevPage = new Map(gs.pagesPrev.map((r) => [r.page, r]));
  const curPage = new Map(gs.pages.map((r) => [r.page, r]));
  const allPages = new Set([...prevPage.keys(), ...curPage.keys()]);
  const movers = [...allPages].map((p) => {
    const c = curPage.get(p) ?? { clicks: 0, impressions: 0, position: null };
    const v = prevPage.get(p) ?? { clicks: 0, impressions: 0, position: null };
    return { path: pathOf(p), clicks: c.clicks, clicksPrev: v.clicks, diff: c.clicks - v.clicks, impressions: c.impressions, impressionsPrev: v.impressions, position: c.position, positionPrev: v.position };
  });
  s.searchDrops = movers.filter((m) => m.diff <= -3 && m.diff / Math.max(1, m.clicksPrev) <= -0.3).sort((a, b) => a.diff - b.diff).slice(0, 20);
  s.searchGains = movers.filter((m) => m.diff >= 3).sort((a, b) => b.diff - a.diff).slice(0, 20);

  // 5. 新しく表示され始めた検索語（前期間は表示なし）
  const prevQ = new Set(gs.queriesPrev.map((r) => r.query));
  s.newQueries = gs.queries.filter((r) => !prevQ.has(r.query) && r.impressions >= 10).sort((a, b) => b.impressions - a.impressions).slice(0, 30);

  // 6. 流入はあるのにすぐ離脱されるランディングページ
  const siteEng = ga.totals.find((r) => r.dateRange === "date_range_0")?.engagementRate ?? 0;
  s.weakLanding = ga.landing
    .filter((r) => r.sessions >= 15 && r.landingPage !== "(not set)" && r.engagementRate < siteEng - 0.15)
    .sort((a, b) => b.sessions * (siteEng - b.engagementRate) - a.sessions * (siteEng - a.engagementRate))
    .slice(0, 20)
    .map((r) => ({ ...r, siteEngagementRate: siteEng }));

  // 7. 閲覧は多いがクリックがほとんど記録されていないページ（次の行動に進めていない可能性）
  const pv = new Map(ga.pages.map((r) => [r.pagePath, r.screenPageViews]));
  const hmMap = new Map(hm.paths.map((p) => [p.path, p]));
  s.lowInteraction = ga.pages
    .filter((r) => r.screenPageViews >= 30)
    .map((r) => ({ path: r.pagePath, pageViews: r.screenPageViews, clicks: hmMap.get(r.pagePath)?.clicks ?? 0 }))
    .map((r) => ({ ...r, clicksPerView: r.clicks / r.pageViews }))
    .sort((a, b) => a.clicksPerView - b.clicksPerView)
    .slice(0, 20);

  // 8. ページ下部のクリックがほぼない（下まで読まれていない／下部の導線が弱い）
  s.topHeavyClicks = hm.paths
    .filter((p) => p.clicks >= 30 && p.bandShare[0] >= 0.75)
    .map((p) => ({ path: p.path, clicks: p.clicks, topShare: p.bandShare[0], pageViews: pv.get(p.path) ?? null }))
    .slice(0, 20);

  // 9. 計測の穴（成果イベントが無い・外部リンククリックが取れていない等）
  const evNames = new Set(ga.events.filter((e) => e.dateRange === "date_range_0").map((e) => e.eventName));
  s.trackingGaps = [];
  if (!evNames.has("gym_website_click")) s.trackingGaps.push("gym_website_click（ジム公式サイトへの送客）が0件。計測コードが本番に出ていないか、まだ発生していない");
  if (!(ga.totals.find((r) => r.dateRange === "date_range_0")?.keyEvents > 0)) s.trackingGaps.push("GA4 のキーイベントが0件。GA4 の管理画面で gym_website_click / gym_phone_click / form_submit をキーイベントに指定していない可能性");
  if (!evNames.has("click")) s.trackingGaps.push("外部リンククリック（click イベント）が記録されていない。GA4 の拡張計測機能で「離脱クリック」が無効の可能性");
  if (!evNames.has("form_submit")) s.trackingGaps.push("form_submit イベントが無い。問い合わせ・掲載申請フォームの送信が計測できていない可能性");

  return s;
}

// ---------------------------------------------------------------
// 実行
// ---------------------------------------------------------------
const settle = async (name, fn) => {
  try {
    const r = await fn();
    log(`${name} 完了`);
    return r;
  } catch (e) {
    warnings.push(`${name}: ${e.message}`);
    return null;
  }
};

if (INDEX_ONLY) {
  fs.mkdirSync(OUT_ROOT, { recursive: true });
  const ix = await settle("インデックス状況", () => collectIndex(null));
  if (ix) {
    console.log(`今回調べた件数: ${ix.inspectedThisRun}（サイトマップ ${ix.sitemapUrlCount} 件）`);
    console.log(Object.entries(ix.byType).map(([t, v]) => `${t} 登録 ${v.indexed} / 調査 ${v.checked} / 全 ${v.sitemapUrls}`).join("\n"));
  }
  if (warnings.length) console.log(`警告:\n- ${warnings.join("\n- ")}`);
  process.exit(0);
}

const [ga, gs, hm, cl] = await Promise.all([
  settle("GA4", collectGa4),
  settle("Search Console", collectGsc),
  settle("ヒートマップ", collectHeatmap),
  settle("Clarity", collectClarity),
]);
const ix = await settle("インデックス状況", () => collectIndex(gs));

const write = (name, data) => fs.writeFileSync(path.join(SNAP_DIR, name), JSON.stringify(data, null, 1));
if (ga) write("ga4.json", ga);
if (gs) write("gsc.json", gs);
if (hm) write("heatmap.json", hm);
if (cl) write("clarity.json", cl);
if (ix) write("index.json", ix);
const signals = ga && gs && hm ? buildSignals(ga, gs, hm) : null;
if (signals) write("signals.json", signals);
write("meta.json", { collectedAt: new Date().toISOString(), days: DAYS, ga4Period: ga?.period, gscPeriod: gs?.period, warnings });

console.log(`保存先: ${SNAP_DIR}`);
if (ga) {
  const [c, p] = [ga.totals.find((r) => r.dateRange === "date_range_0") ?? ga.totals[0], ga.totals[1]];
  console.log(`GA4 セッション ${c?.sessions ?? 0}（前期間 ${p?.sessions ?? "-"}）`);
}
if (gs) console.log(`GSC クリック ${gs.totals?.clicks ?? 0} / 表示 ${gs.totals?.impressions ?? 0}（前期間 ${gs.totalsPrev?.clicks ?? 0} / ${gs.totalsPrev?.impressions ?? 0}）`);
if (hm) console.log(`ヒートマップ クリック ${hm.totalClicks}`);
if (ix) console.log(`インデックス（蓄積分）: ${Object.entries(ix.byType).map(([t, v]) => `${t} ${v.indexed}/${v.checked}（全${v.sitemapUrls}）`).join(" / ")}`);
if (signals) console.log(Object.entries(signals).map(([k, v]) => `${k}: ${v.length}`).join(" / "));
if (warnings.length) console.log(`警告:\n- ${warnings.join("\n- ")}`);
