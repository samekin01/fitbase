import Image from "next/image";
import Link from "next/link";
import { getStationPageSlugs } from "@/lib/station-pages";
import {
  MapPinIcon,
  StarIcon,
  CheckCircleIcon,
  UsersIcon,
  LockClosedIcon,
  ClipboardListIcon,
  TrophyIcon,
  ChevronRightIcon,
  TrainIcon,
} from "@/components/ui/Icons";
import { GYM_TYPE_LABEL } from "@/lib/gym-type";

export type GymSummary = {
  slug: string;
  name: string;
  address: string | null;
  area_name: string | null;
  monthly_fee_min: number | null;
  total_price_min: number | null;
  gym_type?: string | null;
  has_trial: boolean;
  /** 体験料金。0 は無料体験、null は不明 */
  trial_fee?: number | null;
  is_female_friendly: boolean;
  has_private_room: boolean;
  has_nutrition_support: boolean;
  supports_contest: boolean;
  google_rating: number | null;
  google_review_count: number | null;
  image_url?: string | null;
  nearest_station?: { name: string; slug?: string; walkMinutes: number } | null;
};

type Props = {
  gym: GymSummary;
  /** 駅ページなどで、最寄駅の代わりに表示するアクセス（例: 「栄駅から約350m（徒歩約6分）」） */
  access?: string;
  /** ランキングなど、すぐ上の見出しにジム名を出しているときはカード内のジム名を省く */
  hideName?: boolean;
};

export async function GymListItem({ gym, access, hideName }: Props) {
  // 最寄駅に駅ページがあればリンクする
  const stationSlug = gym.nearest_station?.slug;
  const stationHref = !access && stationSlug && (await getStationPageSlugs()).has(stationSlug) ? `/station/${stationSlug}/` : null;
  const href = `/gyms/${gym.slug}/`;
  const locationText = [gym.area_name, gym.address].filter(Boolean).join("  /  ");

  // 「無料」は料金データで体験料金 0 円と確認できたときだけ。has_trial は体験レッスンの有無で、無料かどうかは表さない
  const trialLabel =
    gym.trial_fee === 0 ? "無料体験あり" : gym.has_trial || (gym.trial_fee ?? 0) > 0 ? "体験あり" : null;

  const featureTags: { icon: React.ReactNode; label: string }[] = [];
  if (gym.is_female_friendly)
    featureTags.push({ icon: <UsersIcon size={12} />, label: "女性向け" });
  if (gym.has_private_room)
    featureTags.push({ icon: <LockClosedIcon size={12} />, label: "完全個室" });
  if (gym.has_nutrition_support)
    featureTags.push({ icon: <ClipboardListIcon size={12} />, label: "食事指導" });
  if (gym.supports_contest)
    featureTags.push({ icon: <TrophyIcon size={12} />, label: "コンテスト対応" });

  return (
    <article className="gym-list-item">
      {/* ─── サムネイル ─── */}
      <Link href={href} className="gym-list-item__image-wrap" tabIndex={-1} aria-hidden="true">
        {gym.image_url ? (
          <Image
            src={gym.image_url}
            alt={gym.name}
            width={180}
            height={128}
            unoptimized
            className="gym-list-item__image"
          />
        ) : (
          <div className="gym-list-item__no-image">
            <span>写真なし</span>
          </div>
        )}
      </Link>

      {/* ─── 本文 ─── */}
      <div className="gym-list-item__body">
        {/* ジム名 + 評価 */}
        <div className="gym-list-item__header">
          {!hideName && (
            <Link href={href} className="gym-list-item__name">
              {gym.name}
            </Link>
          )}

          {gym.google_rating != null && (
            <div className="gym-list-item__rating">
              <StarIcon
                size={13}
                style={{ color: "var(--color-rating)", flexShrink: 0 }}
              />
              <span className="gym-list-item__rating-score">
                {gym.google_rating.toFixed(1)}
              </span>
              {gym.google_review_count != null && (
                <span className="gym-list-item__rating-count">
                  ({gym.google_review_count.toLocaleString()}件)
                </span>
              )}
            </div>
          )}
        </div>

        {/* 住所（種類ラベル付き） */}
        {locationText && (
          <div className="gym-list-item__location">
            {gym.gym_type && GYM_TYPE_LABEL[gym.gym_type] && (
              <span
                style={{
                  fontSize: "0.6875rem",
                  lineHeight: 1.4,
                  padding: "0 0.3125rem",
                  border: "1px solid var(--color-gray-300, #D1D5DB)",
                  color: "var(--color-gray-700)",
                  flexShrink: 0,
                  whiteSpace: "nowrap",
                }}
              >
                {GYM_TYPE_LABEL[gym.gym_type]}
              </span>
            )}
            <MapPinIcon
              size={13}
              style={{ color: "var(--color-gray-400)", flexShrink: 0 }}
            />
            <span>{locationText}</span>
          </div>
        )}

        {/* 最寄駅 */}
        {(access || gym.nearest_station) && (
          <div className="gym-list-item__location">
            <TrainIcon
              size={13}
              style={{ color: "var(--color-gray-400)", flexShrink: 0 }}
            />
            {access ? (
              <span>{access}</span>
            ) : (
              <span>
                {stationHref ? (
                  <Link href={stationHref} style={{ color: "#1558D6" }}>
                    {gym.nearest_station!.name}駅
                  </Link>
                ) : (
                  `${gym.nearest_station!.name}駅`
                )}{" "}
                徒歩約{gym.nearest_station!.walkMinutes}分
              </span>
            )}
          </div>
        )}

        {/* 料金 + 体験 */}
        <div className="gym-list-item__price-row">
          <div className="gym-list-item__price">
            <span className="gym-list-item__price-label">月額</span>
            {gym.monthly_fee_min != null ? (
              <>
                <span className="gym-list-item__price-amount">
                  ¥{gym.monthly_fee_min.toLocaleString()}
                </span>
                <span className="gym-list-item__price-suffix">〜</span>
              </>
            ) : (
              <span
                style={{
                  fontSize: "1rem",
                  fontWeight: 600,
                  color: "var(--color-gray-500)",
                }}
              >
                要問合せ
              </span>
            )}
          </div>

          {trialLabel && (
            <span className="gym-list-item__trial">
              <CheckCircleIcon size={12} />
              {trialLabel}
            </span>
          )}
        </div>

        {/* 特徴タグ */}
        {featureTags.length > 0 && (
          <div className="gym-list-item__tags">
            {featureTags.map(({ icon, label }) => (
              <span key={label} className="gym-list-item__tag">
                {icon}
                <span style={{ marginLeft: "0.25rem" }}>{label}</span>
              </span>
            ))}
          </div>
        )}

        {/* 詳細リンク */}
        <div className="gym-list-item__footer">
          <Link href={href} className="gym-list-item__cta">
            詳細を見る
            <ChevronRightIcon size={14} />
          </Link>
        </div>
      </div>
    </article>
  );
}
