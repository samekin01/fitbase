// サイト全体で使う運営者情報・URL・構造化データの共通定義。
// 運営者情報（OPERATOR）は運営者情報ページ・プライバシーポリシー・利用規約・
// Organization 構造化データで共有するため、変更はここ1か所で行う。

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://fitbase.jp";
export const SITE_NAME = "FitBase";
export const SITE_DESCRIPTION =
  "愛知・岐阜・三重・静岡（東海4県）のパーソナルジムを料金・特徴・エリアで比較・検索できる専門メディア。";

// 運営会社。null の項目はページ上で非表示になる。
// 運営者情報は目立たせない方針のため、表示は /about/ 最下部と規約類の本文に留める。
export const OPERATOR = {
  name: "FitBase 編集部",
  legalName: "LionEagle株式会社" as string | null,
  representative: "竹内 毅" as string | null,
  address: "〒450-0003 愛知県名古屋市中村区名駅南二丁目7番8号 ナゴヤ・ザ・タワー4205号" as string | null,
  email: null as string | null,
  established: "2025年11月" as string | null,
  url: "https://lioneagle.jp/" as string | null,
};

export const ORGANIZATION_ID = `${SITE_URL}/#organization`;
export const WEBSITE_ID = `${SITE_URL}/#website`;

export function organizationLd() {
  return {
    "@type": "Organization",
    "@id": ORGANIZATION_ID,
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    ...(OPERATOR.legalName
      ? {
          parentOrganization: {
            "@type": "Organization",
            name: OPERATOR.legalName,
            ...(OPERATOR.url ? { url: OPERATOR.url } : {}),
            ...(OPERATOR.address
              ? { address: { "@type": "PostalAddress", addressCountry: "JP", streetAddress: OPERATOR.address } }
              : {}),
          },
        }
      : {}),
    logo: `${SITE_URL}/logo.png`,
    description: SITE_DESCRIPTION,
    areaServed: ["愛知県", "岐阜県", "三重県", "静岡県"].map((name) => ({ "@type": "AdministrativeArea", name })),
    ...(OPERATOR.email ? { email: OPERATOR.email } : {}),
    publishingPrinciples: `${SITE_URL}/policy/`,
  };
}

export function websiteLd() {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    inLanguage: "ja",
    description: SITE_DESCRIPTION,
    publisher: { "@id": ORGANIZATION_ID },
  };
}

/** 「2026年6月20日」形式 */
export function formatJaDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric" }).format(d);
}

/** ISO 日付（YYYY-MM-DD, JST） */
export function isoDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(d);
}

/** 複数の updated_at のうち最新のもの */
export function latestDate(values: (string | null | undefined)[]): string | null {
  let max: string | null = null;
  for (const v of values) if (v && (!max || v > max)) max = v;
  return max;
}
