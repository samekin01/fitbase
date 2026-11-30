import Link from "next/link";
import type { AreaStats } from "@/lib/area-stats";
import { formatJaDate } from "@/lib/site";

// エリアページの「データで見る〇〇のパーソナルジム」と「よくある質問」。
// 文章は掲載データから機械的に組み立てる（数字が変われば文面も自動で変わる）。

type Props = {
  areaName: string;
  stats: AreaStats;
  /** 検索ページへの絞り込みリンク用（例: "pref=aichi&city=nagoya"） */
  searchQuery: string;
};

const box: React.CSSProperties = {
  backgroundColor: "var(--color-white)",
  border: "1px solid var(--color-gray-200)",
  borderRadius: "var(--radius-md)",
  padding: "1.25rem 1.5rem",
  marginTop: "1.5rem",
};
const th: React.CSSProperties = {
  textAlign: "left",
  fontWeight: 600,
  color: "var(--color-gray-700)",
  backgroundColor: "var(--color-gray-50, #F9FAFB)",
  borderBottom: "1px solid var(--color-gray-200)",
  padding: "0.5rem 0.75rem",
};
const td: React.CSSProperties = { borderBottom: "1px solid var(--color-gray-100, #F3F4F6)", padding: "0.5rem 0.75rem" };
const num: React.CSSProperties = { ...td, textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };

/** 本文の要約文（ページ冒頭・FAQ 共通） */
export function areaLeadSentence(areaName: string, s: AreaStats): string {
  const f = Object.fromEntries(s.features.map((x) => [x.key, x])) as Record<string, AreaStats["features"][number]>;
  return (
    `FitBaseに掲載している${areaName}のパーソナルジムは${s.total.toLocaleString()}件です。` +
    `そのうち体験レッスンありは${f.has_trial.count}件（${f.has_trial.pct}%）、女性向けは${f.is_female_friendly.count}件、` +
    `完全個室は${f.has_private_room.count}件、食事指導ありは${f.has_nutrition_support.count}件、コンテスト対応は${f.supports_contest.count}件です。`
  );
}

function breakdownSentence(areaName: string, s: AreaStats): string | null {
  const top = s.breakdown.slice(0, 3);
  if (!s.breakdownLabel || top.length < 2) return null;
  const rest = top.slice(1).map((r) => `${r.name}（${r.count}件）`).join("、");
  return `${s.breakdownLabel}別では${top[0].name}が${top[0].count}件で最も多く、${rest}と続きます。`;
}

export function areaFaq(areaName: string, s: AreaStats, searchQuery: string) {
  const f = Object.fromEntries(s.features.map((x) => [x.key, x])) as Record<string, AreaStats["features"][number]>;
  const breakdown = breakdownSentence(areaName, s);
  const link = (param: string) => `/search/?${searchQuery}&${param}=1`;
  return [
    {
      q: `${areaName}にパーソナルジムは何件ありますか？`,
      a: `FitBaseに掲載している${areaName}のパーソナルジムは${s.total.toLocaleString()}件です。${breakdown ?? ""}`,
    },
    {
      q: `${areaName}で体験レッスンを受けられるパーソナルジムはありますか？`,
      a: `体験レッスンありのジムは${f.has_trial.count}件で、掲載ジムの${f.has_trial.pct}%です。体験の料金や内容はジムごとに異なるため、各ジムのページでご確認ください。`,
      href: link("trial"),
      linkLabel: `${areaName}の体験レッスンありのジムを見る`,
    },
    {
      q: `${areaName}に女性向けのパーソナルジムはありますか？`,
      a: `女性向けの特徴があるジムは${f.is_female_friendly.count}件です。女性トレーナーの在籍や女性専用などの条件は、各ジムのページで確認できます。`,
      href: link("female"),
      linkLabel: `${areaName}の女性向けのジムを見る`,
    },
    {
      q: `${areaName}で完全個室のパーソナルジムはありますか？`,
      a: `完全個室でトレーニングできるジムは${f.has_private_room.count}件（${f.has_private_room.pct}%）です。`,
      href: link("private"),
      linkLabel: `${areaName}の完全個室のジムを見る`,
    },
  ];
}

export function areaFaqLd(areaName: string, s: AreaStats, searchQuery: string) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: areaFaq(areaName, s, searchQuery).map((x) => ({
      "@type": "Question",
      name: x.q,
      acceptedAnswer: { "@type": "Answer", text: x.a },
    })),
  };
}

