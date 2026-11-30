// extract.mjs の results.json から確認用の HTML を作る
//   node scripts/prices/report.mjs ../price-data/pilot

import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(process.argv[2] ?? "../price-data/pilot");
const { meta, results } = JSON.parse(fs.readFileSync(path.join(dir, "results.json"), "utf8"));

const TYPE = { personal: "パーソナル", self: "セルフジム", fitness_club: "総合フィットネス", studio: "スタジオ", other: "その他" };
const PLAN = { trial: "体験", single: "1回", monthly: "月額", course: "コース総額", ticket: "回数券", admission: "入会金", other: "その他" };
const STATUS = {
  extracted: "抽出OK",
  needs_review: "要確認",
  not_found: "料金記載なし",
  fetch_failed: "取得できず",
  error: "エラー",
};
const TAX = { included: "税込", excluded: "税抜→換算", unknown: "表記なし" };

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const yen = (n) => (n == null ? "—" : `${n.toLocaleString()}円`);

const count = (k) => results.filter((r) => r.status === k).length;
const typeCount = (k) => results.filter((r) => r.gym_type === k).length;
const plans = results.flatMap((r) => r.plans ?? []);
const mismatch = plans.filter((p) => !p.check.priceFound).length;

function compareCell(oldV, newV) {
  if (oldV == null && newV == null) return `<td class="num muted">—</td>`;
  const changed = oldV !== newV;
  return `<td class="num${changed ? " changed" : ""}">${yen(newV)}${changed ? `<div class="old">旧 ${yen(oldV)}</div>` : ""}</td>`;
}

const rows = results
  .map((r, i) => {
    const g = r.gym;
    const s = r.summary ?? {};
    const planRows = (r.plans ?? [])
      .map(
        (p) => `<tr>
          <td>${PLAN[p.plan_type]}</td>
          <td>${esc(p.name)}</td>
          <td class="num">${yen(p.price_tax_in)}</td>
          <td>${TAX[p.tax]}</td>
          <td>${[p.sessions && `${p.sessions}回`, p.duration_weeks && `${p.duration_weeks}週`, p.session_minutes && `${p.session_minutes}分`].filter(Boolean).join("・") || "—"}</td>
          <td class="${p.check.priceFound ? "ok" : "ng"}">${p.check.priceFound ? "一致" : "不一致"}</td>
          <td class="evidence">${esc(p.evidence)}</td>
        </tr>`,
      )
      .join("");
    return `<section class="gym" id="g${i + 1}">
      <h2><span class="no">${i + 1}</span>${esc(g.name)} <span class="badge s-${r.status}">${STATUS[r.status]}</span>${r.gym_type ? ` <span class="badge t">${TYPE[r.gym_type]}</span>` : ""}</h2>
      <p class="meta">${esc(g.address ?? "")}　<a href="https://fitbase.jp/gyms/${esc(g.slug)}/" target="_blank">FitBase</a>　<a href="${esc(g.website_url)}" target="_blank">公式サイト</a></p>
      ${r.error ? `<p class="err">${esc(r.error)}</p>` : ""}
      ${r.gym_type_reason ? `<p class="reason">種類の判定：${esc(r.gym_type_reason)}</p>` : ""}
      ${r.flags?.length ? `<p class="flags">要確認の理由：${r.flags.map(esc).join("、")}</p>` : ""}
      ${
        r.summary
          ? `<table class="sum"><thead><tr><th>月額（最安）</th><th>コース総額（最安）</th><th>1回（最安）</th><th>体験</th><th>入会金</th></tr></thead>
        <tbody><tr>${compareCell(g.monthly_fee_min, s.monthly_fee_min)}${compareCell(g.total_price_min, s.total_price_min)}<td class="num">${yen(s.price_per_session_min)}</td>${compareCell(g.trial_fee, s.trial_fee)}${compareCell(g.admission_fee, s.admission_fee)}</tr></tbody></table>`
          : ""
      }
      ${planRows ? `<table class="plans"><thead><tr><th>種別</th><th>プラン名</th><th>税込</th><th>税表記</th><th>回数・期間</th><th>照合</th><th>根拠（ページの記載）</th></tr></thead><tbody>${planRows}</tbody></table>` : ""}
      ${r.notes ? `<p class="notes">メモ：${esc(r.notes)}</p>` : ""}
      ${r.pages?.length ? `<p class="pages">読んだページ：${r.pages.map((p) => `<a href="${esc(p.url)}" target="_blank">${esc(p.url.replace(/^https?:\/\//, "").slice(0, 60))}</a>`).join("　")}</p>` : ""}
    </section>`;
  })
  .join("\n");

