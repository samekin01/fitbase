import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://fitbase.jp";
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // ジムごとの申請フォーム（noindex）は Google の少ない巡回枠を使ってしまうため巡回対象から外す
        disallow: ["/admin/", "/search", "/gyms/*/update-request", "/gyms/*/delete-request", "/gyms/*/claim"],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
