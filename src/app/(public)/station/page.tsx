import Link from "next/link";
import type { Metadata } from "next";
import { StaticPage } from "@/components/content/StaticPage";
import styles from "@/components/content/StaticPage.module.css";
import { STATION_MIN_GYMS, STATION_RADIUS, getStationPages, metersLabel, type StationPage } from "@/lib/station-pages";
import { metersToWalkMinutes } from "@/lib/geo";
import { SITE_URL, WEBSITE_ID } from "@/lib/site";

// 駅ページの入口。県 → 市区町村 → 駅の順に並べる。
export const revalidate = 3600;

const TITLE = "駅から探す パーソナルジム（東海4県）";

export async function generateMetadata(): Promise<Metadata> {
  const pages = await getStationPages();
  return {
    title: TITLE,
    description: `愛知・岐阜・三重・静岡の${pages.length}駅について、駅周辺（${metersLabel(STATION_RADIUS)}以内）のパーソナルジムを駅から近い順に一覧できます。`,
    alternates: { canonical: "/station/" },
  };
}

export default async function StationIndexPage() {
  const pages = await getStationPages();
  const prefs: { slug: string; name: string; cities: { slug: string; name: string; stations: StationPage[] }[] }[] = [];
  for (const p of pages) {
    let pref = prefs.find((x) => x.slug === p.prefSlug);
    if (!pref) prefs.push((pref = { slug: p.prefSlug, name: p.prefName, cities: [] }));
    let city = pref.cities.find((c) => c.slug === p.citySlug);
    if (!city) pref.cities.push((city = { slug: p.citySlug, name: p.cityName, stations: [] }));
    city.stations.push(p);
  }

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": `${SITE_URL}/station/`,
    url: `${SITE_URL}/station/`,
    name: TITLE,
    isPartOf: { "@id": WEBSITE_ID },
  };

  return (
    <StaticPage
      title={TITLE}
      lead={`駅から${metersLabel(STATION_RADIUS)}（徒歩約${metersToWalkMinutes(STATION_RADIUS)}分）以内にパーソナルジムが${STATION_MIN_GYMS}件以上ある${pages.length}駅を、県・市区町村ごとに並べています。かっこ内は駅周辺のジムの件数です。`}
      jsonLd={jsonLd}
    >
      {prefs.map((pref) => (
        <section key={pref.slug}>
          <h2>{pref.name}</h2>
          <table className={styles.data}>
            <tbody>
              {pref.cities.map((c) => (
                <tr key={c.slug}>
                  <th style={{ width: "8.5rem", verticalAlign: "top" }}>
                    <Link href={`/${pref.slug}/${c.slug}/`}>{c.name}</Link>
                  </th>
                  <td>
                    <span style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem 1rem" }}>
                      {c.stations.map((s) => (
                        <Link key={s.slug} href={`/station/${s.slug}/`} style={{ whiteSpace: "nowrap" }}>
                          {s.label}
                          <span className={styles.sub} style={{ display: "inline", marginLeft: "0.125rem" }}>
                            ({s.gyms.length})
                          </span>
                        </Link>
                      ))}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </StaticPage>
  );
}
