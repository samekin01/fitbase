import Link from "next/link";
import type { Metadata } from "next";
import { StaticPage } from "@/components/content/StaticPage";
import styles from "@/components/content/StaticPage.module.css";
import { getPriceReport, PRICE_MIN_N, type PriceStats, type PriceKey } from "@/lib/area-stats";
import { ORGANIZATION_ID, SITE_URL, WEBSITE_ID, formatJaDate, isoDate } from "@/lib/site";

// 東海4県のパーソナルジム料金相場。数字はすべて掲載データから毎時再計算する（記事として固定しない）。
export const revalidate = 3600;

const PATH = "/price/";
const TITLE = "東海4県のパーソナルジム料金相場";

const yen = (n: number) => `${n.toLocaleString()}円`;
const get = (p: PriceStats, k: PriceKey) => p.items.find((x) => x.key === k);

export async function generateMetadata(): Promise<Metadata> {
  const r = await getPriceReport();
  const m = get(r.overall, "monthly_fee_min");
  const c = get(r.overall, "total_price_min");
  const description = [
    "愛知・岐阜・三重・静岡のパーソナルジムの料金相場。",
    m ? `月額の中央値は${yen(m.median)}（${m.n}件）` : "",
    c ? `、短期コース総額の中央値は${yen(c.median)}（${c.n}件）。` : "。",
    "県別・市別の相場、価格帯の分布、体験料金を公式サイトの料金から集計。",
  ].join("");
  return { title: TITLE, description, alternates: { canonical: PATH } };
}

function faq(r: Awaited<ReturnType<typeof getPriceReport>>) {
  const m = get(r.overall, "monthly_fee_min");
  const c = get(r.overall, "total_price_min");
  const s = get(r.overall, "price_per_session_min");
  const t = get(r.overall, "trial_fee");
  const out: { q: string; a: string }[] = [];
  if (m)
    out.push({
      q: "東海エリアのパーソナルジムの月額の相場はいくらですか？",
      a: `東海4県（愛知・岐阜・三重・静岡）のパーソナルジムの月額（各ジムで最も安いプラン）の中央値は${yen(m.median)}で、半数のジムが${yen(m.q1)}〜${yen(m.q3)}に収まります（${m.n}件）。`,
    });
  if (c)
    out.push({
      q: "パーソナルジムの短期集中コースの総額の相場はいくらですか？",
      a: `2か月16回などの短期集中コースの総額（各ジムで最も安いコース）の中央値は${yen(c.median)}で、半数のジムが${yen(c.q1)}〜${yen(c.q3)}です（${c.n}件）。`,
    });
  if (s)
    out.push({
      q: "パーソナルトレーニング1回あたりの料金の相場はいくらですか？",
      a: `都度払い・1回券の料金の中央値は${yen(s.median)}で、半数のジムが${yen(s.q1)}〜${yen(s.q3)}です（${s.n}件）。`,
    });
  if (t)
    out.push({
      q: "パーソナルジムの体験は無料で受けられますか？",
      a: `体験料金を確認できた${t.n}件のうち${r.overall.freeTrial}件（${Math.round((r.overall.freeTrial / t.n) * 100)}%）が無料体験を実施しています。体験料金の中央値は${yen(t.median)}です。`,
    });
  return out;
}

function Cell({ p, k }: { p: PriceStats; k: PriceKey }) {
  const x = get(p, k);
  return (
    <td className={styles.num}>
      {x ? (
        <>
          {yen(x.median)}
          <span className={styles.sub}>{x.n}件</span>
        </>
      ) : (
        <span style={{ color: "var(--color-gray-400)" }}>—</span>
      )}
    </td>
  );
}