const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>料金データ抽出 試験結果（${results.length}件）</title>
<style>
  body{font-family:-apple-system,"Hiragino Sans","Hiragino Kaku Gothic ProN",Meiryo,sans-serif;color:#222;background:#f5f5f5;margin:0;font-size:14px;line-height:1.6}
  .wrap{max-width:1100px;margin:0 auto;padding:20px}
  h1{font-size:20px;margin:0 0 8px}
  .lead{color:#555;margin:0 0 16px}
  table{border-collapse:collapse;width:100%;background:#fff}
  th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}
  th{background:#f0f0f0;font-weight:600;white-space:nowrap}
  .num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
  .overview{margin-bottom:20px}
  .overview td{width:12.5%}
  .gym{background:#fff;border:1px solid #ddd;padding:14px 16px;margin-bottom:14px}
  .gym h2{font-size:16px;margin:0 0 4px}
  .no{display:inline-block;min-width:28px;color:#888;font-weight:400}
  .badge{display:inline-block;font-size:12px;font-weight:600;padding:1px 8px;border:1px solid #ccc;margin-left:4px;vertical-align:1px}
  .s-extracted{background:#e8f4ea;border-color:#9ccaa5;color:#1d6b2c}
  .s-needs_review{background:#fff4e0;border-color:#e8b866;color:#8a5a00}
  .s-not_found,.s-fetch_failed,.s-error{background:#f3f3f3;color:#666}
  .t{background:#eef3fb;border-color:#a9bde0;color:#284a85}
  .meta,.pages,.notes,.reason{color:#555;font-size:13px;margin:4px 0}
  .flags{color:#8a5a00;font-weight:600;margin:4px 0}
  .err{color:#a00;margin:4px 0}
  .sum{margin:8px 0}
  .plans{margin:8px 0;font-size:13px}
  .changed{background:#fffbe6}
  .old{font-size:11px;color:#999}
  .muted{color:#aaa}
  .ok{color:#1d6b2c;white-space:nowrap}
  .ng{color:#b00;font-weight:600;white-space:nowrap}
  .evidence{color:#555;font-size:12px}
  a{color:#1558d6}
</style></head><body><div class="wrap">
<h1>料金データ抽出 試験結果（${results.length}件）</h1>
<p class="lead">モデル：${esc(meta.model)}　実行：${esc(meta.ranAt.slice(0, 16).replace("T", " "))}（UTC）　費用：約 $${meta.costUsd}（入力 ${meta.tokens.input.toLocaleString()}・出力 ${meta.tokens.output.toLocaleString()} トークン）<br>
DB にはまだ書き込んでいません。「旧」は現在 DB に入っている値です。税抜表記の金額は1.1倍して税込に換算しています。「照合」は、その金額が実際に読んだページの文章に書かれていたかを機械的に確かめた結果です。</p>
<table class="overview"><tbody>
<tr><th>抽出OK</th><td class="num">${count("extracted")}件</td><th>要確認</th><td class="num">${count("needs_review")}件</td><th>料金記載なし</th><td class="num">${count("not_found")}件</td><th>取得できず・エラー</th><td class="num">${count("fetch_failed") + count("error")}件</td></tr>
<tr><th>パーソナル</th><td class="num">${typeCount("personal")}件</td><th>セルフジム</th><td class="num">${typeCount("self")}件</td><th>総合フィットネス</th><td class="num">${typeCount("fitness_club")}件</td><th>スタジオ・その他</th><td class="num">${typeCount("studio") + typeCount("other")}件</td></tr>
<tr><th>取り出したプラン</th><td class="num">${plans.length}件</td><th>照合不一致</th><td class="num">${mismatch}件</td><td colspan="4"></td></tr>
</tbody></table>
${rows}
</div></body></html>`;

fs.writeFileSync(path.join(dir, "report.html"), html);
console.log(path.join(dir, "report.html"));
