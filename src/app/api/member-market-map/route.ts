import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
const venues = new Set(["access","all","binance","bybit","gate","okx","hyperliquid","bitget","mexc"]);
const options = { "Cache-Control":"private, no-store", Vary:"Authorization" };
const reply = (body:unknown,status:number) => NextResponse.json(body,{status,headers:options});

export async function GET(request:Request) {
  const auth=request.headers.get("authorization");
  if (!auth || !/^Bearer [^\s]+$/i.test(auth)) return reply({error:"로그인이 필요해요."},401);
  const params=new URL(request.url).searchParams;
  const asset=params.get("asset"), venue=params.get("venue");
  if (!asset || !["BTC","ETH"].includes(asset) || !venue || !venues.has(venue) || params.size!==2)
    return reply({error:"지원하지 않는 청산맵이에요."},400);
  try {
    const upstream=await fetch(new URL("/rest/v1/rpc/chart_radar_member_map",supabaseUrl),{
      method:"POST", headers:{apikey:supabasePublishableKey,Authorization:auth,"Content-Type":"application/json"},
      body:JSON.stringify({p_asset:asset,p_venue:venue}),redirect:"error",cache:"no-store",
      signal:AbortSignal.any([request.signal,AbortSignal.timeout(8500)])
    });
    if (upstream.status===401) return reply({error:"로그인을 다시 확인해 주세요."},401);
    if (!upstream.ok) return reply({error:"청산맵 서버 연결을 확인하고 있어요."},503);
    const result=await upstream.json();
    if (result.status==="forbidden") return reply({error:"이 계정의 청산맵 이용 권한을 확인해 주세요."},403);
    if (venue==="access" && result.status==="allowed") return reply({allowed:true},200);
    if (result.status==="ok" && result.data?.asset===asset &&
      (venue==="all" ? !result.data.venue : result.data.venue===venue)) return reply(result.data,200);
    return reply({error:"이 거래소의 최신 청산맵을 기다리고 있어요."},503);
  } catch {return reply({error:"청산맵 서버에 연결할 수 없어요."},503);}
}