export default async function PriceReportPage() {
  const r = await getPriceReport();
  const asOf = formatJaDate(r.checkedAt) ?? formatJaDate(new Date());
  const m = get(r.overall, "monthly_fee_min");
  const items = faq(r);
  const maxBin = Math.max(1, ...r.monthlyBins.map((b) => b.count));

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${SITE_URL}${PATH}`,
        url: `${SITE_URL}${PATH}`,
        name: TITLE,
        isPartOf: { "@id": WEBSITE_ID },
        dateModified: isoDate(r.checkedAt) ?? undefined,
      },
      {
        "@type": "Dataset",
        name: `${TITLE}（FitBase集計）`,
        description:
          "東海4県（愛知・岐阜・三重・静岡）のパーソナルジムについて、公式サイトに掲載された料金から月額・短期コース総額・1回料金・体験料金の中央値と四分位範囲を県別・市区町村別に集計したデータ。",
        url: `${SITE_URL}${PATH}`,
        creator: { "@id": ORGANIZATION_ID },
        spatialCoverage: "愛知県、岐阜県、三重県、静岡県",
        dateModified: isoDate(r.checkedAt) ?? undefined,
        isAccessibleForFree: true,
        variableMeasured: ["月額（最も安いプラン）", "短期コースの総額", "1回料金", "体験料金"],
      },
      {
        "@type": "FAQPage",
        mainEntity: items.map((x) => ({ "@type": "Question", name: x.q, acceptedAnswer: { "@type": "Answer", text: x.a } })),
      },
    ],
  };

  return (
    <StaticPage
      title={TITLE}
      updatedAt={r.checkedAt ?? undefined}
      lead={`愛知・岐阜・三重・静岡の東海4県で、FitBaseが公式サイトの料金表を確認したパーソナルジムの料金から、月額・短期コース・1回・体験の相場を集計しました。数字は掲載データから自動で更新されます。`}
      jsonLd={jsonLd}
    >
      {m && (
        <p className={styles.summary}>
          東海4県のパーソナルジムの月額（最も安いプラン）の中央値は<strong>{yen(m.median)}</strong>
          で、半数のジムが{yen(m.q1)}〜{yen(m.q3)}に収まります（{asOf}時点、{m.n}件）。
        </p>
      )}

      <h2>東海4県の料金相場</h2>
      <table className={styles.data}>
        <thead>
          <tr>
            <th>項目</th>
            <th className={styles.num}>中央値</th>
            <th className={styles.num}>中間の半数の範囲</th>
            <th className={styles.num}>件数</th>
          </tr>
        </thead>
        <tbody>
          {r.overall.items.map((x) => (
            <tr key={x.key}>
              <td>
                {x.label}
                <span className={styles.sub}>{x.note}</span>
              </td>
              <td className={styles.num}>
                <strong>{yen(x.median)}</strong>
              </td>
              <td className={styles.num}>
                {yen(x.q1)}〜{yen(x.q3)}
              </td>
              <td className={styles.num}>{x.n}件</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>月額の価格帯別の分布</h2>
      <p>月額（各ジムで最も安いプラン）を確認できた{m?.n ?? 0}件の内訳です。</p>
      <table className={styles.data}>
        <thead>
          <tr>
            <th>月額</th>
            <th className={styles.num}>件数</th>
            <th className={styles.num}>割合</th>
            <th style={{ width: "40%" }}></th>
          </tr>
        </thead>
        <tbody>
          {r.monthlyBins.map((b) => (
            <tr key={b.label}>
              <td>{b.label}</td>
              <td className={styles.num}>{b.count}件</td>
              <td className={styles.num}>{b.pct}%</td>
              <td>
                <span className={styles.bar} style={{ width: `${(b.count / maxBin) * 100}%` }} aria-hidden="true" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>県別の料金相場</h2>
      <table className={styles.data}>
        <thead>
          <tr>
            <th>県</th>
            <th className={styles.num}>月額</th>
            <th className={styles.num}>短期コースの総額</th>
            <th className={styles.num}>1回料金</th>
            <th className={styles.num}>体験料金</th>
          </tr>
        </thead>
        <tbody>
          {r.prefectures.map((p) => (
            <tr key={p.href}>
              <td>
                <Link href={p.href}>{p.name}</Link>
              </td>
              <Cell p={p.prices} k="monthly_fee_min" />
              <Cell p={p.prices} k="total_price_min" />
              <Cell p={p.prices} k="price_per_session_min" />
              <Cell p={p.prices} k="trial_fee" />
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ fontSize: "0.8125rem", color: "var(--color-gray-600)" }}>金額は中央値。「—」は対象が{PRICE_MIN_N}件未満のため表示していない項目です。</p>

      {r.cities.length > 0 && (
        <>
          <h2>市区町村別の月額の相場</h2>
          <p>月額を確認できたパーソナルジムが{PRICE_MIN_N}件以上ある市区町村です。</p>
          <table className={styles.data}>
            <thead>
              <tr>
                <th>市区町村</th>
                <th className={styles.num}>月額の中央値</th>
                <th className={styles.num}>中間の半数の範囲</th>
                <th className={styles.num}>件数</th>
              </tr>
            </thead>
            <tbody>
              {r.cities.map((c) => {
                const x = get(c.prices, "monthly_fee_min")!;
                return (
                  <tr key={c.href}>
                    <td>
                      <Link href={c.href}>{c.name}</Link>
                    </td>
                    <td className={styles.num}>
                      <strong>{yen(x.median)}</strong>
                    </td>
                    <td className={styles.num}>
                      {yen(x.q1)}〜{yen(x.q3)}
                    </td>
                    <td className={styles.num}>{x.n}件</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      {r.byType.length > 1 && (
        <>
          <h2>ジムの種類別の月額（参考）</h2>
          <p>
            セルフジムや総合フィットネスの月額は会費で、トレーナーの指導料を含むパーソナルジムとは料金の中身が異なります。
            上の相場はパーソナルジムだけで集計しており、この表は参考として載せています。
          </p>
          <table className={styles.data}>
            <thead>
              <tr>
                <th>種類</th>
                <th className={styles.num}>月額の中央値</th>
                <th className={styles.num}>中間の半数の範囲</th>
                <th className={styles.num}>件数</th>
              </tr>
            </thead>
            <tbody>
              {r.byType.map((t) => {
                const x = get(t.prices, "monthly_fee_min");
                if (!x) return null;
                return (
                  <tr key={t.key}>
                    <td>{t.label}</td>
                    <td className={styles.num}>
                      <strong>{yen(x.median)}</strong>
                    </td>
                    <td className={styles.num}>
                      {yen(x.q1)}〜{yen(x.q3)}
                    </td>
                    <td className={styles.num}>{x.n}件</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      {items.length > 0 && (
        <>
          <h2>よくある質問</h2>
          {items.map((x) => (
            <div key={x.q}>
              <h3>Q. {x.q}</h3>
              <p>A. {x.a}</p>
            </div>
          ))}
        </>
      )}

      <h2>集計方法</h2>
      <ul>
        <li>{asOf}時点でFitBaseに掲載しているジムのうち、公式サイトの料金表から料金を確認できたジムを対象にしています（料金を確認できたジムは{r.checkedGyms.toLocaleString()}件）。</li>
        <li>相場はパーソナルジムだけで集計し、セルフジム・総合フィットネス・スタジオなどは含みません（「ジムの種類別の月額」を除く）。</li>
        <li>月額は各ジムで最も安い月額プラン、短期コースの総額は各ジムで最も安い短期集中コース、1回料金は都度払い・1回券の最も安い料金を、ジムごとに1件として集計しています。</li>
        <li>金額はすべて税込です。キャンペーン価格・学割・ペア料金などの割引価格は含みません。</li>
        <li>相場は中央値（金額順に並べたときの真ん中の値）で示し、「中間の半数の範囲」は下位25%〜上位25%を除いた範囲です。</li>
        <li>
          料金の取得方法と相場の算出方法の詳細は<Link href="/policy/">掲載ポリシー</Link>をご覧ください。
          エリアごとのジム一覧と相場は各エリアのページに掲載しています。
        </li>
      </ul>
    </StaticPage>
  );
}
