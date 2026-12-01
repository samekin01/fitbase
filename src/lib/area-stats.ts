import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { wardOf, wardsOf } from "@/lib/wards";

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

/** 掲載ジムがこの件数未満の市区町村・区ページは noindex にし、サイトマップから外す（件数が増えれば自動で戻る） */
export const AREA_MIN_GYMS = 3;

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

/** 料金相場の計算に使う列 */
export type PriceRow = Pick<Row, PriceKey | "gym_type" | "price_status">;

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

export function priceStats(rows: PriceRow[]): PriceStats {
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

function sortRows(map: Map<string, AreaBreakdownRow>): AreaBreakdownRow[] {
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja"));
}

const fetchCityRows = cache(async (cityId: string): Promise<Row[]> => {
  const supabase = createAdminClient();
  return fetchAllRows<Row>((from, to) =>
    supabase.from("gyms").select(SELECT).eq("status", "published").eq("city_id", cityId).order("id").range(from, to) as any,
  );
});

/** 市区町村の集計。区のある市は区別の件数も返す（区別ページがある市はリンク付き） */
export const getCityStats = cache(async (cityId: string, cityName: string, prefSlug = "", citySlug = ""): Promise<AreaStats> => {
  const rows = await fetchCityRows(cityId);
  const pages = new Map(wardsOf(citySlug).map((w) => [w.name, `/${prefSlug}/${citySlug}/${w.slug}/`]));
  const wards = new Map<string, AreaBreakdownRow>();
  for (const r of rows) {
    const w = wardOf(r.address, cityName);
    if (!w) continue;
    const row = wards.get(w) ?? { name: w, count: 0, href: pages.get(w) };
    row.count++;
    wards.set(w, row);
  }
  const hasWards = wards.size >= 2;
  return { ...summarize(rows), breakdown: hasWards ? sortRows(wards) : [], breakdownLabel: hasWards ? "区" : null };
});

/** 指定したジムだけの集計（駅周辺など、市区町村で区切れないエリア用） */
export async function getStatsForGymIds(ids: string[]): Promise<AreaStats> {
  const supabase = createAdminClient();
  const rows: Row[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await supabase.from("gyms").select(SELECT).in("id", ids.slice(i, i + 200));
    rows.push(...((data ?? []) as unknown as Row[]));
  }
  return { ...summarize(rows), breakdown: [], breakdownLabel: null };
}

/** 区（政令市の行政区）の集計。住所から区を判定する */
export const getWardStats = cache(async (cityId: string, cityName: string, wardName: string): Promise<AreaStats> => {
  const rows = (await fetchCityRows(cityId)).filter((r) => wardOf(r.address, cityName) === wardName);
  return { ...summarize(rows), breakdown: [], breakdownLabel: null };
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

// ---------------------------------------------------------------
// ジム詳細の「エリアの料金相場との比較」用。市区町村別・県別の相場を1時間ごとにまとめて計算する
// ---------------------------------------------------------------
export type AreaPriceBenchmarks = {
  cities: Record<string, PriceStat[]>;
  prefectures: Record<string, PriceStat[]>;
};

async function computeAreaPriceBenchmarks(): Promise<AreaPriceBenchmarks> {
  const supabase = createAdminClient();
  type BenchRow = PriceRow & { city_id: string | null; prefecture_id: string | null };
  const rows = await fetchAllRows<BenchRow>((from, to) =>
    supabase
      .from("gyms")
      .select("monthly_fee_min, total_price_min, price_per_session_min, trial_fee, gym_type, price_status, city_id, prefecture_id")
      .eq("status", "published")
      .order("id")
      .range(from, to) as any,
  );
  const group = (key: "city_id" | "prefecture_id") => {
    const m = new Map<string, BenchRow[]>();
    for (const r of rows) {
      const id = r[key];
      if (!id) continue;
      const list = m.get(id);
      if (list) list.push(r);
      else m.set(id, [r]);
    }
    return Object.fromEntries([...m].map(([id, rs]) => [id, priceStats(rs).items]).filter(([, items]) => items.length > 0));
  };
  return { cities: group("city_id"), prefectures: group("prefecture_id") };
}

export const getAreaPriceBenchmarks = unstable_cache(computeAreaPriceBenchmarks, ["area-price-benchmarks-v1"], { revalidate: 3600 });

// ---------------------------------------------------------------
// 東海4県の料金相場レポート（/price/）
// ---------------------------------------------------------------
export const GYM_TYPES: { key: string; label: string }[] = [
  { key: "personal", label: "パーソナルジム" },
  { key: "self", label: "セルフジム" },
  { key: "studio", label: "スタジオ（ピラティス・ヨガ等）" },
  { key: "fitness_club", label: "総合フィットネス" },
];

export const MONTHLY_BINS: { label: string; min: number; max: number | null }[] = [
  { label: "1万円未満", min: 0, max: 10000 },
  { label: "1万円〜1万5千円未満", min: 10000, max: 15000 },
  { label: "1万5千円〜2万円未満", min: 15000, max: 20000 },
  { label: "2万円〜3万円未満", min: 20000, max: 30000 },
  { label: "3万円〜4万円未満", min: 30000, max: 40000 },
  { label: "4万円以上", min: 40000, max: null },
];

type ReportRow = PriceRow & {
  price_checked_at: string | null;
  prefectures: { name: string; slug: string; sort_order: number | null } | null;
  cities: { name: string; slug: string } | null;
};

export type AreaPriceRow = { name: string; href: string; prices: PriceStats };

export type PriceReport = {
  overall: PriceStats;
  /** 料金を確認できたジムの総数（種類を問わない） */
  checkedGyms: number;
  prefectures: AreaPriceRow[];
  /** 月額の相場を出せる市区町村（件数の多い順） */
  cities: AreaPriceRow[];
  monthlyBins: { label: string; count: number; pct: number }[];
  byType: { key: string; label: string; prices: PriceStats }[];
  checkedAt: string | null;
};

export const getPriceReport = cache(async (): Promise<PriceReport> => {
  const supabase = createAdminClient();
  const rows = await fetchAllRows<ReportRow>((from, to) =>
    supabase
      .from("gyms")
      .select(
        "monthly_fee_min, total_price_min, price_per_session_min, trial_fee, gym_type, price_status, price_checked_at, prefectures(name, slug, sort_order), cities(name, slug)",
      )
      .eq("status", "published")
      .order("id")
      .range(from, to) as any,
  );

  let checkedAt: string | null = null;
  for (const r of rows) if (r.price_checked_at && (!checkedAt || r.price_checked_at > checkedAt)) checkedAt = r.price_checked_at;

  const group = <K extends string>(key: (r: ReportRow) => K | null) => {
    const m = new Map<K, ReportRow[]>();
    for (const r of rows) {
      const k = key(r);
      if (k == null) continue;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  };

  const prefMap = group((r) => r.prefectures?.slug ?? null);
  const prefectures = [...prefMap.values()]
    .sort((a, b) => (a[0].prefectures?.sort_order ?? 0) - (b[0].prefectures?.sort_order ?? 0))
    .map((rs) => ({ name: rs[0].prefectures!.name, href: `/${rs[0].prefectures!.slug}/`, prices: priceStats(rs) }));

  const cityMap = group((r) => (r.cities && r.prefectures ? `${r.prefectures.slug}/${r.cities.slug}` : null));
  const cities = [...cityMap.entries()]
    .map(([path, rs]) => ({ name: rs[0].cities!.name, href: `/${path}/`, prices: priceStats(rs) }))
    .filter((c) => c.prices.items.some((x) => x.key === "monthly_fee_min"))
    .sort(
      (a, b) =>
        (b.prices.items.find((x) => x.key === "monthly_fee_min")?.n ?? 0) - (a.prices.items.find((x) => x.key === "monthly_fee_min")?.n ?? 0),
    );

  const monthly = rows
    .filter((r) => r.price_status === "extracted" && r.gym_type === "personal" && r.monthly_fee_min != null)
    .map((r) => r.monthly_fee_min!);
  const monthlyBins = MONTHLY_BINS.map((b) => {
    const count = monthly.filter((v) => v >= b.min && (b.max == null || v < b.max)).length;
    return { label: b.label, count, pct: monthly.length ? Math.round((count / monthly.length) * 100) : 0 };
  });

  // 種類別は gym_type を差し替えて同じ計算に通す（priceStats はパーソナルだけを数えるため）
  const byType = GYM_TYPES.map((t) => ({
    ...t,
    prices: priceStats(rows.filter((r) => r.gym_type === t.key).map((r) => ({ ...r, gym_type: "personal" }))),
  })).filter((t) => t.prices.items.length > 0);

  return {
    overall: priceStats(rows),
    checkedGyms: rows.filter((r) => r.price_status === "extracted" || r.price_status === "needs_review").length,
    prefectures,
    cities,
    monthlyBins,
    byType,
    checkedAt,
  };
});
