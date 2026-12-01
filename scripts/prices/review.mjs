// 料金データの再確認（要確認 needs_review になったジムをもう一度読み直して確定させる）
//
// extract.mjs の結果（--src、既定 ../price-data/full）のうち needs_review のジムについて、
// 同じページの文章と1回目の抽出結果・要確認の理由を Claude に渡し、決め切れるものは決めさせる。
// 決め切れたうえで、金額がページの文章にあるか等の機械的な照合も通ったジムだけを「抽出OK」にする。
//
// 使い方（fitbase/ で実行）。途中で止まっても再実行で続きから進む。
//   node scripts/prices/review.mjs direct  --limit 20   未処理分を通常の API で処理（試験・再試行用）
//   node scripts/prices/review.mjs submit               未処理分を Batch API に送る
//   node scripts/prices/review.mjs collect              Batch の結果を回収
//   node scripts/prices/review.mjs verify               照合して --out に results.json（抽出OKになったジムだけ）と summary.md を作る
//   反映: node scripts/prices/apply.mjs --out ../price-data/review [--commit]
//
// DB には書き込まない（書き込みは apply.mjs）。

import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { SCHEMA, SYSTEM, verify, taxIncluded, summarize } from "./shared.mjs";

const COMMAND = process.argv[2];
const args = Object.fromEntries(
  process.argv.slice(3).reduce((acc, a, i, arr) => {
    if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1]?.startsWith("--") || arr[i + 1] == null ? "1" : arr[i + 1]]);
    return acc;
  }, []),
);
const SRC = path.resolve(args.src ?? "../price-data/full");
const OUT = path.resolve(args.out ?? "../price-data/review");
const RAW_DIR = path.join(OUT, "raw");
const MODEL = args.model ?? "claude-opus-5-5";
const PRICE_IN = 4 / 1e6; // Claude Opus 5.5 入力 $/token（Batch はこの半額）
const PRICE_OUT = 20 / 1e6;

for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const anthropic = new Anthropic();

const readJson = (p, fallback) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : fallback);
const writeJson = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2));
const rawPath = (id) => path.join(RAW_DIR, `${id}.json`);
const batchesPath = () => path.join(OUT, "batches.json");

// ---------------------------------------------------------------
// 再確認の指示
// ---------------------------------------------------------------
const REVIEW_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["decision", "decision_reason", "changes", "gym_type", "gym_type_reason", "plans", "notes"],
  properties: {
    decision: { type: "string", enum: ["resolved", "unresolved"] },
    decision_reason: { type: "string" },
    changes: { type: "string" },
    gym_type: SCHEMA.properties.gym_type,
    gym_type_reason: SCHEMA.properties.gym_type_reason,
    plans: SCHEMA.properties.plans,
    notes: SCHEMA.properties.notes,
  },
};

const REVIEW_SYSTEM = `${SYSTEM.replace(/\n# 要確認（review_needed）[\s\S]*$/, "")}

# 今回の役割: 要確認になったジムの再確認
このジムは1回目の抽出で「要確認」になりました。ページの文章を読み直し、上の抽出ルールに次の基準を加えてプランを確定させてください。
1回目の結果は参考です。誤りは直し、取り出し漏れは足してかまいません（ルールは同じ）。

## 決め切るための基準
- 「月額」と書かれていても、期間（2か月・3か月など）が決まった契約で、期間全体の総額がページに書かれているもの → course として総額を入れる。総額が書かれていなければそのプランは入れない（自分で掛け算しない）。
- 期間と回数が決まった短期集中として案内されている回数パック → course。期限はあっても単に回数券として売っているもの → ticket。
- 同じプランの金額がページ内で食い違うとき → 料金ページ・料金表の金額を、トップページの紹介文・広告文・よくある質問より優先する。料金表どうしで食い違うときは、そのプランは入れない。
- 料金の改定予定が書かれているとき → 今の料金を入れる。
- 種別（月額か1回料金か等）や金額をどうしても決め切れないプランは、そのプランだけ入れない。確かな他のプランは残す。
- 店舗: ページが対象ジムの店舗のもの、店舗が1つだけのサイト、または「全店共通」「全店舗同一料金」等と書かれている場合は、対象ジムの料金として扱う。別の店舗の料金しか無く、共通とも書かれていない場合は unresolved にする。

## decision
- resolved: 残したプランのすべてについて、種別・金額・税込か税抜かを確定でき、対象ジムの料金と言える。プランが1つ以上残っている。
- unresolved: プランが1つも残らない、対象ジムの料金と言えない、またはまだ決め切れない点がある。
decision_reason には判断の理由を1文で書く。changes には1回目の結果から変えた点（外したプラン・種別や金額の訂正・追加）を簡潔に書く。変更がなければ「変更なし」。`;

