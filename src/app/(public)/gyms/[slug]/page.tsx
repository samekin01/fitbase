import { notFound } from "next/navigation";
import { getStationPageSlugs } from "@/lib/station-pages";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { withoutSiteName } from "@/lib/seo";
import { WEBSITE_ID, formatJaDate, isoDate } from "@/lib/site";
import { createAdminClient } from "@/lib/supabase/admin";
import { Breadcrumb } from "@/components/layout/Breadcrumb";
import { GymListItem } from "@/components/gym/GymListItem";
import { GYM_LIST_SELECT, toGymSummary, nearestStationInfo } from "@/lib/gym-query";
import { renderMarkdown, stripMarkdownToPlainText } from "@/lib/markdown";
import { TrainIcon } from "@/components/ui/Icons";
import { GYM_TYPE_LABEL } from "@/lib/gym-type";
import { getAreaPriceBenchmarks } from "@/lib/area-stats";
import { GymPriceComparison } from "@/components/gym/GymPriceComparison";
import { getSimilarGyms } from "@/lib/similar-gyms";

export const revalidate = 3600;

export async function generateStaticParams() {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("gyms")
    .select("slug")
    .eq("status", "published");
  return (data ?? []).map((g: any) => ({ slug: g.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const supabase = createAdminClient();
  const { data: gym } = await supabase
    .from("gyms")
    .select("name, seo_title, meta_description")
    .eq("slug", slug)
    .eq("status", "published")
    .single();
  if (!gym) return {};
  const title = withoutSiteName(gym.seo_title) ?? `${gym.name} | パーソナルジム詳細`;
  return {
    title,
    description: gym.meta_description,
    alternates: { canonical: `/gyms/${slug}/` },
    openGraph: {
      title,
      description: gym.meta_description ?? undefined,
      url: `/gyms/${slug}/`,
      type: "website",
    },
  };
}

const PLAN_TYPE_LABEL: Record<string, string> = {
  trial: "体験",
  admission: "入会金",
  single: "1回",
  monthly: "月額",
  course: "コース",
  ticket: "回数券",
};

function weeksLabel(weeks: number) {
  return weeks % 4 === 0 ? `${weeks / 4}か月` : `${weeks}週`;
}

export default async function GymDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = createAdminClient();

  const { data: gym } = await supabase
    .from("gyms")
    .select(`
      id, slug, name, address, area_name, phone, website_url, google_maps_url,
      monthly_fee_min, total_price_min, admission_fee,
      has_trial, trial_fee,
      description, recommended_points, target_users, trainer_info, facilities,
      has_nutrition_support, has_private_room, is_female_friendly, supports_contest, is_near_station,
      google_rating, google_review_count, updated_at,
      gym_type, price_checked_at, price_status, price_per_session_min,
      prefecture_id, city_id, latitude, longitude,
      prefectures:prefectures(name, slug),
      cities:cities(name, slug),
      stations(name, slug, latitude, longitude)
    `)
    .eq("slug", slug)
    .eq("status", "published")
    .single();

  if (!gym) notFound();

  const [{ data: plans }, { data: images }, { data: gymTags }] = await Promise.all([
    supabase.from("gym_plans").select("*").eq("gym_id", gym.id).order("sort_order"),
    supabase.from("gym_images").select("id, image_url, sort_order").eq("gym_id", gym.id).order("sort_order"),
    supabase
      .from("gym_tags")
      .select("tags(name, slug)")
      .eq("gym_id", gym.id),
  ]);

  const [
    { content: descriptionContent },
    { content: recommendedPointsContent },
    { content: targetUsersContent },
    { content: trainerInfoContent },
    { content: facilitiesContent },
  ] = await Promise.all([
    renderMarkdown(gym.description),
    renderMarkdown(gym.recommended_points),
    renderMarkdown(gym.target_users),
    renderMarkdown(gym.trainer_info),
    renderMarkdown(gym.facilities),
  ]);

  // 体験料金の表示。料金表に体験プランが複数あり料金が違うとき（例: 先着は無料、それ以降は有料）は幅で出す
  const yen = (n: number) => (n === 0 ? "無料" : `¥${n.toLocaleString()}`);
  const trialPrices = (plans ?? []).filter((p: any) => p.plan_type === "trial" && p.price != null).map((p: any) => p.price as number);
  const trialPriceText =
    trialPrices.length > 1 && Math.min(...trialPrices) !== Math.max(...trialPrices)
      ? `${yen(Math.min(...trialPrices))}〜${yen(Math.max(...trialPrices))}`
      : gym.trial_fee != null
        ? yen(gym.trial_fee)
        : null;

  const coverImage = images?.[0] ?? null;
  const otherImages = images?.filter((i: any) => i.id !== coverImage?.id) ?? [];
  const pref = gym.prefectures as any;
  const city = gym.cities as any;
  const nearestStation = nearestStationInfo(gym);
  const stationHref =
    nearestStation && (await getStationPageSlugs()).has(nearestStation.slug) ? `/station/${nearestStation.slug}/` : null;
  const tags = gymTags?.map((gt: any) => gt.tags).filter(Boolean) ?? [];

  // 同じ市区町村（無ければ県）から、種類・距離・特徴・料金が近いジムを選ぶ
  const loadSimilarGyms = async () => {
    const similar = await getSimilarGyms(gym as any);
    if (similar.length === 0) return [];
    const { data } = await supabase.from("gyms").select(GYM_LIST_SELECT).in("id", similar.map((x) => x.id));
    const byId = new Map((data ?? []).map((g: any) => [g.id, g]));
    return similar.filter((x) => byId.has(x.id)).map((x) => ({ ...x, gym: byId.get(x.id) }));
  };

  const [similarGyms, { data: featureRows }, { data: rankingRows }, priceBenchmarks] = await Promise.all([
    loadSimilarGyms(),
    supabase.from("feature_gyms").select("features(title, slug, status)").eq("gym_id", gym.id),
    supabase.from("ranking_gyms").select("rank, rankings(title, slug, status)").eq("gym_id", gym.id),
    // 料金相場との比較はパーソナルジムだけ（相場がパーソナルジムの料金から算出されているため）
    gym.gym_type === "personal" ? getAreaPriceBenchmarks() : Promise.resolve(null),
  ]);

  const linkedFeatures = (featureRows ?? [])
    .map((r: any) => r.features)
    .filter((f: any) => f?.status === "published");
  const linkedRankings = (rankingRows ?? [])
    .filter((r: any) => r.rankings?.status === "published")
    .map((r: any) => ({ ...r.rankings, rank: r.rank }));

  const featureMap = [
    { label: "体験あり", value: gym.has_trial },
    { label: "女性向け", value: gym.is_female_friendly },
    { label: "完全個室", value: gym.has_private_room },
    { label: "食事指導", value: gym.has_nutrition_support },
    { label: "コンテスト対応", value: gym.supports_contest },
    { label: "駅近", value: gym.is_near_station },
  ].filter((f) => f.value);

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://fitbase.jp";

  const breadcrumbItems = [
    { "@type": "ListItem", position: 1, name: "トップ", item: `${siteUrl}/` },
    ...(pref ? [{ "@type": "ListItem", position: 2, name: `${pref.name}のパーソナルジム`, item: `${siteUrl}/${pref.slug}/` }] : []),
    ...(city && pref ? [{ "@type": "ListItem", position: 3, name: `${city.name}のパーソナルジム`, item: `${siteUrl}/${pref.slug}/${city.slug}/` }] : []),
    { "@type": "ListItem", position: (pref ? 1 : 0) + (city && pref ? 1 : 0) + 2, name: gym.name, item: `${siteUrl}/gyms/${gym.slug}/` },
  ];

  const pageUrl = `${siteUrl}/gyms/${gym.slug}/`;
  const updatedLabel = formatJaDate(gym.updated_at);
  const priceRange =
    gym.monthly_fee_min != null
      ? `月額${gym.monthly_fee_min.toLocaleString()}円〜`
      : gym.total_price_min != null
        ? `コース${gym.total_price_min.toLocaleString()}円〜`
        : null;

  // 評価（aggregateRating）は Google の評価を転載したものになるため出力しない。
  // Google の構造化データガイドラインは他サイトから集めた評価のマークアップを認めていない。
  const gymLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": pageUrl,
        url: pageUrl,
        name: `${gym.name}の料金・特徴`,
        inLanguage: "ja",
        isPartOf: { "@id": WEBSITE_ID },
        about: { "@id": `${pageUrl}#gym` },
        ...(isoDate(gym.updated_at) ? { dateModified: isoDate(gym.updated_at) } : {}),
      },
      {
        "@type": "ExerciseGym",
        "@id": `${pageUrl}#gym`,
        name: gym.name,
        ...(gym.website_url ? { url: gym.website_url } : {}),
        ...(gym.address ? { address: { "@type": "PostalAddress", addressCountry: "JP", streetAddress: gym.address } } : {}),
        ...(gym.latitude != null && gym.longitude != null
          ? { geo: { "@type": "GeoCoordinates", latitude: gym.latitude, longitude: gym.longitude } }
          : {}),
        ...(gym.phone ? { telephone: gym.phone } : {}),
        ...(priceRange ? { priceRange } : {}),
        ...(gym.description ? { description: stripMarkdownToPlainText(gym.description).slice(0, 500) } : {}),
        ...(coverImage ? { image: coverImage.image_url } : {}),
        ...(gym.google_maps_url ? { hasMap: gym.google_maps_url } : {}),
        ...(featureMap.length
          ? { amenityFeature: featureMap.map((f) => ({ "@type": "LocationFeatureSpecification", name: f.label, value: true })) }
          : {}),
      },
    ],
  };

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: breadcrumbItems,
  };

  return (
    <div className="container" style={{ paddingTop: "1rem", paddingBottom: "2.5rem" }}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(gymLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }}
      />
      {/* パンくず */}
      <Breadcrumb
        items={[
          { label: "トップ", href: "/" },
          ...(pref ? [{ label: `${pref.name}のパーソナルジム`, href: `/${pref.slug}/` }] : []),
          ...(city && pref ? [{ label: `${city.name}のパーソナルジム`, href: `/${pref.slug}/${city.slug}/` }] : []),
          { label: gym.name },
        ]}
      />

      {/* 店舗名・エリア */}
      <h1 className="page-title" style={{ marginBottom: "0.25rem" }}>
        {gym.name}
      </h1>
      <p style={{ fontSize: "0.875rem", color: "var(--color-gray-600)", marginBottom: "0.25rem" }}>
        {gym.gym_type && GYM_TYPE_LABEL[gym.gym_type] && (
          <span
            style={{
              display: "inline-block",
              fontSize: "0.75rem",
              lineHeight: 1.4,
              padding: "0.0625rem 0.375rem",
              marginRight: "0.5rem",
              border: "1px solid var(--color-gray-300, #D1D5DB)",
              color: "var(--color-gray-700)",
              verticalAlign: "0.0625rem",
            }}
          >
            {GYM_TYPE_LABEL[gym.gym_type]}
          </span>
        )}
        {[gym.area_name, gym.address].filter(Boolean).join(" / ")}
      </p>
      {nearestStation && (
        <p
          style={{
            fontSize: "0.875rem",
            color: "var(--color-gray-600)",
            marginBottom: "1rem",
            display: "flex",
            alignItems: "center",
            gap: "0.25rem",
          }}
        >
          <TrainIcon size={14} style={{ color: "var(--color-gray-400)", flexShrink: 0 }} />
          {stationHref ? (
            <Link href={stationHref} style={{ color: "#1558D6" }}>
              {nearestStation.name}駅
            </Link>
          ) : (
            `${nearestStation.name}駅`
          )}{" "}
          徒歩約{nearestStation.walkMinutes}分
        </p>
      )}
      {updatedLabel && (
        <p style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", marginBottom: "1rem" }}>
          情報更新日：<time dateTime={isoDate(gym.updated_at) ?? undefined}>{updatedLabel}</time>
          <span style={{ margin: "0 0.375rem" }}>|</span>
          <Link href="/policy/" style={{ color: "inherit", textDecoration: "underline" }}>掲載情報について</Link>
        </p>
      )}

      <div className="gym-detail-layout" style={{ display: "flex", gap: "1.25rem", alignItems: "flex-start" }}>
        {/* ─── メインカラム ─── */}
        <div
          className="gym-detail-main"
          style={{
            flex: 1,
            minWidth: 0,
            backgroundColor: "var(--color-white)",
            border: "1px solid var(--color-gray-200)",
            borderRadius: "var(--radius-md)",
            padding: "1.25rem 1.5rem",
          }}
        >
          {/* カバー画像 */}
          {coverImage && (
            <div style={{ marginBottom: "1rem" }}>
              <Image
                src={coverImage.image_url}
                alt={gym.name}
                width={760}
                height={480}
                style={{ width: "100%", height: "auto", maxHeight: "380px", objectFit: "cover", borderRadius: "var(--radius-md)" }}
                unoptimized
                priority
              />
            </div>
          )}

          {/* サブ画像 */}
          {otherImages.length > 0 && (
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "1.5rem" }}>
              {otherImages.slice(0, 5).map((img: any) => (
                <Image
                  key={img.id}
                  src={img.image_url}
                  alt={gym.name}
                  width={140}
                  height={100}
                  style={{ width: "140px", height: "100px", objectFit: "cover", borderRadius: "var(--radius-sm)" }}
                  unoptimized
                />
              ))}
            </div>
          )}

          {/* Googleレビュー */}
          {gym.google_rating != null && (
            <p style={{ fontSize: "0.875rem", color: "var(--color-gray-700)", marginBottom: "1rem" }}>
              Google評価:{" "}
              <span style={{ color: "#B45309", fontWeight: 700 }}>
                {gym.google_rating.toFixed(1)}
              </span>
              <span style={{ color: "var(--color-gray-400)", marginLeft: "0.25rem" }}>
                ({gym.google_review_count?.toLocaleString()}件)
              </span>
            </p>
          )}

          {/* 特徴タグ */}
          {(featureMap.length > 0 || tags.length > 0) && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem", marginBottom: "1.5rem" }}>
              {featureMap.map((f) => (
                <span key={f.label} className="badge badge-green">
                  {f.label}
                </span>
              ))}
              {tags.map((tag: any) => (
                <Link
                  key={tag.slug}
                  href={`/search/?tag=${tag.slug}`}
                  className="badge badge-blue"
                >
                  {tag.name}
                </Link>
              ))}
            </div>
          )}

          {/* 店舗説明 */}
          {descriptionContent && (
            <section className="markdown-body" style={{ marginBottom: "1.75rem" }}>
              <h2 className="section-title">店舗紹介</h2>
              {descriptionContent}
            </section>
          )}

          {/* おすすめポイント */}
          {recommendedPointsContent && (
            <section className="markdown-body" style={{ marginBottom: "1.75rem" }}>
              <h2 className="section-title">おすすめポイント</h2>
              {recommendedPointsContent}
            </section>
          )}

          {/* こんな方に */}
          {targetUsersContent && (
            <section className="markdown-body" style={{ marginBottom: "1.75rem" }}>
              <h2 className="section-title">こんな方におすすめ</h2>
              {targetUsersContent}
            </section>
          )}

          {/* トレーナー情報 */}
          {trainerInfoContent && (
            <section className="markdown-body" style={{ marginBottom: "1.75rem" }}>
              <h2 className="section-title">トレーナー情報</h2>
              {trainerInfoContent}
            </section>
          )}

          {/* 設備・施設 */}
          {facilitiesContent && (
            <section className="markdown-body" style={{ marginBottom: "1.75rem" }}>
              <h2 className="section-title">設備・施設</h2>
              {facilitiesContent}
            </section>
          )}

          {/* 料金プラン */}
          {plans && plans.length > 0 && (
            <section style={{ marginBottom: "1.75rem" }}>
              <h2 className="section-title">料金プラン</h2>
              <div
                className="gym-plan-table-wrap"
                style={{
                  border: "1px solid var(--color-gray-200)",
                  borderRadius: "var(--radius-md)",
                  overflow: "hidden",
                }}
              >
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>種別</th>
                      <th>プラン名</th>
                      <th>回数・期間</th>
                      <th style={{ textAlign: "right" }}>料金（税込）</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plans.map((plan: any) => (
                      <tr key={plan.id}>
                        <td style={{ whiteSpace: "nowrap", color: "var(--color-gray-600)" }}>
                          {PLAN_TYPE_LABEL[plan.plan_type] ?? "—"}
                        </td>
                        <td style={{ fontWeight: 600 }}>
                          {plan.name}
                          {plan.note && plan.note !== "税込・税抜の表記なし" && (
                            <span
                              style={{
                                display: "block",
                                marginTop: "0.25rem",
                                fontWeight: 400,
                                fontSize: "0.75rem",
                                lineHeight: 1.6,
                                color: "var(--color-gray-600)",
                              }}
                            >
                              {plan.note}
                            </span>
                          )}
                        </td>
                        <td>
                          {[
                            plan.sessions != null ? `${plan.sessions}回` : null,
                            plan.duration_weeks != null ? weeksLabel(plan.duration_weeks) : null,
                            plan.session_minutes != null ? `1回${plan.session_minutes}分` : null,
                          ]
                            .filter(Boolean)
                            .join("・") || "—"}
                        </td>
                        <td style={{ fontWeight: 700, textAlign: "right", whiteSpace: "nowrap" }}>
                          {plan.price === 0 ? "無料" : `¥${plan.price.toLocaleString()}`}
                          {plan.plan_type === "monthly" && plan.price > 0 && (
                            <span style={{ fontWeight: 400, fontSize: "0.75rem" }}>／月</span>
                          )}
                          {plan.note === "税込・税抜の表記なし" && (
                            <span style={{ fontWeight: 400, fontSize: "0.75rem", color: "var(--color-gray-500)" }}>※</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", marginTop: "0.5rem", lineHeight: 1.7 }}>
                {gym.price_checked_at && <>{formatJaDate(gym.price_checked_at)}時点で公式サイトに掲載されている料金です。</>}
                税抜表記の料金は税込に換算しています。※は公式サイトに税込・税抜の表記がない料金です。
                キャンペーン等で変わる場合があるため、最新の料金は公式サイトでご確認ください。
              </p>
              {gym.admission_fee != null && !plans.some((p: any) => p.plan_type === "admission") && (
                <p style={{ fontSize: "0.8125rem", color: "var(--color-gray-600)", marginTop: "0.5rem" }}>
                  ※ 入会金 ¥{gym.admission_fee.toLocaleString()} が別途かかる場合があります。
                </p>
              )}
            </section>
          )}

          {/* 料金相場との比較 */}
          {priceBenchmarks && (
            <GymPriceComparison
              gymName={gym.name}
              prices={
                gym.price_status === "extracted"
                  ? {
                      monthly_fee_min: gym.monthly_fee_min,
                      total_price_min: gym.total_price_min,
                      price_per_session_min: gym.price_per_session_min,
                      trial_fee: gym.has_trial ? gym.trial_fee : null,
                    }
                  : null
              }
              city={
                city && pref && gym.city_id && priceBenchmarks.cities[gym.city_id]
                  ? { name: city.name, href: `/${pref.slug}/${city.slug}/`, items: priceBenchmarks.cities[gym.city_id] }
                  : null
              }
              prefecture={
                pref && gym.prefecture_id && priceBenchmarks.prefectures[gym.prefecture_id]
                  ? { name: pref.name, href: `/${pref.slug}/`, items: priceBenchmarks.prefectures[gym.prefecture_id] }
                  : null
              }
            />
          )}

          {/* 基本情報 */}
          <section style={{ marginBottom: "1.75rem" }}>
            <h2 className="section-title">基本情報</h2>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: "0.875rem",
              }}
            >
              <tbody>
                {[
                  { label: "住所", value: gym.address },
                  { label: "電話", value: gym.phone },
                  { label: "体験レッスン", value: gym.has_trial ? (trialPriceText ? `あり（${trialPriceText}）` : "あり") : "なし" },
                  { label: "入会金", value: gym.admission_fee != null ? `¥${gym.admission_fee.toLocaleString()}` : null },
                ].filter((r) => r.value != null).map((row) => (
                  <tr key={row.label} style={{ borderBottom: "1px solid var(--color-gray-200)" }}>
                    <th
                      style={{
                        padding: "0.625rem 0.75rem",
                        backgroundColor: "var(--color-gray-50)",
                        color: "var(--color-gray-700)",
                        fontWeight: 600,
                        width: "8rem",
                        textAlign: "left",
                        verticalAlign: "top",
                      }}
                    >
                      {row.label}
                    </th>
                    <td style={{ padding: "0.625rem 0.75rem" }}>{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>

        {/* ─── サイドバー ─── */}
        <aside
          className="gym-detail-sidebar"
          style={{
            width: "220px",
            flexShrink: 0,
            position: "sticky",
            top: "1rem",
          }}
        >
          {/* 料金 */}
          <div
            style={{
              border: "1px solid var(--color-gray-200)",
              borderRadius: "var(--radius-md)",
              padding: "1rem",
              marginBottom: "0.75rem",
              backgroundColor: "var(--color-white)",
            }}
          >
            <p style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", marginBottom: "0.25rem" }}>
              月額換算
            </p>
            <p style={{ fontSize: "1.375rem", fontWeight: 700, color: "var(--color-gray-900)", marginBottom: "0.625rem" }}>
              {gym.monthly_fee_min != null
                ? `¥${gym.monthly_fee_min.toLocaleString()}〜`
                : "要問合せ"}
            </p>

            {gym.has_trial && (
              <p style={{ fontSize: "0.8125rem", color: "var(--color-success)", fontWeight: 600, marginBottom: "0.75rem" }}>
                体験レッスンあり
                {trialPriceText ? `（${trialPriceText}）` : ""}
              </p>
            )}

            {gym.website_url && (
              <a
                href={gym.website_url}
                data-track="gym_website_click"
                data-track-gym={gym.slug}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary"
                style={{ width: "100%", marginBottom: "0.5rem", display: "flex" }}
              >
                公式サイトへ
              </a>
            )}

            {gym.google_maps_url && (
              <a
                href={gym.google_maps_url}
                data-track="gym_map_click"
                data-track-gym={gym.slug}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary"
                style={{ width: "100%", display: "flex" }}
              >
                地図で見る
              </a>
            )}
          </div>

          {/* 電話 */}
          {gym.phone && (
            <div
              style={{
                border: "1px solid var(--color-gray-200)",
                borderRadius: "var(--radius-md)",
                padding: "0.75rem 1rem",
                marginBottom: "0.75rem",
                backgroundColor: "var(--color-white)",
              }}
            >
              <p style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", marginBottom: "0.125rem" }}>
                電話番号
              </p>
              <a
                href={`tel:${gym.phone}`}
                data-track="gym_phone_click"
                data-track-gym={gym.slug}
                style={{ fontSize: "1.0625rem", fontWeight: 700, color: "var(--color-gray-900)", textDecoration: "none" }}
              >
                {gym.phone}
              </a>
            </div>
          )}

          {/* 情報修正・申請リンク */}
          <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
            <Link
              href={`/gyms/${gym.slug}/update-request/`}
              style={{ fontSize: "0.8125rem", color: "var(--color-gray-500)" }}
            >
              情報の修正を依頼する
            </Link>
            <Link
              href={`/gyms/${gym.slug}/claim/`}
              style={{ fontSize: "0.8125rem", color: "var(--color-gray-500)" }}
            >
              この店舗の管理者の方へ
            </Link>
            <Link
              href={`/gyms/${gym.slug}/delete-request/`}
              style={{ fontSize: "0.8125rem", color: "var(--color-gray-500)" }}
            >
              掲載の削除を依頼する
            </Link>
          </div>
        </aside>
      </div>

      {(linkedFeatures.length > 0 || linkedRankings.length > 0) && (
        <section style={{ marginTop: "2rem" }}>
          <h2 className="section-title">この店舗が掲載されている特集・ランキング</h2>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
            {linkedRankings.map((r: any) => (
              <Link key={r.slug} href={`/rankings/${r.slug}/`} className="badge badge-blue" style={{ fontSize: "0.8125rem", padding: "0.4375rem 0.875rem" }}>
                {r.title}（{r.rank}位）
              </Link>
            ))}
            {linkedFeatures.map((f: any) => (
              <Link key={f.slug} href={`/features/${f.slug}/`} className="badge badge-gray" style={{ fontSize: "0.8125rem", padding: "0.4375rem 0.875rem" }}>
                {f.title}
              </Link>
            ))}
          </div>
        </section>
      )}

      {similarGyms.length > 0 && (
        <section style={{ marginTop: "2.5rem" }} aria-labelledby="similar-gyms-heading">
          <h2 id="similar-gyms-heading" className="section-title">
            {gym.name}と条件の近いジム
          </h2>
          <p style={{ fontSize: "0.8125rem", color: "var(--color-gray-600)", margin: "0 0 0.75rem", lineHeight: 1.7 }}>
            {city?.name ?? pref?.name ?? "同じエリア"}に掲載中のジムから、ジムの種類・距離・特徴・月額が近い順に選んでいます。
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
            {similarGyms.map(({ gym: g, reasons, distanceLabel }) => (
              <div key={g.id}>
                {(distanceLabel || reasons.length > 0) && (
                  <p style={{ fontSize: "0.75rem", color: "var(--color-gray-600)", margin: "0 0 0.25rem" }}>
                    {distanceLabel && <>このジムから{distanceLabel}</>}
                    {distanceLabel && reasons.length > 0 && "　"}
                    {reasons.length > 0 && <>共通点: {reasons.join("・")}</>}
                  </p>
                )}
                <GymListItem gym={toGymSummary(g)} />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
