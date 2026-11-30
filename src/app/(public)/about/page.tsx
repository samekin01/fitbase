import Link from "next/link";
import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { StaticPage } from "@/components/content/StaticPage";
import { OPERATOR, SITE_NAME, SITE_URL, ORGANIZATION_ID, organizationLd, websiteLd } from "@/lib/site";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: "FitBaseについて",
  description: "東海エリア特化のパーソナルジム検索・比較メディア「FitBase」の目的、掲載範囲と掲載件数、運営会社について。",
  alternates: { canonical: "/about/" },
};

const UPDATED_AT = "2026-11-30";

export default async function AboutPage() {
  const supabase = createAdminClient();
  const [{ count: total }, { data: prefs }] = await Promise.all([
    supabase.from("gyms").select("id", { count: "exact", head: true }).eq("status", "published"),
    supabase.from("prefectures").select("id, name, slug").order("sort_order"),
  ]);

  const prefCounts = await Promise.all(
    (prefs ?? []).map(async (p: any) => {
      const { count } = await supabase
        .from("gyms")
        .select("id", { count: "exact", head: true })
        .eq("status", "published")
        .eq("prefecture_id", p.id);
      return { ...p, count: count ?? 0 };
    }),
  );

  // 運営会社の情報は目立たせない方針のため、ページ最下部に小さく表示する
  const operatorRows: [string, string | null][] = [
    ["運営会社", OPERATOR.legalName ?? OPERATOR.name],
    ["代表者", OPERATOR.representative],
    ["所在地", OPERATOR.address],
    ["設立", OPERATOR.established],
  ];

  return (
    <StaticPage
      title="FitBaseについて"
      updatedAt={UPDATED_AT}
      lead={`${SITE_NAME}（フィットベース）は、愛知・岐阜・三重・静岡の東海4県に特化したパーソナルジムの検索・比較メディアです。`}
      jsonLd={{
        "@context": "https://schema.org",
        "@graph": [
          organizationLd(),
          websiteLd(),
          { "@type": "AboutPage", "@id": `${SITE_URL}/about/`, url: `${SITE_URL}/about/`, name: "FitBaseについて", about: { "@id": ORGANIZATION_ID } },
        ],
      }}
    >
      <h2>サイトの目的</h2>
      <p>
        パーソナルジムは店舗ごとに料金体系・設備・指導内容が大きく異なり、公式サイトを1件ずつ見比べるのは手間がかかります。
        {SITE_NAME}は東海エリアのパーソナルジムの情報を同じ項目で整理し、エリア・料金・特徴から比較できるようにすることで、
        自分に合うジムを探しやすくすることを目的としています。
      </p>

      <h2>掲載範囲と掲載件数</h2>
      <p>
        掲載対象は東海4県（愛知県・岐阜県・三重県・静岡県）で営業しているパーソナルジムです。
        現在の掲載件数は<strong>{(total ?? 0).toLocaleString()}件</strong>です（このページは1時間ごとに自動更新されます）。
      </p>
      <table>
        <tbody>
          {prefCounts.map((p) => (
            <tr key={p.slug}>
              <th>
                <Link href={`/${p.slug}/`}>{p.name}</Link>
              </th>
              <td>{p.count.toLocaleString()}件</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>掲載情報について</h2>
      <p>
        掲載情報の集め方・確認方法・ランキングの考え方は<Link href="/policy/">掲載ポリシー</Link>にまとめています。
        掲載内容の誤りや掲載の取りやめをご希望の店舗様は、各ジムのページにある「情報の修正を依頼する」「掲載の削除を依頼する」からご連絡ください。
        その他のお問い合わせは<Link href="/contact/">お問い合わせフォーム</Link>からお送りください。
      </p>

      <div
        style={{
          marginTop: "3rem",
          paddingTop: "1rem",
          borderTop: "1px solid var(--color-gray-200)",
          fontSize: "0.75rem",
          lineHeight: 1.8,
          color: "var(--color-gray-500)",
        }}
      >
        <dl style={{ margin: 0 }}>
          {operatorRows
            .filter(([, v]) => v)
            .map(([label, value]) => (
              <div key={label} style={{ display: "flex", gap: "0.75rem" }}>
                <dt style={{ minWidth: "4.5rem", fontWeight: 400 }}>{label}</dt>
                <dd style={{ margin: 0 }}>
                  {label === "運営会社" && OPERATOR.url ? (
                    <a href={OPERATOR.url} target="_blank" rel="noopener" style={{ color: "inherit", textDecoration: "underline" }}>
                      {value}
                    </a>
                  ) : (
                    value
                  )}
                </dd>
              </div>
            ))}
        </dl>
      </div>
    </StaticPage>
  );
}
