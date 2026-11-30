import styles from "./StaticPage.module.css";
import { Breadcrumb } from "@/components/layout/Breadcrumb";
import { formatJaDate, isoDate } from "@/lib/site";

// 運営者情報・掲載ポリシー・プライバシーポリシー・利用規約など、
// 文章中心の固定ページ用レイアウト。
export function StaticPage({
  title,
  lead,
  updatedAt,
  jsonLd,
  children,
}: {
  title: string;
  lead?: string;
  updatedAt?: string;
  jsonLd?: Record<string, unknown>;
  children: React.ReactNode;
}) {
  const updatedLabel = formatJaDate(updatedAt);
  return (
    <div className="container" style={{ paddingTop: "1rem", paddingBottom: "3rem", maxWidth: "800px" }}>
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />}
      <Breadcrumb items={[{ label: "トップ", href: "/" }, { label: title }]} />
      <h1 className="page-title" style={{ margin: "1rem 0 0.375rem" }}>
        {title}
      </h1>
      {updatedLabel && (
        <p style={{ fontSize: "0.75rem", color: "var(--color-gray-500)", marginBottom: "1rem" }}>
          最終更新日：<time dateTime={isoDate(updatedAt) ?? undefined}>{updatedLabel}</time>
        </p>
      )}
      {lead && (
        <p style={{ fontSize: "0.9375rem", color: "var(--color-gray-700)", lineHeight: 1.8, marginBottom: "1.5rem" }}>{lead}</p>
      )}
      <div className={styles.body}>{children}</div>
    </div>
  );
}
