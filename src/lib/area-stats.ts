import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/paginate";

// エリア（都道府県・市区町村）ページに載せる集計値。
// AI や検索エンジンに引用されやすい「数字入りの一次情報」を掲載データから作る。
//
// 料金の相場は、公式サイトから取り出してページ本文と照合できた料金（price_status = 'extracted'）のうち、
// パーソナルジム（gym_type = 'personal'）だけで計算する。セルフジムの会費などが混ざると相場が実態より安く出るため。
// 件数が PRICE_MIN_N 未満の項目は出さない（少数の店舗の料金が「相場」として引用されないように）。

export type FeatureKey = "has_trial" | "is_female_friendly" | "has_private_room" | "has_nutrition_support" | "supports_contest";

export const FEATURES: { key: FeatureKey; label: string; param: string }[] = [
  { key: "has_trial", label: "体験レッスンあり", param: "trial" },
  { key: "is_female_friendly", label: "女性向け", param: "female" },
  { key: "has_private_room", label: "完全個室", param: "private" },
  { key: "has_nutrition_support", label: "食事指導あり", param: "nutrition" },
  { key: "supports_contest", label: "コンテスト対応", param: "contest" },
];

export const PRICE_MIN_N = 10;

export type PriceKey = "monthly_fee_min" | "total_price_min" | "price_per_session_min" | "trial_fee";

export const PRICE_ITEMS: { key: PriceKey; label: string; note: string }[] = [
  { key: "monthly_fee_min", label: "月額", note: "各ジムで最も安い月額プラン" },
  { key: "total_price_min", label: "短期コースの総額", note: "各ジムで最も安い短期集中コース（2か月16回など）の総額" },
  { key: "price_per_session_min", label: "1回料金", note: "都度払い・1回券の最も安い料金" },
  { key: "trial_fee", label: "体験料金", note: "体験レッスン・体験トレーニングの料金（無料を含む）" },
];

export type PriceStat = { key: PriceKey; label: string; note: string; n: number; median: number; q1: number; q3: number };

export type PriceStats = {
  /** 料金を確認できたパーソナルジムの件数 */
  basis: number;
  items: PriceStat[];
  /** 体験料金が無料のジムの件数（trial_fee の n のうち） */
  freeTrial: number;
};

export type AreaBreakdownRow = { name: string; count: number; href?: string };

export type AreaStats = {
  total: number;
  features: { key: FeatureKey; label: string; param: string; count: number; pct: number }[];
  withPrice: number;
  breakdown: AreaBreakdownRow[]; // 市ページ: 区別（区がある市のみ）／県ページ: 市区町村別
  breakdownLabel: "区" | "市区町村" | null;
  updatedAt: string | null;
  prices: PriceStats;
};

type Row = {
  address: string | null;
  monthly_fee_min: number | null;
  total_price_min: number | null;
  price_per_session_min: number | null;
  trial_fee: number | null;
  gym_type: string | null;
  price_status: string | null;
  updated_at: string | null;
  cities: { name: string; slug: string } | null;
} & Record<FeatureKey, boolean | null>;

const SELECT =
  "address, monthly_fee_min, total_price_min, price_per_session_min, trial_fee, gym_type, price_status, updated_at, has_trial, is_female_friendly, has_private_room, has_nutrition_support, supports_contest, cities(name, slug)";

function pct(n: number, total: number) {
  return total ? Math.round((n / total) * 100) : 0;
}

