import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { haversineMeters } from "@/lib/geo";
import { GYM_TYPE_LABEL } from "@/lib/gym-type";

/** ジム詳細の「条件の近いジム」: 同じ市区町村（市区町村が無いジムは県）から、種類・特徴・料金・距離が近い順に選ぶ */

export type PoolGym = {
  id: string;
  latitude: number | null;
  longitude: number | null;
  gym_type: string | null;
  monthly_fee_min: number | null;
  has_trial: boolean | null;
  is_female_friendly: boolean | null;
  has_private_room: boolean | null;
  has_nutrition_support: boolean | null;
  supports_contest: boolean | null;
};

const POOL_SELECT =
  "id, latitude, longitude, gym_type, monthly_fee_min, has_trial, is_female_friendly, has_private_room, has_nutrition_support, supports_contest";

/** 共通点として数える特徴（比べる側のジムが持っているものだけ数える） */
const SHARED_FEATURES: { key: keyof PoolGym; label: string }[] = [
  { key: "has_private_room", label: "完全個室" },
  { key: "is_female_friendly", label: "女性向け" },
  { key: "has_nutrition_support", label: "食事指導あり" },
  { key: "supports_contest", label: "コンテスト対応" },
  { key: "has_trial", label: "体験あり" },
];

/** 月額がこの比率以内なら「月額が近い」とする */
const PRICE_NEAR_RATIO = 0.2;

async function fetchPool(column: "city_id" | "prefecture_id", id: string): Promise<PoolGym[]> {
  const supabase = createAdminClient();
  return fetchAllRows<PoolGym>((from, to) =>
    supabase.from("gyms").select(POOL_SELECT).eq("status", "published").eq(column, id).order("id").range(from, to) as any,
  );
}

const getPool = unstable_cache(fetchPool, ["similar-gyms-pool-v1"], { revalidate: 3600 });

/** distanceLabel: このジムからの直線距離（例: 約800m） */
export type SimilarGym = { id: string; distanceLabel: string | null; reasons: string[] };

function formatDistance(m: number): string {
  return m < 1000 ? `約${Math.max(100, Math.round(m / 100) * 100)}m` : `約${(m / 1000).toFixed(1)}km`;
}

export function rankSimilarGyms(base: PoolGym, pool: PoolGym[], limit: number): SimilarGym[] {
  const scored = pool
    .filter((g) => g.id !== base.id)
    .map((g) => {
      const reasons: string[] = [];
      let score = 0;

      const sameType = !!base.gym_type && base.gym_type === g.gym_type;
      if (sameType) {
        score += 3;
        if (base.gym_type !== "other") reasons.push(`同じ${GYM_TYPE_LABEL[base.gym_type!] ?? "種類"}`);
      }

      const distance =
        base.latitude != null && base.longitude != null && g.latitude != null && g.longitude != null
          ? haversineMeters(base.latitude, base.longitude, g.latitude, g.longitude)
          : null;
      if (distance != null) {
        if (distance <= 1000) score += 2;
        else if (distance <= 3000) score += 1;
        else if (distance > 10000) score -= 3; // 県単位で選ぶときに遠いジムが上に来ないようにする
      }

      for (const f of SHARED_FEATURES) {
        if (base[f.key] === true && g[f.key] === true) {
          score += 1;
          reasons.push(f.label);
        }
      }

      if (base.monthly_fee_min != null && g.monthly_fee_min != null && base.monthly_fee_min > 0) {
        if (Math.abs(g.monthly_fee_min - base.monthly_fee_min) / base.monthly_fee_min <= PRICE_NEAR_RATIO) {
          score += 1.5;
          reasons.push("月額が近い");
        }
      }

      return {
        id: g.id,
        reasons,
        score,
        distanceLabel: distance != null ? formatDistance(distance) : null,
        distance: distance ?? Number.POSITIVE_INFINITY,
      };
    });

  scored.sort((a, b) => b.score - a.score || a.distance - b.distance);
  return scored.slice(0, limit).map(({ id, distanceLabel, reasons }) => ({ id, distanceLabel, reasons }));
}

export async function getSimilarGyms(
  base: PoolGym & { city_id: string | null; prefecture_id: string | null },
  limit = 6,
): Promise<SimilarGym[]> {
  const pool = base.city_id
    ? await getPool("city_id", base.city_id)
    : base.prefecture_id
      ? await getPool("prefecture_id", base.prefecture_id)
      : [];
  return rankSimilarGyms(base, pool, limit);
}
