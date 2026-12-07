"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { withSupabaseAuth } from "@/lib/authFetch";
import { supabaseAuthRefreshEvent } from "@/lib/supabase";

const endpoint="/api/member-market-map";
const accessUrl=endpoint+"?asset=BTC&venue=access";
async function authorized(url:string,init:RequestInit={}) {
  return fetch(url,await withSupabaseAuth({...init,cache:"no-store"}));
}
export function MemberMapMenuLink() {
  const [enabled,setEnabled]=useState(false);
  useEffect(()=>{
    const signal=new AbortController();
    const check=()=>{void authorized(accessUrl,{signal:signal.signal}).then(r=>{if(!signal.signal.aborted)setEnabled(r.ok);}).catch(()=>{if(!signal.signal.aborted)setEnabled(false);});};
    check();window.addEventListener(supabaseAuthRefreshEvent,check);
    return ()=>{signal.abort();window.removeEventListener(supabaseAuthRefreshEvent,check);};
  },[]);
  return enabled ? <Link href="/member-market-map" className="block py-3 text-sm font-black text-ui-text">거래소별 청산맵<span className="mt-1 block text-xs font-semibold text-ui-muted">BTC · ETH</span></Link> : null;
}
export function MemberMarketMap() {
  const container=useRef<HTMLDivElement>(null);
  const [fromChart,setFromChart]=useState(false);
  const [message,setMessage]=useState("청산맵 이용 권한을 확인하고 있어요.");
  useEffect(()=>{
    const el=container.current;
    if(!el)return;
    const params=new URLSearchParams(window.location.search);
    const initialAsset=params.get("asset")==="ETH"?"ETH":"BTC";
    const choice=params.get("venue")??"binance";
    const initialVenue=["all","binance","bybit","gate","okx","hyperliquid","bitget","mexc"].includes(choice)?choice:"binance";
    setFromChart(params.get("from")==="chart");
    const controller=new AbortController();
    let generation=0, view:{dispose:()=>void}|undefined;
    async function open(){
      const run=++generation;
      view?.dispose(); view=undefined; el!.replaceChildren();
      const current=()=>!controller.signal.aborted && generation===run;
      try{
        const access=await authorized(accessUrl,{signal:controller.signal});
        if(!current())return;
        if(!access.ok){setMessage((await access.json()).error??"회원 권한을 확인해 주세요.");return;}
        const modulePath="/member-map-assets/map.mjs";
        const {createHeatmapView}=await import(/* webpackIgnore: true */ modulePath);
        if(!current())return;
        const fetchMap = async (input:string,init:RequestInit={}) => {
          const source=new URL(input,window.location.origin);
          const asset=source.searchParams.get("asset")??"", op=source.pathname.split("/").pop();
          if(op==="status")return authorized(accessUrl,init).then(r=>r.ok?Response.json({asset}):r);
          const venue=op==="map"?"all":source.searchParams.get("venue")??"";
          const response=await authorized(endpoint+"?"+new URLSearchParams({asset,venue}),{...init,signal:AbortSignal.any([controller.signal,...(init.signal?[init.signal]:[])])});
          if ((response.status===401||response.status===403) && current()){
            generation++;view?.dispose();view=undefined;el!.replaceChildren();setMessage("청산맵 이용 권한을 다시 확인해 주세요.");
          }
          return response;
        };
        setMessage("");
        view=createHeatmapView(el,{fetcher:fetchMap,readOnlySource:true,initialVenue,initialAsset,onBack:()=>history.back()});
      } catch {if(current())setMessage("청산맵을 불러오지 못했어요. 잠시 후 다시 열어 주세요.");}
    }
    void open();window.addEventListener(supabaseAuthRefreshEvent,open);
    return ()=>{++generation;controller.abort();view?.dispose();window.removeEventListener(supabaseAuthRefreshEvent,open);};
  },[]);
  return <main className="member-map mx-auto max-w-4xl p-4">{fromChart ? <button type="button" className="text-sm text-ui-muted" onClick={()=>history.back()}>← 차트</button> : <Link href="/menu" className="text-sm text-ui-muted">← 메뉴</Link>}
    <h1 className="my-4 text-2xl font-bold">거래소별 청산맵</h1>{message&&<p role="status">{message}</p>}<div ref={container}/></main>;
}
