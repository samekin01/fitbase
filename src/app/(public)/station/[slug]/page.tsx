import { notFound } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import { WEBSITE_ID, formatJaDate, isoDate } from "@/lib/site";
import { getStatsForGymIds, areaMetaDescription } from "@/lib/area-stats";
import { AreaSummary, areaFaqLd } from "@/components/area/AreaSummary";
import { createAdminClient } from "@/lib/supabase/admin";
import { GymListItem } from "@/components/gym/GymListItem";
import { Breadcrumb } from "@/components/layout/Breadcrumb";
import { GYM_LIST_SELECT, toGymSummary } from "@/lib/gym-query";
import { metersToWalkMinutes } from "@/lib/geo";
import {
  STATION_RADIUS,
  getStationPage,
  getStationPages,
  metersLabel,
  nearbyStations,
  type StationPage,
} from "@/lib/station-pages";

// 駅周辺のパーソナルジム一覧（例: /station/sta-1130121/）。対象の駅と周辺ジムは src/lib/station-pages.ts で決める。
export const revalidate = 3600;

type Params = { slug: string };

export async function generateStaticParams() {
  return (await getStationPages()).map((p) => ({ slug: p.slug }));
}

async function load(params: Promise<Params>) {
  const { slug } = await params;
  const station = await getStationPage(slug);
  if (!station) return null;
  const stats = await getStatsForGymIds(station.gyms.map((g) => g.id));
  if (stats.total === 0) return null;
  return { station, stats, areaName: `${station.label}周辺` };
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const d = await load(params);
  if (!d) return {};
  const path = `/station/${d.station.slug}/`;
  const title = `${d.areaName}のパーソナルジム一覧`;
  const description = areaMetaDescription(d.areaName, d.stats, null);
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { title, description, url: path, type: "website" },
  };
}

function access(station: StationPage, meters: number) {
  return `${station.label}から${metersLabel(meters)}（徒歩約${metersToWalkMinutes(meters)}分）`;
}

export default async function StationPageView({ params }: { params: Promise<Params> }) {
  const d = await load(params);
  if (!d) notFound();
  const { station, stats, areaName } = d;
  const supabase = createAdminClient();

  const ids = station.gyms.map((g) => g.id);
  const { data } = await supabase.from("gyms").select(GYM_LIST_SELECT).in("id", ids);
  const byId = new Map((data ?? []).map((g: any) => [g.id, g]));
  const gyms = station.gyms.filter((g) => byId.has(g.id)).map((g) => ({ row: byId.get(g.id) as any, meters: g.meters }));

  const within5 = gyms.filter((g) => metersToWalkMinutes(g.meters) <= 5).length;
  const within10 = gyms.filter((g) => metersToWalkMinutes(g.meters) <= 10).length;
  const nearby = nearbyStations(await getStationPages(), station);

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://fitbase.jp";
  const path = `/station/${station.slug}/`;
  const pageUrl = `${siteUrl}${path}`;
  const updatedAt = stats.updatedAt;
  const updatedLabel = formatJaDate(updatedAt);
  const radiusWalk = metersToWalkMinutes(STATION_RADIUS);

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "トップ", item: `${siteUrl}/` },
      { "@type": "ListItem", position: 2, name: `${station.prefName}のパーソナルジム`, item: `${siteUrl}/${station.prefSlug}/` },
      { "@type": "ListItem", position: 3, name: `${station.cityName}のパーソナルジム`, item: `${siteUrl}/${station.prefSlug}/${station.citySlug}/` },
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
      itemListElement: gyms.map((g, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: g.row.name,
        url: `${siteUrl}/gyms/${g.row.slug}/`,
      })),
    },
  };

  return (
    <div className="container" style={{ paddingTop: "1rem", paddingBottom: "2.5rem" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(listLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(areaFaqLd(areaName, stats, null)) }} />
      <Breadcrumb
        items={[
          { label: "トップ", href: "/" },
          { label: `${station.prefName}のパーソナルジム`, href: `/${station.prefSlug}/` },
          { label: `${station.cityName}のパーソナルジム`, href: `/${station.prefSlug}/${station.citySlug}/` },
          { label: `${areaName}のパーソナルジム` },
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
        <p style={{ fontSize: "0.875rem", color: "var(--color-gray-500)", marginBottom: "0.75rem" }}>
          {gyms.length}件のジムが見つかりました
          {updatedLabel && (
            <span style={{ marginLeft: "0.75rem" }}>
              情報更新日：<time dateTime={isoDate(updatedAt) ?? undefined}>{updatedLabel}</time>
            </span>
          )}
        </p>
        <p style={{ fontSize: "0.875rem", color: "var(--color-gray-700)", lineHeight: 1.8, marginBottom: 0 }}>
          {station.label}から{metersLabel(STATION_RADIUS)}（徒歩約{radiusWalk}分）以内にあるパーソナルジムを、駅から近い順に掲載しています。
          徒歩5分以内は{within5}件、徒歩10分以内は{within10}件です。
        </p>
      </div>

      {/* ジムリスト（駅から近い順） */}
      {gyms.map((g) => (
        <GymListItem key={g.row.slug} gym={toGymSummary(g.row)} access={access(station, g.meters)} />
      ))}

      <p style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", lineHeight: 1.7, margin: "0.75rem 0 0" }}>
        ※ 距離は駅とジムの直線距離です。徒歩時間は道のりを直線距離の1.3倍・分速80mとした目安で、実際の所要時間とは異なることがあります。
      </p>

      <AreaSummary areaName={areaName} stats={stats} searchQuery={null} />

      {/* 近くの駅 */}
      {nearby.length > 0 && (
        <section style={{ marginTop: "2.5rem" }}>
          <h2 className="section-title">近くの駅から探す</h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
              backgroundColor: "var(--color-white)",
              border: "1px solid var(--color-gray-200)",
              borderRadius: "var(--radius-md)",
              overflow: "hidden",
            }}
          >
            {nearby.map((p) => (
              <Link
                key={p.slug}
                href={`/station/${p.slug}/`}
                style={{ display: "block", padding: "0.625rem 0.875rem", fontSize: "0.875rem", color: "#1558D6", textDecoration: "none" }}
              >
                {p.label}
                <span style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", marginLeft: "0.25rem" }}>({p.gyms.length})</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <p style={{ fontSize: "0.8125rem", marginTop: "1rem" }}>
        <Link href={`/${station.prefSlug}/${station.citySlug}/`} style={{ color: "#1558D6" }}>
          {station.cityName}のパーソナルジム一覧
        </Link>
        <span style={{ margin: "0 0.5rem", color: "var(--color-gray-300)" }}>|</span>
        <Link href="/station/" style={{ color: "#1558D6" }}>
          駅から探す（東海4県）
        </Link>
      </p>
    </div>
  );
}
