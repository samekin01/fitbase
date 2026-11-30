// ジムの座標から最寄駅（駅マスタの直線距離で最も近い駅）を割り当てる
//
//   node scripts/stations/assign.mjs            確認のみ（書き込まない）
//   node scripts/stations/assign.mjs --commit   書き込む
//
// 最寄駅まで MAX_METERS を超えるジムは割り当てない（既存の割り当ても外す）。
// 「徒歩30分」のような表示は役に立たないため。

import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

const MAX_METERS = 1500;
const COMMIT = process.argv.includes("--commit");

for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function all(table, select) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(select).order("id").range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const r = (x) => (x * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const gyms = await all("gyms", "id, name, status, latitude, longitude, nearest_station_id");
// 駅データ（ekidata）から取り込んだ駅（slug が sta-<駅コード>）だけを使う。
// それ以外は初期データの仮の駅（旧駅名や市の中心付近の座標）で、実在の駅の位置と合わないため。
const stations = (await all("stations", "id, name, slug, latitude, longitude")).filter(
  (s) => s.slug.startsWith("sta-") && s.latitude != null && s.longitude != null,
);

const tally = { set: 0, changed: 0, unchanged: 0, cleared: 0, tooFar: 0, noCoords: 0 };
const updates = [];
for (const g of gyms) {
  if (g.latitude == null || g.longitude == null) {
    tally.noCoords++;
    continue;
  }
  let best = null;
  for (const s of stations) {
    const d = haversine(g.latitude, g.longitude, s.latitude, s.longitude);
    if (!best || d < best.d) best = { id: s.id, d };
  }
  const next = best && best.d <= MAX_METERS ? best.id : null;
  if (!next) tally.tooFar++;
  if (next === g.nearest_station_id) {
    tally.unchanged++;
    continue;
  }
  if (next && !g.nearest_station_id) tally.set++;
  else if (next) tally.changed++;
  else tally.cleared++;
  updates.push({ id: g.id, nearest_station_id: next });
}

console.log(
  `ジム ${gyms.length} 件: 新しく割り当て ${tally.set}、駅が変わる ${tally.changed}、割り当てを外す ${tally.cleared}、変更なし ${tally.unchanged}` +
    `（${MAX_METERS}m 以内に駅なし ${tally.tooFar}、座標なし ${tally.noCoords}）`,
);

if (COMMIT) {
  // 同じ駅に割り当てるジムをまとめて更新する
  const byStation = new Map();
  for (const u of updates) {
    const k = u.nearest_station_id ?? "null";
    byStation.set(k, [...(byStation.get(k) ?? []), u.id]);
  }
  let done = 0;
  for (const [k, ids] of byStation) {
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const { error } = await supabase
        .from("gyms")
        .update({ nearest_station_id: k === "null" ? null : k })
        .in("id", chunk);
      if (error) throw error;
      done += chunk.length;
    }
  }
  console.log(`書き込み完了: ${done} 件`);
} else {
  console.log("確認のみ（--commit で書き込み）");
}
