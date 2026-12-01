import { notFound } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import { withoutSiteName } from "@/lib/seo";
import { WEBSITE_ID, formatJaDate, isoDate } from "@/lib/site";
import { getCityStats, areaMetaDescription, AREA_MIN_GYMS } from "@/lib/area-stats";
import { AreaSummary, areaFaqLd } from "@/components/area/AreaSummary";
import { createAdminClient } from "@/lib/supabase/admin";
import { GymListItem } from "@/components/gym/GymListItem";
import { Breadcrumb } from "@/components/layout/Breadcrumb";
import { GYM_LIST_SELECT, toGymSummary } from "@/lib/gym-query";
import { wardsOf } from "@/lib/wards";
import { getStationPages } from "@/lib/station-pages";

export const revalidate = 3600;

export async function generateStaticParams() {
  const supabase = createAdminClient();
  const { data: cities } = await supabase
    .from("cities")
    .select("slug, prefectures(slug)");
  return (cities ?? []).map((c: any) => ({
    prefecture: c.prefectures?.slug ?? "",
    city: c.slug,
  }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ prefecture: string; city: string }>;
}): Promise<Metadata> {
  const { prefecture: prefSlug, city: citySlug } = await params;
  const supabase = createAdminClient();
  const { data: city } = await supabase
    .from("cities")
    .select("id, name, seo_title, meta_description, prefectures(name, slug)")
    .eq("slug", citySlug)
    .single();
  if (!city || (city.prefectures as any)?.slug !== prefSlug) return {};
  const title = withoutSiteName(city.seo_title) ?? `${city.name}のパーソナルジム一覧`;
  const stats = await getCityStats(city.id, city.name, prefSlug, citySlug);
  const description = areaMetaDescription(city.name, stats, city.meta_description);
  return {
    title,
    description,
    // 掲載が少ないページは検索結果に出さない（AREA_MIN_GYMS 件以上になれば自動で戻る）
    ...(stats.total < AREA_MIN_GYMS ? { robots: { index: false, follow: true } } : {}),
    alternates: { canonical: `/${prefSlug}/${citySlug}/` },
    openGraph: {
      title,
      description,
      url: `/${prefSlug}/${citySlug}/`,
      type: "website",
    },
  };
}

