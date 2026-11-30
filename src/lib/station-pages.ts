import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { haversineMeters } from "@/lib/geo";

// 駅ページ（/station/<駅のslug>/）の対象と、各駅の周辺ジムを決める。
// 駅から STATION_RADIUS 以内（直線距離）にある公開ジムを「駅周辺のジム」とし、
// STATION_MIN_GYMS 件以上ある駅だけページを作る（中身の薄いページを作らないため）。
// 駅の所在地（県・市区町村）は、周辺ジムの市区町村のうち最も多いものとする
// （駅マスタの city_id は取り込み時の推定で外れていることがあるため）。
// 駅データ（ekidata）から取り込んだ駅（slug が sta-<駅コード>）だけを対象にする。
// それ以外は初期データの仮の駅（旧駅名や市の中心付近の座標）で、実在の駅の位置と合わないため。

export const STATION_RADIUS = 800;
export const STATION_MIN_GYMS = 5;
/** 「近くの駅」として並べる範囲 */
const NEARBY_RADIUS = 2000;

export type StationPage = {
  slug: string;
  name: string;
  /** 見出し用の駅名。同名の駅がほかにあるときは市区町村名を添える（例: 赤池駅（日進市）） */
  label: string;
  lat: number;
  lng: number;
  prefSlug: string;
  prefName: string;
  citySlug: string;
  cityName: string;
  /** 駅から近い順 */
  gyms: { id: string; meters: number }[];
};

type GymRow = {
  id: string;
  latitude: number | null;
  longitude: number | null;
  cities: { name: string; slug: string; sort_order: number; prefectures: { name: string; slug: string; sort_order: number } | null } | null;
};
type StationRow = { slug: string; name: string; latitude: number | null; longitude: number | null };

async function compute(): Promise<StationPage[]> {
  const supabase = createAdminClient();
  const [gyms, stations] = await Promise.all([
    fetchAllRows<GymRow>((from, to) =>
      supabase
        .from("gyms")
        .select("id, latitude, longitude, cities(name, slug, sort_order, prefectures(name, slug, sort_order))")
        .eq("status", "published")
        .not("latitude", "is", null)
        .order("id")
        .range(from, to) as any,
    ),
    fetchAllRows<StationRow>((from, to) =>
      supabase.from("stations").select("slug, name, latitude, longitude").not("latitude", "is", null).order("id").range(from, to) as any,
    ),
  ]);

  const pages: (StationPage & { order: [number, number] })[] = [];
  for (const s of stations) {
    if (!s.slug.startsWith("sta-") || s.latitude == null || s.longitude == null) continue;
    const near: { id: string; meters: number; city: GymRow["cities"] }[] = [];
    for (const g of gyms) {
      const meters = haversineMeters(s.latitude, s.longitude, g.latitude!, g.longitude!);
      if (meters <= STATION_RADIUS) near.push({ id: g.id, meters: Math.round(meters), city: g.cities });
    }
    if (near.length < STATION_MIN_GYMS) continue;
    const counts = new Map<string, { n: number; city: NonNullable<GymRow["cities"]> }>();
    for (const x of near) {
      if (!x.city?.prefectures) continue;
      const c = counts.get(x.city.slug) ?? { n: 0, city: x.city };
      c.n++;
      counts.set(x.city.slug, c);
    }
    const top = [...counts.values()].sort((a, b) => b.n - a.n)[0]?.city;
    if (!top?.prefectures) continue;
    near.sort((a, b) => a.meters - b.meters);
    pages.push({
      slug: s.slug,
      name: s.name,
      label: `${s.name}駅`,
      lat: s.latitude,
      lng: s.longitude,
      prefSlug: top.prefectures.slug,
      prefName: top.prefectures.name,
      citySlug: top.slug,
      cityName: top.name,
      gyms: near.map(({ id, meters }) => ({ id, meters })),
      order: [top.prefectures.sort_order, top.sort_order],
    });
  }

  // 同名の駅がほかにもある場合は市区町村名で区別する
  const nameCount = new Map<string, number>();
  for (const s of stations) if (s.slug.startsWith("sta-")) nameCount.set(s.name, (nameCount.get(s.name) ?? 0) + 1);
  for (const p of pages) if ((nameCount.get(p.name) ?? 0) > 1) p.label = `${p.name}駅（${p.cityName}）`;

  return pages
    .sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || b.gyms.length - a.gyms.length)
    .map(({ order: _order, ...p }) => p);
}

/** 駅ページの一覧（県・市区町村の順、同じ市区町村の中は周辺ジムの多い順）。1時間キャッシュする */
export const getStationPages = unstable_cache(compute, ["station-pages-v2"], { revalidate: 3600 });

export async function getStationPage(slug: string): Promise<StationPage | null> {
  return (await getStationPages()).find((p) => p.slug === slug) ?? null;
}

export async function getStationPageSlugs(): Promise<Set<string>> {
  return new Set((await getStationPages()).map((p) => p.slug));
}

/** 近くにある駅ページ（近い順） */
export function nearbyStations(all: StationPage[], base: StationPage, limit = 8): (StationPage & { meters: number })[] {
  return all
    .filter((p) => p.slug !== base.slug)
    .map((p) => ({ ...p, meters: haversineMeters(base.lat, base.lng, p.lat, p.lng) }))
    .filter((p) => p.meters <= NEARBY_RADIUS)
    .sort((a, b) => a.meters - b.meters)
    .slice(0, limit);
}

/** 直線距離の表示用（50m単位に丸める） */
export function metersLabel(meters: number): string {
  return `約${Math.max(50, Math.round(meters / 50) * 50).toLocaleString()}m`;
}