function buildParams(item) {
  const { gym, pages } = item;
  const first = item.result.plans.map((p, i) => ({
    no: i + 1,
    plan_type: p.plan_type,
    name: p.name,
    price: p.price,
    tax: p.tax,
    sessions: p.sessions,
    duration_weeks: p.duration_weeks,
    session_minutes: p.session_minutes,
    page: p.page,
    evidence: p.evidence,
    金額がページにあるか: p.check.priceFound,
  }));
  const content =
    `# 対象ジム\n名前: ${gym.name}\n住所: ${gym.address ?? "不明"}\n公式サイト: ${gym.website_url}\n\n` +
    `# 1回目の抽出結果\nジムの種類: ${item.result.gym_type}（${item.result.gym_type_reason}）\n` +
    `要確認の理由:\n${item.result.flags.map((f) => `- ${f}`).join("\n")}\n` +
    (item.result.notes ? `メモ: ${item.result.notes}\n` : "") +
    `プラン:\n${JSON.stringify(first, null, 1)}\n\n` +
    pages.map((p, i) => `# [ページ${i + 1}] ${p.url}\n${p.text}`).join("\n\n");
  return {
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "high", format: { type: "json_schema", schema: REVIEW_SCHEMA } },
    system: REVIEW_SYSTEM,
    messages: [{ role: "user", content }],
  };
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
// 対象
// ---------------------------------------------------------------
/** 1回目で needs_review になったジム（ページ本文つき）。--type personal で種類を絞れる */
function loadTargets() {
  const { results } = readJson(path.join(SRC, "results.json"));
  return results
    .filter((r) => r.status === "needs_review")
    .filter((r) => !args.type || r.gym_type === args.type)
    .map((r) => {
      const page = readJson(path.join(SRC, "pages", `${r.gym.id}.json`));
      return { gym: r.gym, pages: page.pages, result: r };
    });
}

function pendingIds() {
  const ids = new Set();
  for (const b of readJson(batchesPath(), [])) if (!b.collected) for (const id of b.ids) ids.add(id);
  return ids;
}

function todo({ retry = false } = {}) {
  const pending = pendingIds();
  return loadTargets().filter((t) => {
    if (pending.has(t.gym.id)) return false;
    const raw = readJson(rawPath(t.gym.id), null);
    return !raw || (retry && !raw.ok);
  });
}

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

