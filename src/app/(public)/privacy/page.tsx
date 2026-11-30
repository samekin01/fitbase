import Link from "next/link";
import type { Metadata } from "next";
import { StaticPage } from "@/components/content/StaticPage";
import { OPERATOR, SITE_NAME } from "@/lib/site";

export const metadata: Metadata = {
  title: "プライバシーポリシー",
  description: "FitBaseにおける個人情報の取り扱い、アクセス解析ツールとCookieの利用についての方針です。",
  alternates: { canonical: "/privacy/" },
};

const UPDATED_AT = "2026-11-30";
const operatorName = OPERATOR.legalName ?? OPERATOR.name;

export default function PrivacyPage() {
  return (
    <StaticPage
      title="プライバシーポリシー"
      updatedAt={UPDATED_AT}
      lead={`${operatorName}（以下「運営者」）は、${SITE_NAME}（以下「本サイト」）における利用者の個人情報を、以下の方針にもとづいて取り扱います。`}
    >
      <h2>1. 取得する情報</h2>
      <h3>フォームから送信いただく情報</h3>
      <p>
        お問い合わせ、情報の修正依頼、掲載の削除依頼、掲載者管理申請の各フォームから、
        お名前、メールアドレス、電話番号、会社名・店舗名、役職、お問い合わせ内容など、フォームに入力された情報を取得します。
      </p>
      <h3>本サイトの利用に伴い自動で取得する情報</h3>
      <ul>
        <li>閲覧したページ、参照元、利用環境（ブラウザ・端末の種類、画面サイズ等）、おおよその地域などのアクセス情報</li>
        <li>ページ内でクリックされた位置（サイト改善のための集計に利用し、個人を特定する目的では利用しません）</li>
        <li>Cookie およびこれに類する技術による識別子</li>
      </ul>

      <h2>2. 利用目的</h2>
      <ul>
        <li>お問い合わせ・各種ご依頼への対応、ご連絡のため</li>
        <li>掲載情報の修正・削除、掲載者管理申請の審査のため</li>
        <li>本サイトの利用状況の分析、改善、新機能の検討のため</li>
        <li>不正な送信やスパムの防止など、本サイトの安全な運営のため</li>
      </ul>

      <h2>3. 利用している外部サービス</h2>
      <p>本サイトでは、以下の外部サービスを利用しています。各サービスによる情報の取り扱いは、各社のプライバシーポリシーをご確認ください。</p>
      <ul>
        <li>Google アナリティクス（Google LLC）：アクセス解析</li>
        <li>Microsoft Clarity（Microsoft Corporation）：ページ内での操作の解析</li>
        <li>Cloudflare Turnstile（Cloudflare, Inc.）：フォームのスパム防止</li>
        <li>Supabase（Supabase, Inc.）：データの保管</li>
        <li>Vercel（Vercel Inc.）：サイトの配信</li>
        <li>Resend（Resend, Inc.）：通知メールの送信</li>
      </ul>
      <p>
        これらの事業者の多くは米国に所在し、取得した情報が国外のサーバーで保管・処理される場合があります。
        Cookie はブラウザの設定で無効にできますが、その場合は本サイトの一部の機能が利用できないことがあります。
      </p>

      <h2>4. 第三者への提供</h2>
      <p>
        運営者は、法令にもとづく場合を除き、ご本人の同意なく個人情報を第三者に提供しません。
        ただし、利用目的の達成に必要な範囲で、前項の事業者に情報の取り扱いを委託することがあります。
      </p>

      <h2>5. 安全管理</h2>
      <p>運営者は、取得した個人情報への不正アクセス、漏えい、滅失を防ぐため、アクセス権限の管理など必要な措置を講じます。</p>

      <h2>6. 開示・訂正・削除のご請求</h2>
      <p>
        ご本人から個人情報の開示、訂正、利用停止、削除のご請求があった場合は、ご本人であることを確認したうえで、法令にもとづき対応します。
        ご請求は<Link href="/contact/">お問い合わせフォーム</Link>からご連絡ください。
      </p>

      <h2>7. 改定</h2>
      <p>本ポリシーは、法令の改正やサービス内容の変更に応じて改定することがあります。改定後の内容は本ページに掲載した時点から効力を生じます。</p>

      <h2>8. お問い合わせ窓口</h2>
      <p>
        {operatorName}
        {OPERATOR.address ? `（${OPERATOR.address}）` : ""}
        <br />
        <Link href="/contact/">お問い合わせフォーム</Link>
      </p>
    </StaticPage>
  );
}
