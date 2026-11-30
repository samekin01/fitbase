// 政令指定都市の区。区別ページ（/aichi/nagoya/naka/ など）と、検索の区絞り込みに使う。
// 区は DB に持たず、ジムの住所から判定する（「名古屋市中区…」と「… 中区 名古屋市 愛知県」の両方の書き方に対応）。
// 区の並びは市の公式の区順。

export type Ward = { slug: string; name: string };

export const WARDS: Record<string, Ward[]> = {
  nagoya: [
    { slug: "chikusa", name: "千種区" },
    { slug: "higashi", name: "東区" },
    { slug: "kita", name: "北区" },
    { slug: "nishi", name: "西区" },
    { slug: "nakamura", name: "中村区" },
    { slug: "naka", name: "中区" },
    { slug: "showa", name: "昭和区" },
    { slug: "mizuho", name: "瑞穂区" },
    { slug: "atsuta", name: "熱田区" },
    { slug: "nakagawa", name: "中川区" },
    { slug: "minato", name: "港区" },
    { slug: "minami", name: "南区" },
    { slug: "moriyama", name: "守山区" },
    { slug: "midori", name: "緑区" },
    { slug: "meito", name: "名東区" },
    { slug: "tempaku", name: "天白区" },
  ],
};

export function wardsOf(citySlug: string): Ward[] {
  return WARDS[citySlug] ?? [];
}

export function findWard(citySlug: string, wardSlug: string): Ward | null {
  return wardsOf(citySlug).find((w) => w.slug === wardSlug) ?? null;
}

/**
 * 住所から区名を取り出す。「名古屋市中村区…」の形を優先し、
 * Google の住所に多い「…, 大須 中区 名古屋市 愛知県」の形も拾う。
 * 「北名古屋市」のように市名を含む別の市は、市名の直後に区が来ないので区なしになる。
 */
export function wardOf(address: string | null, cityName: string): string | null {
  if (!address) return null;
  const i = address.indexOf(cityName);
  if (i < 0) return null;
  if (i > 0 && !/[\s,、都道府県]/.test(address[i - 1])) return null; // 「北名古屋市」などを除く
  const forward = address.slice(i + cityName.length).match(/^\s*([^\s\d０-９,、]{1,4}?区)/);
  if (forward) return forward[1];
  const reverse = address.slice(0, i).match(/(?:^|[\s,、])([^\s\d０-９,、]{1,4}区)\s*$/);
  return reverse ? reverse[1] : null;
}

/** 検索（PostgREST の or 条件）で区のジムを絞り込むための条件 */
export function wardAddressFilter(cityName: string, wardName: string): string {
  return [`address.ilike.*${cityName}${wardName}*`, `address.ilike.* ${wardName} ${cityName}*`].join(",");
}