export function AreaSummary({ areaName, stats, searchQuery }: Props) {
  if (stats.total === 0) return null;
  const breakdown = breakdownSentence(areaName, stats);
  const asOf = formatJaDate(new Date());
  const faq = areaFaq(areaName, stats, searchQuery);

  return (
    <>
      <section style={box} aria-labelledby="area-data-heading">
        <h2 id="area-data-heading" className="section-title" style={{ marginBottom: "0.75rem" }}>
          データで見る{areaName}のパーソナルジム
        </h2>
        <p style={{ fontSize: "0.875rem", lineHeight: 1.85, color: "var(--color-gray-700)", marginBottom: "1rem" }}>
          {areaLeadSentence(areaName, stats)}
          {breakdown}
        </p>

        <div style={{ display: "flex", gap: "1.5rem", flexWrap: "wrap", alignItems: "flex-start" }}>
          <table style={{ flex: "1 1 280px", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
            <caption style={{ textAlign: "left", fontSize: "0.8125rem", fontWeight: 600, marginBottom: "0.375rem" }}>
              特徴別の件数
            </caption>
            <thead>
              <tr>
                <th style={th}>特徴</th>
                <th style={{ ...th, textAlign: "right" }}>件数</th>
                <th style={{ ...th, textAlign: "right" }}>割合</th>
              </tr>
            </thead>
            <tbody>
              {stats.features.map((f) => (
                <tr key={f.key}>
                  <td style={td}>
                    <Link href={`/search/?${searchQuery}&${f.param}=1`} style={{ color: "#1558D6" }}>
                      {f.label}
                    </Link>
                  </td>
                  <td style={num}>{f.count.toLocaleString()}件</td>
                  <td style={num}>{f.pct}%</td>
                </tr>
              ))}
              <tr>
                <td style={td}>料金を掲載しているジム</td>
                <td style={num}>{stats.withPrice.toLocaleString()}件</td>
                <td style={num}>{stats.total ? Math.round((stats.withPrice / stats.total) * 100) : 0}%</td>
              </tr>
            </tbody>
          </table>

          {stats.breakdownLabel && stats.breakdown.length >= 2 && (
            <table style={{ flex: "1 1 220px", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
              <caption style={{ textAlign: "left", fontSize: "0.8125rem", fontWeight: 600, marginBottom: "0.375rem" }}>
                {stats.breakdownLabel}別の件数（上位{Math.min(10, stats.breakdown.length)}）
              </caption>
              <thead>
                <tr>
                  <th style={th}>{stats.breakdownLabel}</th>
                  <th style={{ ...th, textAlign: "right" }}>件数</th>
                </tr>
              </thead>
              <tbody>
                {stats.breakdown.slice(0, 10).map((r) => (
                  <tr key={r.name}>
                    <td style={td}>
                      {r.href ? (
                        <Link href={r.href} style={{ color: "#1558D6" }}>
                          {r.name}
                        </Link>
                      ) : (
                        r.name
                      )}
                    </td>
                    <td style={num}>{r.count.toLocaleString()}件</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <p style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", marginTop: "0.875rem", marginBottom: 0 }}>
          ※ {asOf}時点のFitBase掲載データより集計。各ジムの特徴は公式サイト等の公開情報をもとに判定しています（
          <Link href="/policy/" style={{ color: "inherit", textDecoration: "underline" }}>
            掲載ポリシー
          </Link>
          ）。
        </p>
      </section>

      <section style={box} aria-labelledby="area-faq-heading">
        <h2 id="area-faq-heading" className="section-title" style={{ marginBottom: "0.5rem" }}>
          {areaName}のパーソナルジムに関するよくある質問
        </h2>
        <dl style={{ margin: 0 }}>
          {faq.map((x) => (
            <div key={x.q} style={{ padding: "0.875rem 0", borderTop: "1px solid var(--color-gray-100, #F3F4F6)" }}>
              <dt style={{ fontSize: "0.9375rem", fontWeight: 700, color: "var(--color-gray-900)", marginBottom: "0.375rem" }}>
                Q. {x.q}
              </dt>
              <dd style={{ margin: 0, fontSize: "0.875rem", lineHeight: 1.8, color: "var(--color-gray-700)" }}>
                A. {x.a}
                {x.href && (
                  <>
                    {" "}
                    <Link href={x.href} style={{ color: "#1558D6" }}>
                      {x.linkLabel}
                    </Link>
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
