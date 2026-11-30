import { createAdminClient } from "@/lib/supabase/admin";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";
import { wardsOf } from "@/lib/wards";
import { getStationPages } from "@/lib/station-pages";

// AI アシスタント向けのサイト概要（llms.txt 形式: https://llmstxt.org/ ）。
// 主要ページへの道しるべとして、エリアごとの掲載件数とともに出力する。
export const revalidate = 86400;

export async function GET() {
  const supabase = createAdminClient();
  const [{ count: total }, { data: prefs }, { data: cities }, { data: rankings }, { data: features }, { data: articles }] =
    await Promise.all([
      supabase.from("gyms").select("id", { count: "exact", head: true }).eq("status", "published"),
      supabase.from("prefectures").select("id, name, slug").order("sort_order"),
      supabase
        .from("cities")
        .select("name, slug, prefecture_id, gyms(count)")
        .eq("gyms.status", "published")
        .order("sort_order"),
      supabase.from("rankings").select("title, slug").eq("status", "published").order("created_at", { ascending: false }).limit(30),
      supabase.from("features").select("title, slug").eq("status", "published").order("sort_order").limit(30),
      supabase.from("articles").select("title, slug").eq("status", "published").order("published_at", { ascending: false }).limit(30),
    ]);

  const lines: string[] = [
    `# ${SITE_NAME}`,
    "",
    `> ${SITE_DESCRIPTION}現在${(total ?? 0).toLocaleString()}件のパーソナルジムを掲載。各ジムの料金（月額・コース総額の最安値）、体験の有無、女性向け・完全個室・食事指導・コンテスト対応などの特徴、所在地と最寄駅を同じ項目で整理しています。料金は公式サイトの料金表から取得して記載と照合したもので、エリアページにはそれをもとに算出した料金相場（月額・短期コース総額・体験料金の中央値）も掲載しています。`,
    "",
    "## サイトについて",
    "",
    `- [FitBaseについて](${SITE_URL}/about/): サイトの目的、県別の掲載件数、運営会社`,
    `- [掲載ポリシー](${SITE_URL}/policy/): 掲載基準、情報の取得・確認方法、料金・評価の表示ルール、ランキングの考え方`,
    "",
    "## データ",
    "",
    `- [東海4県のパーソナルジム料金相場](${SITE_URL}/price/): 月額・短期コース総額・1回料金・体験料金の中央値と範囲を、東海4県・県別・市区町村別に集計（掲載データから毎時更新）`,
    "",
    "## エリア別のパーソナルジム一覧",
    "",
  ];

  for (const p of prefs ?? []) {
    lines.push(`- [${p.name}のパーソナルジム一覧](${SITE_URL}/${p.slug}/)`);
    for (const c of (cities ?? []).filter((c: any) => c.prefecture_id === p.id)) {
      const n = (c as any).gyms?.[0]?.count ?? 0;
      if (n === 0) continue;
      lines.push(`  - [${c.name}のパーソナルジム一覧](${SITE_URL}/${p.slug}/${c.slug}/): ${n}件`);
      for (const w of wardsOf(c.slug)) lines.push(`    - [${c.name}${w.name}のパーソナルジム一覧](${SITE_URL}/${p.slug}/${c.slug}/${w.slug}/)`);
    }
  }

  const stations = await getStationPages();
  if (stations.length) {
    lines.push("", "## 駅周辺のパーソナルジム一覧", "", `- [駅から探す（東海4県）](${SITE_URL}/station/): 駅から800m以内にジムが5件以上ある${stations.length}駅`);
    for (const s of stations) lines.push(`  - [${s.label}周辺のパーソナルジム一覧](${SITE_URL}/station/${s.slug}/): ${s.gyms.length}件`);
  }

  const section = (title: string, base: string, rows: { title: string; slug: string }[] | null) => {
    if (!rows?.length) return;
    lines.push("", `## ${title}`, "");
    for (const r of rows) lines.push(`- [${r.title}](${SITE_URL}/${base}/${r.slug}/)`);
  };
  section("ランキング", "rankings", rankings);
  section("特集", "features", features);
  section("コラム", "articles", articles);

  return new Response(lines.join("\n") + "\n", {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
