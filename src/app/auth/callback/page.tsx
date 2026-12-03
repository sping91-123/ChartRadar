"use client";
// Supabase OAuth 콜백에서 세션을 저장하고 원래 화면으로 돌려보낸다.
import { useEffect, useState } from "react";
import Link from "next/link";
import { CircleAlert, Loader2 } from "lucide-react";
import { parseSessionFromHash, saveSupabaseSession } from "@/lib/supabase";
import { normalizeReturnTo } from "@/lib/authRedirect";

const authReturnToStorageKey = "chartRadar.auth.returnTo";
const skipSplashAfterAuthKey = "chartRadar.skipSplashAfterAuth.v1";

export default function AuthCallbackPage() {
  const [retryHref, setRetryHref] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const storedReturnTo = window.sessionStorage.getItem(authReturnToStorageKey);
    const returnTo = normalizeReturnTo(params.get("returnTo")) ?? normalizeReturnTo(storedReturnTo) ?? "/crypto";
    const session = parseSessionFromHash(window.location.hash);

    if (!session) {
      setRetryHref("/login?" + new URLSearchParams({ returnTo }));
      return;
    }

    saveSupabaseSession(session);
    window.sessionStorage.removeItem(authReturnToStorageKey);
    window.sessionStorage.setItem(skipSplashAfterAuthKey, "true");
    window.location.replace(returnTo);
  }, []);

  return (
    <main className="grid min-h-screen place-items-center px-4">
      <section className="w-full max-w-md border-y border-surface-line py-5 text-center">
        <div className="mx-auto grid h-12 w-12 place-items-center text-accent-blue">
          {retryHref ? <CircleAlert size={24} aria-hidden /> : <Loader2 className="animate-spin" size={24} aria-hidden />}
        </div>
        <h1 className="mt-5 text-xl font-black text-white">차트 레이더 로그인</h1>
        <p className="mt-2 text-sm leading-6 text-slate-400" role="status">
          {retryHref ? "로그인 정보를 확인하지 못했습니다. 다시 로그인해 주세요." : "로그인 정보를 확인하고 있습니다."}
        </p>
        {retryHref && (
          <Link
            href={retryHref}
            className="mt-5 inline-flex min-h-11 items-center justify-center rounded-md border border-surface-line bg-surface-cardSoft px-4 text-sm font-bold text-slate-200"
          >
            로그인으로 돌아가기
          </Link>
        )}
      </section>
    </main>
  );
}
