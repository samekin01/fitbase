// パーソナルトレーニングの月額料金（最安）
//
// gyms.monthly_fee_min は月額プラン全体の最安値で、グループレッスン・セルフ利用・フリーエリア・
// こども教室などの料金も混ざる。ランキングはパーソナルの月額で順位を決めているので、
// カードや比較表も同じ基準の値を出す。

/** パーソナルトレーニングではない月額プランの名前 */
export const NON_PERSONAL_PLAN =
  /グループ|集団|フリー|24時間|オンライン|リモート|こども|子ども|キッズ|ジュニア|セミパーソナル|セミプライベート|スクール|ヨガ|ドロップイン|ストレッチ|整体|マッサージ|ゴルフ|キックボクササイズ|セルフ|自主トレ|レンタル|使い放題/;

export type MonthlyPlan = {
  gym_id: string;
  name: string;
  price: number;
  sessions: number | null;
  plan_type: string | null;
};

/** ジムごとのパーソナル月額の最安値。対象プランが無いジムは入らない */
export function personalMonthlyMinByGym(plans: MonthlyPlan[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of plans) {
    if (p.plan_type !== "monthly" || !p.sessions || p.sessions < 1 || !(p.price > 0)) continue;
    if (NON_PERSONAL_PLAN.test(p.name)) continue;
    const cur = out.get(p.gym_id);
    if (cur == null || p.price < cur) out.set(p.gym_id, p.price);
  }
  return out;
}
