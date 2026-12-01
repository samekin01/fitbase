import Link from "next/link";
import { PRICE_ITEMS, PRICE_MIN_N, type PriceKey, type PriceStat } from "@/lib/area-stats";

type Area = { name: string; href: string; items: PriceStat[] };

type Props = {
  gymName: string;
  /** 公式サイトの料金を確認できた（price_status = extracted）ときだけ渡す。比較の判定に使う */
  prices: Partial<Record<PriceKey, number | null>> | null;
  city: Area | null;
  prefecture: Area | null;
};

type Row = { stat: PriceStat; area: Area; value: number | null };

const yen = (n: number) => `${n.toLocaleString()}円`;

function position(value: number, s: PriceStat): { label: string; tone: "low" | "mid" | "high" } {
  if (value < s.q1) return { label: "安め", tone: "low" };
  if (value > s.q3) return { label: "高め", tone: "high" };
  return { label: "相場の範囲", tone: "mid" };
}

function sentence(gymName: string, r: Row): string {
  const v = r.value!;
  const diff = v - r.stat.median;
  const area = `${r.area.name}のパーソナルジム`;
  const vs =
    diff === 0
      ? `${area}の中央値と同じです`
      : `${area}の中央値${yen(r.stat.median)}より${yen(Math.abs(diff))}${diff < 0 ? "安く" : "高く"}なっています`;
  const pos = position(v, r.stat);
  const where =
    pos.tone === "low"
      ? "安い方から4分の1に入る価格帯です"
      : pos.tone === "high"
        ? "高い方から4分の1に入る価格帯です"
        : "中間の半数のジムと同じ価格帯です";
  return `${gymName}の${r.stat.label}${yen(v)}は、${vs}。${where}（比較したジム${r.stat.n}件）。`;
}

/** ジム詳細: このジムの料金と、同じ市区町村（件数が足りない項目は県）のパーソナルジムの料金相場との比較 */
export function GymPriceComparison({ gymName, prices, city, prefecture }: Props) {
  const rows: Row[] = [];
  for (const item of PRICE_ITEMS) {
    const area =
      (city && city.items.some((x) => x.key === item.key) ? city : null) ??
      (prefecture && prefecture.items.some((x) => x.key === item.key) ? prefecture : null);
    if (!area) continue;
    const stat = area.items.find((x) => x.key === item.key)!;
    rows.push({ stat, area, value: prices?.[item.key] ?? null });
  }
  if (rows.length === 0) return null;

  const compared = rows.filter((r) => r.value != null);
  const lead = compared.find((r) => r.stat.key === "monthly_fee_min") ?? compared.find((r) => r.stat.key === "total_price_min");
  const areas = [...new Map(rows.map((r) => [r.area.href, r.area])).values()];
  const areaLabel = areas.map((a) => a.name).join("・");

  return (
    <section style={{ marginBottom: "1.75rem" }} aria-labelledby="gym-price-compare-heading">
      <h2 id="gym-price-compare-heading" className="section-title">
        {areaLabel}の料金相場との比較
      </h2>
      <p style={{ fontSize: "0.875rem", lineHeight: 1.85, color: "var(--color-gray-700)", margin: "0 0 0.75rem" }}>
        {lead
          ? sentence(gymName, lead)
          : `${gymName}の料金はFitBaseでの確認が済んでいないため、相場との比較は表示していません。参考として、${areaLabel}のパーソナルジムの料金相場を掲載しています。`}
      </p>
      <div
        className="gym-plan-table-wrap"
        style={{ border: "1px solid var(--color-gray-200)", borderRadius: "var(--radius-md)", overflow: "hidden" }}
      >
        <table className="data-table">
          <thead>
            <tr>
              <th>項目</th>
              {compared.length > 0 && <th style={{ textAlign: "right" }}>このジム</th>}
              <th style={{ textAlign: "right" }}>相場（中央値）</th>
              <th style={{ textAlign: "right" }}>中間の半数</th>
              {compared.length > 0 && <th>比較</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const pos = r.value != null ? position(r.value, r.stat) : null;
              return (
                <tr key={r.stat.key}>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <span style={{ fontWeight: 600 }}>{r.stat.label}</span>
                    <div style={{ fontSize: "0.6875rem", color: "var(--color-gray-500)" }}>
                      {r.area.name}・{r.stat.n}件
                    </div>
                  </td>
                  {compared.length > 0 && (
                    <td style={{ textAlign: "right", whiteSpace: "nowrap", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                      {r.value != null ? yen(r.value) : "—"}
                    </td>
                  )}
                  <td style={{ textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{yen(r.stat.median)}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    {yen(r.stat.q1)}〜{yen(r.stat.q3)}
                  </td>
                  {compared.length > 0 && (
                    <td
                      style={{
                        whiteSpace: "nowrap",
                        fontWeight: pos && pos.tone !== "mid" ? 700 : 400,
                        color:
                          pos?.tone === "low"
                            ? "var(--color-success)"
                            : pos?.tone === "high"
                              ? "var(--color-gray-900)"
                              : "var(--color-gray-600)",
                      }}
                    >
                      {pos ? pos.label : "—"}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", marginTop: "0.5rem", lineHeight: 1.7 }}>
        相場は、公式サイトの料金をFitBaseが確認できたパーソナルジムの税込料金から算出しています（各ジムで最も安いプラン）。
        「中間の半数」は安い方・高い方の4分の1ずつを除いた範囲で、これより安ければ「安め」、高ければ「高め」としています。
        市区町村で{PRICE_MIN_N}件に満たない項目は県の相場と比べています。
        {areas.map((a) => (
          <span key={a.href}>
            {" "}
            <Link href={a.href} style={{ color: "#1558D6" }}>
              {a.name}のパーソナルジム一覧
            </Link>
          </span>
        ))}
        {" "}
        <Link href="/price/" style={{ color: "#1558D6" }}>
          東海4県の料金相場
        </Link>
      </p>
    </section>
  );
}
