import type { MetadataRoute } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { wardOf, wardsOf } from "@/lib/wards";
import { AREA_MIN_GYMS } from "@/lib/area-stats";
import { getStationPages } from "@/lib/station-pages";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://fitbase.jp";
  const supabase = createAdminClient();

  // gyms は1,000件を超えるため、PostgREST の1レスポンス上限（1,000件）を超えて全件取得する
  const [gyms, { data: prefs }, { data: cities }, { data: articles }, { data: features }, { data: rankings }] = await Promise.all([
    fetchAllRows<{ slug: string; updated_at: string | null; city_id: string | null; address: string | null }>((from, to) =>
      supabase.from("gyms").select("slug, updated_at, city_id, address").eq("status", "published").order("id").range(from, to),
    ),
    supabase.from("prefectures").select("slug, updated_at"),
    supabase.from("cities").select("id, name, slug, updated_at, prefectures(slug)"),
    supabase.from("articles").select("slug, updated_at").eq("status", "published"),
    supabase.from("features").select("slug, updated_at").eq("status", "published"),
    supabase.from("rankings").select("slug, updated_at").eq("status", "published"),
  ]);

  const gymEntries: MetadataRoute.Sitemap = (gyms ?? []).map((g: any) => ({
    url: `${siteUrl}/gyms/${g.slug}/`,
    lastModified: g.updated_at ? new Date(g.updated_at) : new Date(),
    changeFrequency: "weekly",
    priority: 0.8,
  }));

  const prefEntries: MetadataRoute.Sitemap = (prefs ?? []).map((p: any) => ({
    url: `${siteUrl}/${p.slug}/`,
    lastModified: p.updated_at ? new Date(p.updated_at) : new Date(),
    changeFrequency: "weekly",
    priority: 0.7,
  }));

  // 掲載ジムが AREA_MIN_GYMS 件未満の市区町村・区ページは noindex のため載せない（件数が増えれば自動で載る）
  const gymsByCity = new Map<string, { address: string | null }[]>();
  for (const g of gyms ?? []) {
    if (!g.city_id) continue;
    const list = gymsByCity.get(g.city_id);
    if (list) list.push(g);
    else gymsByCity.set(g.city_id, [g]);
  }
  const listedCities = (cities ?? []).filter(
    (c: any) => (c.prefectures as any)?.slug && (gymsByCity.get(c.id)?.length ?? 0) >= AREA_MIN_GYMS,
  );

  const cityEntries: MetadataRoute.Sitemap = listedCities
    .map((c: any) => ({
      url: `${siteUrl}/${(c.prefectures as any).slug}/${c.slug}/`,
      lastModified: c.updated_at ? new Date(c.updated_at) : new Date(),
      changeFrequency: "weekly",
      priority: 0.6,
    }));

  // 政令市の区別ページ（/aichi/nagoya/naka/ など）
  const wardEntries: MetadataRoute.Sitemap = listedCities.flatMap((c: any) => {
    const cityGyms = gymsByCity.get(c.id) ?? [];
    return wardsOf(c.slug)
      .filter((w) => cityGyms.filter((g) => wardOf(g.address, c.name) === w.name).length >= AREA_MIN_GYMS)
      .map((w) => ({
        url: `${siteUrl}/${(c.prefectures as any).slug}/${c.slug}/${w.slug}/`,
        lastModified: c.updated_at ? new Date(c.updated_at) : new Date(),
        changeFrequency: "weekly" as const,
        priority: 0.6,
      }));
  });

  // 駅ページ（周辺にジムが一定数ある駅のみ）
  const stationEntries: MetadataRoute.Sitemap = (await getStationPages()).map((s) => ({
    url: `${siteUrl}/station/${s.slug}/`,
    changeFrequency: "weekly" as const,
    priority: 0.6,
  }));

  const articleEntries: MetadataRoute.Sitemap = (articles ?? []).map((a: any) => ({
    url: `${siteUrl}/articles/${a.slug}/`,
    lastModified: a.updated_at ? new Date(a.updated_at) : new Date(),
    changeFrequency: "monthly",
    priority: 0.5,
  }));

  const featureEntries: MetadataRoute.Sitemap = (features ?? []).map((f: any) => ({
    url: `${siteUrl}/features/${f.slug}/`,
    lastModified: f.updated_at ? new Date(f.updated_at) : new Date(),
    changeFrequency: "weekly",
    priority: 0.6,
  }));

  const rankingEntries: MetadataRoute.Sitemap = (rankings ?? []).map((r: any) => ({
    url: `${siteUrl}/rankings/${r.slug}/`,
    lastModified: r.updated_at ? new Date(r.updated_at) : new Date(),
    changeFrequency: "weekly",
    priority: 0.6,
  }));

  return [
    { url: `${siteUrl}/`, changeFrequency: "daily", priority: 1.0 },
    { url: `${siteUrl}/articles/`, changeFrequency: "daily", priority: 0.6 },
    { url: `${siteUrl}/features/`, changeFrequency: "daily", priority: 0.6 },
    { url: `${siteUrl}/rankings/`, changeFrequency: "daily", priority: 0.6 },
    { url: `${siteUrl}/price/`, changeFrequency: "weekly", priority: 0.7 },
    { url: `${siteUrl}/station/`, changeFrequency: "weekly", priority: 0.6 },
    { url: `${siteUrl}/about/`, changeFrequency: "monthly", priority: 0.3 },
    { url: `${siteUrl}/policy/`, changeFrequency: "monthly", priority: 0.3 },
    { url: `${siteUrl}/privacy/`, changeFrequency: "yearly", priority: 0.1 },
    { url: `${siteUrl}/terms/`, changeFrequency: "yearly", priority: 0.1 },
    ...prefEntries,
    ...cityEntries,
    ...wardEntries,
    ...stationEntries,
    ...gymEntries,
    ...articleEntries,
    ...featureEntries,
    ...rankingEntries,
  ];
}
