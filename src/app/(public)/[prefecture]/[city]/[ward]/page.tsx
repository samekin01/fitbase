import { notFound } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import { WEBSITE_ID, formatJaDate, isoDate } from "@/lib/site";
import { getCityStats, getWardStats, areaMetaDescription } from "@/lib/area-stats";
import { AreaSummary, areaFaqLd } from "@/components/area/AreaSummary";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { GymListItem } from "@/components/gym/GymListItem";
import { Breadcrumb } from "@/components/layout/Breadcrumb";
import { GYM_LIST_SELECT, toGymSummary } from "@/lib/gym-query";
import { WARDS, findWard, wardOf, wardsOf } from "@/lib/wards";

// 政令市の区別のジム一覧（例: /aichi/nagoya/naka/）。区は住所から判定する（src/lib/wards.ts）。
export const revalidate = 3600;

type Params = { prefecture: string; city: string; ward: string };

export async function generateStaticParams() {
  const supabase = createAdminClient();
  const { data: cities } = await supabase.from("cities").select("slug, prefectures(slug)").in("slug", Object.keys(WARDS));
  return (cities ?? []).flatMap((c: any) =>
    wardsOf(c.slug).map((w) => ({ prefecture: c.prefectures?.slug ?? "", city: c.slug, ward: w.slug })),
  );
}

async function load(params: Promise<Params>) {
  const { prefecture: prefSlug, city: citySlug, ward: wardSlug } = await params;
  const ward = findWard(citySlug, wardSlug);
  if (!ward) return null;
  const supabase = createAdminClient();
  const { data: city } = await supabase
    .from("cities")
    .select("id, name, slug, prefectures(name, slug)")
    .eq("slug", citySlug)
    .single();
  const pref = (city?.prefectures as any) ?? null;
  if (!city || pref?.slug !== prefSlug) return null;
  const areaName = `${city.name}${ward.name}`;
  const stats = await getWardStats(city.id, city.name, ward.name);
  if (stats.total === 0) return null;
  return { prefSlug, citySlug, ward, city, pref: pref as { name: string; slug: string }, areaName, stats };
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const d = await load(params);
  if (!d) return {};
  const path = `/${d.prefSlug}/${d.citySlug}/${d.ward.slug}/`;
  const title = `${d.areaName}のパーソナルジム一覧`;
  const description = areaMetaDescription(d.areaName, d.stats, null);
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { title, description, url: path, type: "website" },
  };
}