/** 四分位（線形補間）。中央値は円単位、四分位は100円単位に丸める */
function quantile(sorted: number[], p: number): number {
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

function priceStats(rows: Row[]): PriceStats {
  const base = rows.filter((r) => r.price_status === "extracted" && r.gym_type === "personal");
  const items: PriceStat[] = [];
  for (const item of PRICE_ITEMS) {
    const xs = base.map((r) => r[item.key]).filter((v): v is number => v != null).sort((a, b) => a - b);
    if (xs.length < PRICE_MIN_N) continue;
    items.push({
      ...item,
      n: xs.length,
      median: Math.round(quantile(xs, 0.5)),
      q1: Math.round(quantile(xs, 0.25) / 100) * 100,
      q3: Math.round(quantile(xs, 0.75) / 100) * 100,
    });
  }
  return {
    basis: base.filter((r) => PRICE_ITEMS.some((x) => r[x.key] != null)).length,
    items,
    freeTrial: base.filter((r) => r.trial_fee === 0).length,
  };
}

function summarize(rows: Row[]): Omit<AreaStats, "breakdown" | "breakdownLabel"> {
  const total = rows.length;
  let updatedAt: string | null = null;
  for (const r of rows) if (r.updated_at && (!updatedAt || r.updated_at > updatedAt)) updatedAt = r.updated_at;
  return {
    total,
    features: FEATURES.map((f) => {
      const count = rows.filter((r) => r[f.key] === true).length;
      return { ...f, count, pct: pct(count, total) };
    }),
    withPrice: rows.filter((r) => r.monthly_fee_min != null || r.total_price_min != null).length,
    updatedAt,
    prices: priceStats(rows),
  };
}

/** 住所から「名古屋市中村区」の「中村区」部分を取り出す（政令市の区別集計用） */
function wardOf(address: string | null, cityName: string): string | null {
  if (!address) return null;
  const i = address.indexOf(cityName);
  if (i < 0) return null;
  const m = address.slice(i + cityName.length).match(/^([^\s\d０-９]{1,4}?区)/);
  return m ? m[1] : null;
}

function sortRows(map: Map<string, AreaBreakdownRow>): AreaBreakdownRow[] {
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja"));
}

export const getCityStats = cache(async (cityId: string, cityName: string): Promise<AreaStats> => {
  const supabase = createAdminClient();
  const rows = await fetchAllRows<Row>((from, to) =>
    supabase.from("gyms").select(SELECT).eq("status", "published").eq("city_id", cityId).order("id").range(from, to) as any,
  );
  const wards = new Map<string, AreaBreakdownRow>();
  for (const r of rows) {
    const w = wardOf(r.address, cityName);
    if (!w) continue;
    const row = wards.get(w) ?? { name: w, count: 0 };
    row.count++;
    wards.set(w, row);
  }
  const hasWards = wards.size >= 2;
  return { ...summarize(rows), breakdown: hasWards ? sortRows(wards) : [], breakdownLabel: hasWards ? "区" : null };
});

export const getPrefectureStats = cache(async (prefectureId: string, prefSlug: string): Promise<AreaStats> => {
  const supabase = createAdminClient();
  const rows = await fetchAllRows<Row>((from, to) =>
    supabase.from("gyms").select(SELECT).eq("status", "published").eq("prefecture_id", prefectureId).order("id").range(from, to) as any,
  );
  const cities = new Map<string, AreaBreakdownRow>();
  for (const r of rows) {
    if (!r.cities) continue;
    const row = cities.get(r.cities.slug) ?? { name: r.cities.name, count: 0, href: `/${prefSlug}/${r.cities.slug}/` };
    row.count++;
    cities.set(r.cities.slug, row);
  }
  return { ...summarize(rows), breakdown: sortRows(cities), breakdownLabel: cities.size ? "市区町村" : null };
});

/** 一覧ページの meta description 用の短い要約 */
export function statsDescription(areaName: string, s: AreaStats): string {
  const f = Object.fromEntries(s.features.map((x) => [x.key, x.count])) as Record<FeatureKey, number>;
  const monthly = s.prices.items.find((x) => x.key === "monthly_fee_min");
  const price = monthly ? `月額の相場（中央値）${monthly.median.toLocaleString()}円。` : "";
  return `${areaName}のパーソナルジム${s.total.toLocaleString()}件を掲載。${price}体験レッスンあり${f.has_trial}件、女性向け${f.is_female_friendly}件、完全個室${f.has_private_room}件、食事指導あり${f.has_nutrition_support}件。`;
}

/** データの要約を先頭に置き、CMS で設定した説明文を後ろにつなげる（全角160字程度で切る） */
export function areaMetaDescription(areaName: string, s: AreaStats, cmsDescription: string | null | undefined): string | undefined {
  if (s.total === 0) return cmsDescription ?? undefined;
  const text = [statsDescription(areaName, s), cmsDescription ?? ""].join("").trim();
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}