// ---------------------------------------------------------------
// コマンド
// ---------------------------------------------------------------
async function cmdDirect() {
  let items = todo({ retry: Boolean(args.retry) });
  if (args.limit) items = items.slice(0, Number(args.limit));
  console.log(`通常の API で ${items.length} 件を処理`);
  let done = 0;
  await runPool(items, 5, async (item) => {
    let r;
    try {
      const res = await anthropic.beta.messages.create({
        ...buildParams(item),
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      r = { ...parseMessage(res), mode: "direct" };
    } catch (e) {
      r = { ok: false, error: String(e.message ?? e).slice(0, 200), usage: { input: 0, output: 0 }, mode: "direct" };
    }
    writeJson(rawPath(item.gym.id), r);
    done++;
    console.log(`[${done}/${items.length}] ${r.ok ? r.data.decision : `失敗 ${r.error}`} ${item.gym.name}`);
  });
}

async function cmdSubmit() {
  const items = todo({ retry: Boolean(args.retry) });
  if (!items.length) return console.log("送るものはありません");
  const requests = items.map((item) => ({ custom_id: item.gym.id, params: buildParams(item) }));
  const batch = await anthropic.messages.batches.create({ requests });
  const batches = readJson(batchesPath(), []);
  batches.push({ id: batch.id, createdAt: new Date().toISOString(), ids: items.map((i) => i.gym.id), collected: false });
  writeJson(batchesPath(), batches);
  console.log(`Batch ${batch.id} を送信（${items.length} 件）`);
}

async function cmdCollect() {
  const batches = readJson(batchesPath(), []);
  for (const b of batches.filter((x) => !x.collected)) {
    const info = await anthropic.messages.batches.retrieve(b.id);
    const c = info.request_counts;
    console.log(`Batch ${b.id}: ${info.processing_status}（処理中 ${c.processing}・成功 ${c.succeeded}・失敗 ${c.errored}・期限切れ ${c.expired}）`);
    if (info.processing_status !== "ended") continue;
    for await (const r of await anthropic.messages.batches.results(b.id)) {
      writeJson(
        rawPath(r.custom_id),
        r.result.type === "succeeded"
          ? { ...parseMessage(r.result.message), mode: "batch" }
          : { ok: false, error: `Batch ${r.result.type}`, usage: { input: 0, output: 0 }, mode: "batch" },
      );
    }
    b.collected = true;
    b.collectedAt = new Date().toISOString();
    writeJson(batchesPath(), batches);
  }
}

const yen = (n) => (n == null ? "—" : `${n.toLocaleString()}円`);

function cmdVerify() {
  const out = [];
  const rows = [];
  let cost = 0;
  const tally = {};
  for (const item of loadTargets()) {
    const raw = readJson(rawPath(item.gym.id), null);
    if (!raw) continue;
    if (raw.usage) cost += (raw.usage.input * PRICE_IN + raw.usage.output * PRICE_OUT) * (raw.mode === "batch" ? 0.5 : 1);
    let outcome;
    let reason;
    let summary = null;
    if (!raw.ok) {
      outcome = "エラー";
      reason = raw.error;
    } else {
      const d = raw.data;
      const plans = d.plans.map((p) => ({ ...p, price_tax_in: taxIncluded(p), check: verify(p, item.pages) }));
      const checked = summarize({ ...d, review_needed: false }, plans);
      summary = checked.summary;
      if (d.decision !== "resolved") {
        outcome = "要確認のまま";
        reason = d.decision_reason;
      } else if (!plans.some((p) => p.plan_type !== "other")) {
        outcome = "要確認のまま";
        reason = "料金プランが残らなかった（その他の項目だけ）";
      } else if (checked.flags.length) {
        outcome = "要確認のまま";
        reason = `照合で不一致: ${checked.flags.join("、")}`;
      } else {
        outcome = "抽出OK";
        reason = d.decision_reason;
        out.push({
          gym: item.gym,
          pages: item.result.pages,
          status: "extracted",
          gym_type: d.gym_type,
          gym_type_reason: d.gym_type_reason,
          plans,
          notes: [d.notes, `再確認: ${d.changes}`].filter(Boolean).join(" / "),
          summary,
          flags: [],
        });
      }
      rows.push({ item, d, outcome, reason, summary });
    }
    tally[outcome] = (tally[outcome] ?? 0) + 1;
  }
  fs.mkdirSync(OUT, { recursive: true });
  writeJson(path.join(OUT, "results.json"), { meta: { model: MODEL, ranAt: new Date().toISOString(), count: out.length, costUsd: Number(cost.toFixed(2)) }, results: out });

  const before = (r) => r.item.result.summary ?? {};
  const md = [
    `# 料金の再確認 ${new Date().toLocaleDateString("sv-SE")}`,
    "",
    `${Object.entries(tally).map(([k, v]) => `${k} ${v}件`).join("・")}（費用 約 $${cost.toFixed(2)}）`,
    "",
    "| 結果 | ジム | 種類 | 月額 前→後 | コース総額 前→後 | 理由 | 変更点 |",
    "|---|---|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.outcome} | ${r.item.gym.name} | ${r.d.gym_type} | ${yen(before(r).monthly_fee_min)}→${yen(r.summary?.monthly_fee_min)} | ${yen(before(r).total_price_min)}→${yen(r.summary?.total_price_min)} | ${String(r.reason).replace(/\|/g, "／")} | ${String(r.d.changes).replace(/\|/g, "／")} |`,
    ),
  ];
  fs.writeFileSync(path.join(OUT, "summary.md"), md.join("\n"));
  console.log(JSON.stringify(tally), `抽出OK ${out.length} 件を ${path.join(OUT, "results.json")} に出力、約 $${cost.toFixed(2)}`);
}

const COMMANDS = { direct: cmdDirect, submit: cmdSubmit, collect: cmdCollect, verify: cmdVerify };
if (!COMMANDS[COMMAND]) {
  console.error(`使い方: node scripts/prices/review.mjs <${Object.keys(COMMANDS).join("|")}> [--src DIR] [--out DIR] [--type personal] [--limit N]`);
  process.exit(1);
}
fs.mkdirSync(RAW_DIR, { recursive: true });
Promise.resolve(COMMANDS[COMMAND]()).catch((e) => {
  console.error(e);
  process.exit(1);
});