export default async function CityPage({
  params,
}: {
  params: Promise<{ prefecture: string; city: string }>;
}) {
  const { prefecture: prefSlug, city: citySlug } = await params;
  const supabase = createAdminClient();

  const { data: pref } = await supabase
    .from("prefectures")
    .select("id, name, slug")
    .eq("slug", prefSlug)
    .single();

  if (!pref) notFound();

  const { data: city } = await supabase
    .from("cities")
    .select("id, name, slug, intro_text")
    .eq("slug", citySlug)
    .eq("prefecture_id", pref.id)
    .single();

  if (!city) notFound();

  const [{ data: latestRows }, { data: gyms, count }, { data: features }, { data: rankings }] = await Promise.all([
    supabase
      .from("gyms")
      .select("updated_at")
      .eq("status", "published")
      .eq("city_id", city.id)
      .order("updated_at", { ascending: false })
      .limit(1),
    supabase
      .from("gyms")
      .select(GYM_LIST_SELECT, { count: "exact" })
      .eq("status", "published")
      .eq("city_id", city.id)
      .order("published_at", { ascending: false, nullsFirst: false })
      .range(0, 29),
    supabase
      .from("features")
      .select("title, slug, category")
      .eq("status", "published")
      .eq("city_id", city.id)
      .order("sort_order")
      .limit(6),
    supabase
      .from("rankings")
      .select("title, slug, category")
      .eq("status", "published")
      .eq("city_id", city.id)
      .order("created_at", { ascending: false })
      .limit(6),
  ]);

  const totalCount = count ?? 0;
  const stats = await getCityStats(city.id, city.name, prefSlug, citySlug);
  const searchQuery = `pref=${prefSlug}&city=${citySlug}`;
  const wardCounts = new Map(stats.breakdown.map((r) => [r.name, r.count]));
  const wardLinks = wardsOf(citySlug)
    .map((w) => ({ ...w, count: wardCounts.get(w.name) ?? 0 }))
    .filter((w) => w.count > 0);
  const stationLinks = (await getStationPages()).filter((s) => s.prefSlug === prefSlug && s.citySlug === citySlug);

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://fitbase.jp";
  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "トップ", item: `${siteUrl}/` },
      { "@type": "ListItem", position: 2, name: `${pref.name}のパーソナルジム`, item: `${siteUrl}/${prefSlug}/` },
      { "@type": "ListItem", position: 3, name: `${city.name}のパーソナルジム`, item: `${siteUrl}/${prefSlug}/${citySlug}/` },
    ],
  };

  const pageUrl = `${siteUrl}/${prefSlug}/${citySlug}/`;
  const updatedAt = latestRows?.[0]?.updated_at ?? null;
  const updatedLabel = formatJaDate(updatedAt);
  const listLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": pageUrl,
    url: pageUrl,
    name: `${city.name}のパーソナルジム一覧`,
    inLanguage: "ja",
    isPartOf: { "@id": WEBSITE_ID },
    ...(isoDate(updatedAt) ? { dateModified: isoDate(updatedAt) } : {}),
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: totalCount,
      itemListElement: (gyms ?? []).map((g: any, i: number) => ({
        "@type": "ListItem",
        position: i + 1,
        name: g.name,
        url: `${siteUrl}/gyms/${g.slug}/`,
      })),
    },
  };

  return (
    <div className="container" style={{ paddingTop: "1rem", paddingBottom: "2.5rem" }}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(listLd) }}
      />
      {stats.total > 0 && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(areaFaqLd(city.name, stats, searchQuery)) }}
        />
      )}
      <Breadcrumb
        items={[
          { label: "トップ", href: "/" },
          { label: `${pref.name}のパーソナルジム`, href: `/${prefSlug}/` },
          { label: `${city.name}のパーソナルジム` },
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
          {city.name}のパーソナルジム一覧
        </h1>
        <p style={{ fontSize: "0.875rem", color: "var(--color-gray-500)", marginBottom: city.intro_text ? "0.875rem" : 0 }}>
          {totalCount}件のジムが見つかりました
          {updatedLabel && (
            <span style={{ marginLeft: "0.75rem" }}>
              情報更新日：<time dateTime={isoDate(updatedAt) ?? undefined}>{updatedLabel}</time>
            </span>
          )}
        </p>
        {city.intro_text && (
          <p style={{ fontSize: "0.875rem", color: "var(--color-gray-700)", lineHeight: 1.8, marginBottom: 0 }}>
            {city.intro_text}
          </p>
        )}
      </div>

      {/* 区から探す（区別ページがある市） */}
      {wardLinks.length > 0 && (
        <nav aria-label={`${city.name}の区から探す`} style={{ marginBottom: "1.25rem" }}>
          <h2 style={{ fontSize: "0.9375rem", fontWeight: 700, color: "var(--color-gray-900)", margin: "0 0 0.5rem" }}>
            区から探す
          </h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))",
              backgroundColor: "var(--color-white)",
              border: "1px solid var(--color-gray-200)",
              borderRadius: "var(--radius-md)",
              overflow: "hidden",
            }}
          >
            {wardLinks.map((w) => (
              <Link
                key={w.slug}
                href={`/${prefSlug}/${citySlug}/${w.slug}/`}
                style={{
                  display: "block",
                  backgroundColor: "var(--color-white)",
                  padding: "0.5625rem 0.875rem",
                  fontSize: "0.875rem",
                  color: "#1558D6",
                  textDecoration: "none",
                }}
              >
                {w.name}
                <span style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", marginLeft: "0.25rem" }}>({w.count})</span>
              </Link>
            ))}
          </div>
        </nav>
      )}

      {/* ジムリスト */}
      {gyms && gyms.length > 0 ? (
        <>
          {gyms.map((gym: any) => (
            <GymListItem key={gym.slug} gym={toGymSummary(gym)} />
          ))}

          {totalCount > 30 && (
            <div style={{ textAlign: "center", paddingTop: "1.5rem" }}>
              <Link href={`/search/?pref=${prefSlug}&city=${citySlug}`} className="btn btn-secondary btn-lg">
                {city.name}のジムを全{totalCount}件検索
              </Link>
            </div>
          )}
        </>
      ) : (
        <div
          style={{
            backgroundColor: "var(--color-white)",
            border: "1px solid var(--color-gray-200)",
            borderRadius: "var(--radius-md)",
            padding: "3rem 2rem",
            textAlign: "center",
          }}
        >
          <p style={{ fontSize: "0.9375rem", color: "var(--color-gray-500)" }}>
            現在ジム情報がありません。
          </p>
        </div>
      )}

      {/* 駅から探す（駅ページがある駅） */}
      {stationLinks.length > 0 && (
        <nav aria-label={`${city.name}の駅から探す`} style={{ marginTop: "1.5rem" }}>
          <h2 style={{ fontSize: "0.9375rem", fontWeight: 700, color: "var(--color-gray-900)", margin: "0 0 0.5rem" }}>
            駅から探す
          </h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
              backgroundColor: "var(--color-white)",
              border: "1px solid var(--color-gray-200)",
              borderRadius: "var(--radius-md)",
              overflow: "hidden",
            }}
          >
            {stationLinks.map((s) => (
              <Link
                key={s.slug}
                href={`/station/${s.slug}/`}
                style={{
                  display: "block",
                  backgroundColor: "var(--color-white)",
                  padding: "0.5625rem 0.875rem",
                  fontSize: "0.875rem",
                  color: "#1558D6",
                  textDecoration: "none",
                }}
              >
                {s.label}
                <span style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", marginLeft: "0.25rem" }}>({s.gyms.length})</span>
              </Link>
            ))}
          </div>
        </nav>
      )}

      <AreaSummary areaName={city.name} stats={stats} searchQuery={searchQuery} />

      {((features && features.length > 0) || (rankings && rankings.length > 0)) && (
        <section style={{ marginTop: "2.5rem" }}>
          <h2 className="section-title">{city.name}の特集・ランキング</h2>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
            {(rankings ?? []).map((r: any) => (
              <Link key={r.slug} href={`/rankings/${r.slug}/`} className="badge badge-blue" style={{ fontSize: "0.8125rem", padding: "0.4375rem 0.875rem" }}>
                {r.title}
              </Link>
            ))}
            {(features ?? []).map((f: any) => (
              <Link key={f.slug} href={`/features/${f.slug}/`} className="badge badge-gray" style={{ fontSize: "0.8125rem", padding: "0.4375rem 0.875rem" }}>
                {f.title}
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
