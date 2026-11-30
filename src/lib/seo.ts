// ルート layout の title.template ("%s | FitBase") がサイト名を自動付与するため、
// CMS で入力された seo_title の末尾にサイト名が含まれていると二重になる。
// 表示直前に末尾の「| FitBase」「- FitBase」等を取り除く。
const SITE_NAME_SUFFIX = /\s*[|｜\-－–—:：]\s*FitBase(\s*CMS)?\s*$/i;

export function withoutSiteName(title: string | null | undefined): string | null {
  if (!title) return null;
  const stripped = title.replace(SITE_NAME_SUFFIX, "").trim();
  return stripped || null;
}