export default async function WardPage({ params }: { params: Promise<Params> }) {
  const d = await load(params);
  if (!d) notFound();
  const { prefSlug, citySlug, ward, city, pref, areaName, stats } = d;
  const supabase = createAdminClient();

  const [cityRows, cityStats] = await Promise.all([
    fetchAllRows<any>((from, to) =>
      supabase
        .from("gyms")
        .select(GYM_LIST_SELECT)
        .eq("status", "published")
        .eq("city_id", city.id)
        .order("published_at", { ascending: false, nullsFirst: false })
        .order("id")
        .range(from, to),
    ),
    getCityStats(city.id, city.name, prefSlug, citySlug),
  ]);
  const gyms = cityRows.filter((g) => wardOf(g.address, city.name) === ward.name);

  const wardCounts = new Map(cityStats.breakdown.map((r) => [r.name, r.count]));
  const siblings = wardsOf(citySlug).map((w) => ({ ...w, count: wardCounts.get(w.name) ?? 0 }));
  const cityMonthly = cityStats.prices.items.find((x) => x.key === "monthly_fee_min");
  const wardMonthly = stats.prices.items.find((x) => x.key === "monthly_fee_min");

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://fitbase.jp";
  const path = `/${prefSlug}/${citySlug}/${ward.slug}/`;
  const pageUrl = `${siteUrl}${path}`;
  const searchQuery = `pref=${prefSlug}&city=${citySlug}&ward=${ward.slug}`;
  const updatedAt = stats.updatedAt;
  const updatedLabel = formatJaDate(updatedAt);

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "トップ", item: `${siteUrl}/` },
      { "@type": "ListItem", position: 2, name: `${pref.name}のパーソナルジム`, item: `${siteUrl}/${prefSlug}/` },
      { "@type": "ListItem", position: 3, name: `${city.name}のパーソナルジム`, item: `${siteUrl}/${prefSlug}/${citySlug}/` },
      { "@type": "ListItem", position: 4, name: `${areaName}のパーソナルジム`, item: pageUrl },
    ],
  };
  const listLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": pageUrl,
    url: pageUrl,
    name: `${areaName}のパーソナルジム一覧`,
    inLanguage: "ja",
    isPartOf: { "@id": WEBSITE_ID },
    ...(isoDate(updatedAt) ? { dateModified: isoDate(updatedAt) } : {}),
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: gyms.length,
      itemListElement: gyms.map((g: any, i: number) => ({
        "@type": "ListItem",
        position: i + 1,
        name: g.name,
        url: `${siteUrl}/gyms/${g.slug}/`,
      })),
    },
  };

  return (
    <div className="container" style={{ paddingTop: "1rem", paddingBottom: "2.5rem" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(listLd) }} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(areaFaqLd(areaName, stats, searchQuery)) }}
      />
      <Breadcrumb
        items={[
          { label: "トップ", href: "/" },
          { label: `${pref.name}のパーソナルジム`, href: `/${prefSlug}/` },
          { label: `${city.name}のパーソナルジム`, href: `/${prefSlug}/${citySlug}/` },
          { label: `${ward.name}のパーソナルジム` },
        ]}
      />

      {/* ページヘッダー */}
      <div
        style={{
          backgroundColor: "var(--color-white)",
          border: "1px solid var(--color-gray-200)",
          borderRadius: "var(--radius-md)",
          padding: "1.25rem 1.5rem",
          marginBottom: "1.25rem",
        }}
      >
        <h1 className="page-title" style={{ marginBottom: "0.125rem" }}>
          {areaName}のパーソナルジム一覧
        </h1>
        <p style={{ fontSize: "0.875rem", color: "var(--color-gray-500)", marginBottom: 0 }}>
          {gyms.length}件のジムが見つかりました
          {updatedLabel && (
            <span style={{ marginLeft: "0.75rem" }}>
              情報更新日：<time dateTime={isoDate(updatedAt) ?? undefined}>{updatedLabel}</time>
            </span>
          )}
        </p>
      </div>

      {/* ジムリスト */}
      {gyms.map((gym: any) => (
        <GymListItem key={gym.slug} gym={toGymSummary(gym)} />
      ))}

      <AreaSummary areaName={areaName} stats={stats} searchQuery={searchQuery} />

      {/* 区の料金相場が出せないときは市全体の相場を参考に示す */}
      {!wardMonthly && cityMonthly && (
        <p
          style={{
            fontSize: "0.8125rem",
            lineHeight: 1.8,
            color: "var(--color-gray-700)",
            backgroundColor: "var(--color-white)",
            border: "1px solid var(--color-gray-200)",
            borderRadius: "var(--radius-md)",
            padding: "0.875rem 1.25rem",
            marginTop: "1rem",
          }}
        >
          {ward.name}は料金を確認できたパーソナルジムが少ないため、料金相場は{city.name}全体で集計しています。
          {city.name}のパーソナルジムの月額（最も安いプラン）の中央値は
          <strong>{cityMonthly.median.toLocaleString()}円</strong>（{cityMonthly.n}件）です。
          <Link href={`/${prefSlug}/${citySlug}/`} style={{ color: "#1558D6", marginLeft: "0.25rem" }}>
            {city.name}の料金相場を見る
          </Link>
        </p>
      )}

      {/* ほかの区 */}
      <section style={{ marginTop: "2.5rem" }}>
        <h2 className="section-title">{city.name}の区から探す</h2>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))",
            backgroundColor: "var(--color-white)",
            border: "1px solid var(--color-gray-200)",
            borderRadius: "var(--radius-md)",
            overflow: "hidden",
          }}
        >
          {siblings.map((w) => {
            const current = w.slug === ward.slug;
            const label = (
              <>
                {w.name}
                <span style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", marginLeft: "0.25rem", fontWeight: 400 }}>
                  ({w.count})
                </span>
              </>
            );
            const cell: React.CSSProperties = {
              display: "block",
              backgroundColor: current ? "var(--color-gray-50, #F9FAFB)" : "var(--color-white)",
              padding: "0.625rem 0.875rem",
              fontSize: "0.875rem",
              textDecoration: "none",
              borderRight: "1px solid var(--color-gray-200)",
              borderBottom: "1px solid var(--color-gray-200)",
              marginRight: "-1px",
              marginBottom: "-1px",
            };
            return current || w.count === 0 ? (
              <span key={w.slug} style={{ ...cell, color: "var(--color-gray-900)", fontWeight: current ? 700 : 400 }}>
                {label}
              </span>
            ) : (
              <Link key={w.slug} href={`/${prefSlug}/${citySlug}/${w.slug}/`} style={{ ...cell, color: "#1558D6" }}>
                {label}
              </Link>
            );
          })}
        </div>
        <p style={{ fontSize: "0.8125rem", marginTop: "0.75rem" }}>
          <Link href={`/${prefSlug}/${citySlug}/`} style={{ color: "#1558D6" }}>
            {city.name}全体のパーソナルジム一覧（{cityStats.total}件）
          </Link>
        </p>
      </section>
    </div>
  );
}
