"use client";

import { useEffect,useState } from "react";
import Link from "next/link";
import { startVisiblePolling } from "@/lib/visiblePolling";
import { eventAssetSymbol,factorSources,supplyCalendarSources,type RadarRelease } from "@/lib/eventRadar";
import { useSupabaseAuth } from "@/lib/useSupabaseAuth";
import { radarActivity } from "./useRadarActivity";
import { EventFactorCard } from "./EventFactorCard";
import { time } from "./radarPresentation";

const exchangeNoticeSources=["upbit_notices","bithumb_notices","binance_notices"];
type Data={items:RadarRelease[];coverage:{id:string;at:string|null;delayed:boolean;snapshot:boolean}[]};
export function EventFactorCalendar({asset}:{asset:string|null}) {
  const {session,isLoading}=useSupabaseAuth();
  const accessToken=session?.accessToken;
  const [mode,setMode]=useState<"upcoming"|"recent">("upcoming"), [source,setSource]=useState("");
  const [notice,setNotice]=useState("");
  const [data,setData]=useState<Data|null>(null),[failed,setFailed]=useState(false),[tick,retry]=useState(0);
  useEffect(()=>{
    if (isLoading) return;
    let disposed=false;
    setData(null);setFailed(false);
    const params=new URLSearchParams({mode});if(asset)params.set("asset",asset);if(source==="supply")params.set("group","supply");else if(source)params.set("source",source);
    if (notice) params.set("notice",notice);
    const stop=startVisiblePolling(async signal=>{
      try {
        const response=await fetch("/api/event-factors?"+params,{signal,cache:"no-store",headers:accessToken?{Authorization:"Bearer "+accessToken}:{}});
        if (!response.ok) {
          if (!disposed && (response.status===401 || response.status===403)) setData(null);
          throw Error("calendar_unavailable");
        }
        const result:Data=await response.json();
        if (!disposed) {setData(result);setFailed(false);}
      } catch {if (!disposed) setFailed(true);}
    },60000);
    return ()=>{disposed=true;stop();};
  },[asset,mode,source,notice,tick,accessToken,isLoading]);
  return <section onClickCapture={event=>{
    const link=event.target instanceof Element?event.target.closest<HTMLAnchorElement>("a[data-radar-source]"):null;
    const release=link && data?.items.find(item=>item.id===link.dataset.radarSource);
    if (release) radarActivity("source",release.assets[0],release);
  }} className="mx-auto max-w-3xl space-y-4 p-4 pt-6">
    <h1 className="text-2xl font-bold">{asset?(asset==="macro"?"시장 공통":eventAssetSymbol(asset))+" 가격 영향 요인":"가격 영향 요인"}</h1>
    <div className="flex flex-wrap items-center gap-2">{([["upcoming","다가오는 일정"],["recent","최근 확인"]] as const).map(([key,label])=>
      <button key={key} aria-pressed={mode===key} onClick={()=>setMode(key)} className="rounded border border-ui-line px-3 py-2 text-sm aria-pressed:text-[#75ebcb]">{label}</button>)}
      {asset && <Link className="text-sm underline" href="/?view=factors">전체 요인</Link>}
    </div>
    <label className="block text-sm">정보원 <select className="max-w-full rounded bg-[#162325] px-2 py-2" value={source} onChange={e=>{setSource(e.target.value);setNotice("");if(["arb_vesting_releases",...exchangeNoticeSources,"bls_macro","fed_monetary","atom_gov","filings_etp_ibit","filings_etp_etha"].includes(e.target.value))setMode("recent");}}>
      <option value="">전체</option>{(source==="supply" || data?.coverage.some(c=>supplyCalendarSources.includes(c.id))) && <option value="supply">락업 해제·공급 변동 전체</option>}{Object.entries(factorSources).filter(([id])=>id===source || data?.coverage.some(c=>c.id===id)).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    {(!source || exchangeNoticeSources.includes(source)) && (notice || data?.coverage.some(c=>exchangeNoticeSources.includes(c.id))) && <label className="block text-sm">거래소 공지 유형 <select className="rounded bg-[#162325] px-2 py-2" value={notice} onChange={e=>{setNotice(e.target.value);if(e.target.value)setMode("recent");}}>
      <option value="">전체 요인</option><option value="listing">상장·마켓 추가</option><option value="ending">거래지원·거래쌍 종료</option>
      <option value="pause">입출금 중단</option><option value="resume">입출금 재개</option><option value="warning">거래유의 지정·변경</option>
    </select></label>}
    {failed && <p role="alert">{data?"갱신 지연 · 마지막으로 확인한 자료를 표시합니다.":"자료를 불러오지 못했습니다."} <button className="underline" onClick={()=>retry(t=>t+1)}>다시 확인</button></p>}
    {!data && !failed && <p role="status">공식 자료를 확인하고 있습니다.</p>}
    {data && <>
      {!data.items.length && <p>이 조건에서 확인된 {mode==="upcoming"?"예정 일정":"관측 자료"}이 없습니다.</p>}
      {data.items.map(r=><EventFactorCard key={r.id} release={r}/>)}
      <details className="rounded border border-ui-line p-3 text-sm"><summary>수집 범위와 마지막 확인</summary>
        {data.coverage.map(c=><p key={c.id} className="pt-2">{factorSources[c.id]} · {c.snapshot?"원장 일회 조회":!c.at?"미확보":c.delayed?"갱신 지연":"자동 수집"}{c.at?" · "+time(c.at):""}</p>)}
        <p className="pt-2"><Link className="underline" href="/?view=coverage">고래 이동·파생시장·실적 등 추가 데이터</Link></p>
        <p className="pt-2">전 거래소 상장·상폐, 전 체인 소각·재단 매매, ETF 순유출입은 종합 수집 범위 밖입니다.</p>
        {!data.coverage.some(c=>c.id==="tokenomist_cliffs") && <p className="pt-2">Tokenomist 다종목 클리프 일정 · 미연결</p>}</details>
    </>}
  </section>;
}
