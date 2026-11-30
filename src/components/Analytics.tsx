"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Script from "next/script";
import { ClickTracker } from "@/components/ClickTracker";

// 運営者自身のアクセスを計測から外すための印。管理画面を一度開いたブラウザに付く。
// 解除したいときは、そのブラウザで ?fitbase_internal=0 を付けて公開ページを開く。
const INTERNAL_KEY = "fitbase_internal";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    clarity?: (...args: unknown[]) => void;
  }
}

type Props = { gaMeasurementId?: string; clarityProjectId?: string };

export function Analytics({ gaMeasurementId, clarityProjectId }: Props) {
  const pathname = usePathname() ?? "/";
  const isAdmin = pathname.startsWith("/admin");
  const [internal, setInternal] = useState<boolean | null>(null);

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get(INTERNAL_KEY);
    if (param === "0") localStorage.removeItem(INTERNAL_KEY);
    if (isAdmin) localStorage.setItem(INTERNAL_KEY, "1");
    setInternal(localStorage.getItem(INTERNAL_KEY) === "1");
  }, [isAdmin]);

  // 公開ページで GA を読み込んだあとに管理画面へ移動した場合も、以後の送信を止める
  useEffect(() => {
    if (!isAdmin) return;
    if (gaMeasurementId) (window as unknown as Record<string, boolean>)[`ga-disable-${gaMeasurementId}`] = true;
    window.clarity?.("stop");
  }, [isAdmin, gaMeasurementId]);

  // data-track="イベント名" が付いたリンクのクリックを GA4 のイベントとして送る
  useEffect(() => {
    if (internal !== false) return;
    function onClick(e: MouseEvent) {
      const el = (e.target as Element | null)?.closest<HTMLElement>("[data-track]");
      if (!el || !window.gtag) return;
      window.gtag("event", el.dataset.track, {
        gym_slug: el.dataset.trackGym,
        link_url: el.getAttribute("href") ?? undefined,
        page_path: window.location.pathname,
        transport_type: "beacon",
      });
    }
    document.addEventListener("click", onClick, { capture: true, passive: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, [internal]);

  if (internal !== false || isAdmin) return null;

  return (
    <>
      <ClickTracker />
      {gaMeasurementId && (
        <>
          <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaMeasurementId}`} strategy="afterInteractive" />
          <Script id="ga4-init" strategy="afterInteractive">
            {`
              window.dataLayer = window.dataLayer || [];
              function gtag(){dataLayer.push(arguments);}
              window.gtag = gtag;
              gtag('js', new Date());
              gtag('config', '${gaMeasurementId}');
            `}
          </Script>
        </>
      )}
      {clarityProjectId && (
        <Script id="clarity-init" strategy="afterInteractive">
          {`
            (function(c,l,a,r,i,t,y){
                c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
                t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
                y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
            })(window, document, "clarity", "script", "${clarityProjectId}");
          `}
        </Script>
      )}
    </>
  );
}
