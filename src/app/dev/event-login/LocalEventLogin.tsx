"use client";
import { useState } from "react";
import { safeReturnTo } from "@/lib/authRedirect";
import { saveSupabaseSession,supabasePublishableKey,supabaseUrl } from "@/lib/supabase";

export function LocalEventLogin() {
  const [message,setMessage]=useState("");
  return <form className="mt-4 space-y-4" onSubmit={async e=>{
    e.preventDefault();
    const fields=new FormData(e.currentTarget);
    try {
      const gateway=new URL(supabaseUrl);
      if (!["127.0.0.1","localhost"].includes(gateway.hostname) || !["127.0.0.1","localhost"].includes(location.hostname)) throw new Error();
      const res=await fetch(new URL("/auth/v1/token?grant_type=password",gateway),{method:"POST",redirect:"error",
        headers:{apikey:supabasePublishableKey,"Content-Type":"application/json"},body:JSON.stringify({email:fields.get("email"),password:fields.get("password")})});
      const data=await res.json();
      if (!res.ok || !data.access_token || !data.user?.id) throw new Error();
      saveSupabaseSession({userId:data.user.id,accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:data.expires_at,tokenType:"bearer"});
      location.assign(safeReturnTo(new URLSearchParams(location.search).get("returnTo"), "/crypto/home"));
    } catch {setMessage("개발 계정과 로컬 연결을 확인해 주세요.");}
  }}>
    <label className="block">개발 이메일<input name="email" type="email" autoComplete="username" required className="block rounded border p-2"/></label>
    <label className="block">비밀번호<input name="password" type="password" autoComplete="current-password" required className="block rounded border p-2"/></label>
    <button className="rounded border px-4 py-2">로그인</button><p role="status">{message}</p>
  </form>;
}
