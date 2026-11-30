// extract.mjs verify の results.json を DB に反映する
//
//   node scripts/prices/apply.mjs --out ../price-data/full            確認のみ（書き込まない）
//   node scripts/prices/apply.mjs --out ../price-data/full --commit   書き込む
//
// 前提: supabase/migrations/016_price_data.sql を実行済みであること。
// - 抽出できたジム: AI 由来のプラン（source='ai'）を入れ替える。gyms の料金サマリーはトリガーで再計算される。
//   ページの文章と照合できなかった金額・「その他」種別のプランは入れない。
// - 料金記載なし・取得できず: 今の料金はそのまま残し、確認状態だけ記録する（相場の計算からは外れる）。

import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1]?.startsWith("--") || arr[i + 1] == null ? "1" : arr[i + 1]]);
    return acc;
  }, []),
);
const OUT = path.resolve(args.out ?? "../price-data/full");
const COMMIT = Boolean(args.commit);

for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const PLAN_ORDER = { trial: 0, admission: 1, single: 2, monthly: 3, course: 4, ticket: 5 };

function planRows(r) {
  const seen = new Set();
  return r.plans
    .filter((p) => p.plan_type !== "other" && p.check.priceFound)
    .filter((p) => {
      const k = `${p.plan_type}|${p.name}|${p.price_tax_in}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => PLAN_ORDER[a.plan_type] - PLAN_ORDER[b.plan_type] || a.price_tax_in - b.price_tax_in)
    .map((p, i) => ({
      gym_id: r.gym.id,
      name: p.name,
      plan_type: p.plan_type,
      price: p.price_tax_in,
      sessions: p.sessions,
      duration_weeks: p.duration_weeks,
      session_minutes: p.session_minutes,
      tax_converted: p.tax === "excluded",
      note: p.tax === "unknown" ? "税込・税抜の表記なし" : null,
      evidence: p.evidence,
      source_url: p.check.sourceUrl,
      source: "ai",
      sort_order: i,
    }));
}

async function main() {
  const { results } = JSON.parse(fs.readFileSync(path.join(OUT, "results.json"), "utf8"));
  const now = new Date().toISOString();
  const tally = { plans: 0, withPlans: 0, cleared: 0, statusOnly: 0, skipped: 0 };
  let done = 0;

  for (const r of results) {
    const status = { extracted: "extracted", needs_review: "needs_review", not_found: "not_found", fetch_failed: "fetch_failed" }[r.status];
    if (!status) {
      tally.skipped++; // AI のエラー・未処理
      continue;
    }
    const gymUpdate = {
      price_status: status,
      price_source_urls: r.pages.map((p) => p.url),
      price_checked_at: now,
      ...(r.gym_type ? { gym_type: r.gym_type, gym_type_evidence: r.gym_type_reason } : {}),
    };
    const rows = status === "extracted" || status === "needs_review" ? planRows(r) : [];
    // サイトを読めたのに使える料金が無かったジムは、確かめようのない旧い料金を消す
    const clearFees = status !== "fetch_failed" && rows.length === 0;
    const CLEARED = { admission_fee: null, monthly_fee_min: null, total_price_min: null, trial_fee: null, price_per_session_min: null };
    if (rows.length) {
      tally.withPlans++;
      tally.plans += rows.length;
    } else if (clearFees) tally.cleared++;
    else tally.statusOnly++;

    if (COMMIT) {
      if (clearFees) Object.assign(gymUpdate, CLEARED);
      if (rows.length) {
        // 入会金・体験料はトリガーが旧値を引き継ぐので、先に消してから入れ直す
        const pre = await supabase.from("gyms").update({ admission_fee: null, trial_fee: null }).eq("id", r.gym.id);
        if (pre.error) throw new Error(`${r.gym.name}: ${pre.error.message}`);
        const del = await supabase.from("gym_plans").delete().eq("gym_id", r.gym.id).eq("source", "ai");
        if (del.error) throw new Error(`${r.gym.name}: ${del.error.message}`);
        const ins = await supabase.from("gym_plans").insert(rows);
        if (ins.error) throw new Error(`${r.gym.name}: ${ins.error.message}`);
      }
      const up = await supabase.from("gyms").update(gymUpdate).eq("id", r.gym.id);
      if (up.error) throw new Error(`${r.gym.name}: ${up.error.message}`);
      done++;
      if (done % 100 === 0) console.log(`[${done}] 書き込み中…`);
    }
  }

  console.log(
    `${COMMIT ? "書き込み完了" : "確認のみ（--commit で書き込み）"}: プランを入れるジム ${tally.withPlans} 件（プラン ${tally.plans} 件）、旧い料金を消す ${tally.cleared} 件、旧い料金を残す（取得できず） ${tally.statusOnly} 件、対象外 ${tally.skipped} 件`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
