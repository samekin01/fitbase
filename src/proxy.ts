import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// robots.txtのDisallowを無視して/searchを無限に巡回するボット対策。
// DB問い合わせ・画面生成の前段でブロックすることでコストを抑える。
const BLOCKED_BOT_UA = /bytespider|petalbot|mj12bot/i;

// Meta のクローラー（Meta AI の参照元収集・Facebook/Instagram のリンクプレビュー）は、
// 全面遮断すると Meta AI からの引用やシェア時のプレビューが出なくなるため、
// コストの原因だった検索結果ページと画像最適化エンドポイントだけ遮断する。
const META_BOT_UA = /meta-externalagent|meta-externalfetcher|facebookexternalhit/i;
const META_BOT_BLOCKED_PATHS = /^\/(search|_next\/image)(\/|$)/;

export async function proxy(request: NextRequest) {
  const userAgent = request.headers.get("user-agent") ?? "";
  const pathname = request.nextUrl.pathname;
  if (BLOCKED_BOT_UA.test(userAgent)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  if (META_BOT_UA.test(userAgent) && META_BOT_BLOCKED_PATHS.test(pathname)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  // 管理画面以外（公開ページ・画像最適化エンドポイント等）はボットチェックのみ行い、
  // Supabaseへの認証確認はせずそのまま通す（不要なコストをかけない）。
  const isAdminPath = pathname.startsWith("/admin");
  if (!isAdminPath) {
    return NextResponse.next();
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isAdminRoute =
    request.nextUrl.pathname.startsWith("/admin") &&
    !request.nextUrl.pathname.startsWith("/admin/login");

  const isLoginPage = request.nextUrl.pathname.replace(/\/$/, "") === "/admin/login";

  if (isAdminRoute && !user) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/login/";
    return NextResponse.redirect(url);
  }

  if (isLoginPage && user) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

export const config = {
  // 静的アセット（_next/static・favicon等）以外の全リクエストを対象にし、
  // ボットが/search以外のパス（/_next/imageなど）を直接叩くケースも防ぐ。
  matcher: ["/((?!_next/static|favicon.ico|icon.png|apple-icon.png).*)"],
};
