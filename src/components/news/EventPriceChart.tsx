"use client";

import { useState } from "react";
import type { EventTrace, TraceAnchor } from "@/lib/eventPriceTrace";
import { fiveMinutes } from "@/lib/eventPriceTrace";
import { time } from "./radarPresentation";

const price = new Intl.NumberFormat("ko-KR", {maximumSignificantDigits:8});
const clock = (at:number) => new Date(at).toLocaleTimeString("ko-KR",{hour12:false,hour:"2-digit",minute:"2-digit",timeZone:"Asia/Seoul"});
const labels = {published:"원문 발표",detected:"최초 감지",latest:"최근 관측"};

export function EventPriceChart({trace, anchor, onAnchor, symbol, dateOnly, failed, venue, quote}: {
  trace?:EventTrace|null; anchor:TraceAnchor; onAnchor:(a:TraceAnchor)=>void; symbol:string; dateOnly?:boolean; failed?:boolean; venue?:string; quote?:string;
}) {
  const [selected,setSelected] = useState<number|null>(null);
  const points = trace?.points ?? [];
  const selectedPoint = points.find(p=>p.at===selected);
  const unit = trace?.precise ? (venue?(quote==="KRW"?"원":quote??"미확보")+"/":"RUNE/")+symbol : "첫 관측 대비";
  const format = (n:number) => trace?.precise ? price.format(n) : n>0?"높음":n<0?"낮음":"같음";
  function plot(data:EventTrace) {
    const min=data.precise?Math.min(...points.map(p=>p.value)):-1;
    const max=data.precise?Math.max(...points.map(p=>p.value)):1;
    const x=(at:number)=>14+300*(at-data.start)/(data.end-data.start);
    const y=(v:number)=>max===min?62:104-84*(v-min)/(max-min);
    const baseline = data.eventAt===null ? null : Math.floor(data.eventAt/fiveMinutes)*fiveMinutes;
    const before=points.find(p=>p.at===baseline);
    const after=baseline===null ? null : points.find(p=>p.at===baseline+4*fiveMinutes);
    const comparison = data.anchor==="published" && data.eventAt!==null;
    const continuous = before && after && points.filter(p=>p.at>=before.at && p.at<=after.at).length===5;
    const measured = data.comparison?.percent ?? null;
    const path = points.map((p,i)=>(i && p.at-points[i-1].at===fiveMinutes?"L":"M")+x(p.at)+" "+y(p.value)).join(" ");
    return <><svg data-radar-chart viewBox="0 0 328 142" className="block w-full" role="img" aria-label={symbol+(venue?" "+venue+" "+(quote==="KRW"?"원화":quote)+" 종가와 공지 시점":" 5분 풀 가격과 사건 시점")}>
      {[20,62,104].map(v=><line key={v} x1="14" x2="314" y1={v} y2={v} stroke="#31414a" strokeDasharray="3 4"/>)}
      {!!points.length && <path d={path} stroke="#5de1bc" strokeWidth="2" fill="none"/>}
      {points.map(p=><circle key={p.at} cx={x(p.at)} cy={y(p.value)} r={selected===p.at?4:2.3} fill="#84efcf"/>)}
      {([[data.eventAt,"발표","#ffc779"],[data.detectedAt,"감지","#b4b8ff"]] as const).map(([at,label,color],i)=>
        at!==null && at>=data.start && at<=data.end && <g key={label}>
          <line x1={x(at)} x2={x(at)} y1="14" y2="111" stroke={color} strokeDasharray="4 3"/>
          <text x={Math.min(286,Math.max(12,x(at)+3))} y={i?30:12} fontSize="10" fill={color}>{label}</text></g>)}
      {!data.precise && <g fill="#cbd5e1" fontSize="9"><text x="15" y="18">높음</text><text x="15" y="60">같음</text><text x="15" y="102">낮음</text></g>}
      <text x="14" y="134" fontSize="10" fill="#adbbc2">{clock(data.start)}</text>
      <text x="314" y="134" textAnchor="end" fontSize="10" fill="#adbbc2">{clock(data.end)} KST</text>
    </svg>
    {!!points.length && data.precise && <p className="mb-3 text-xs text-ui-muted">범위 {format(min)} ~ {format(max)} · {unit}</p>}
    {comparison && points.length>0 && !continuous && <p className="mb-3 text-sm">{before
      ? "발표 후 20분 변화를 비교할 연속 5분봉이 부족합니다."
      : "발표 직전 마감된 5분봉이 없어 발표 전후 변화율은 미확보입니다."}</p>}
    {measured!==null && <p className="mb-3 text-sm">발표 직전 확정 구간부터 20분간 {venue?"현물 종가":"풀 가격"} 변화 {measured>0?"+":""}{measured.toFixed(2)}% · {time(new Date(data.comparison!.start).toISOString())} ~ {clock(data.comparison!.end)} KST</p>}
    </>;
  }
  return <section className="rounded-xl border border-ui-line bg-[#101b20] p-4" aria-label="사건 가격 차트">
    <h2 className="font-bold">사건과 가격 흐름</h2>
    <p className="mt-1 text-xs text-ui-muted">{venue?venue+" "+symbol+"/"+(quote??"미확보")+" 현물 · 5분봉 종가":"THORChain "+symbol+"/RUNE 풀 · 5분 · Midgard (Liquify)"}</p>
    {!venue && <div className="my-3 flex flex-wrap gap-2">{(Object.keys(labels) as TraceAnchor[]).map(a=><button key={a}
      disabled={a==="published" && dateOnly} aria-pressed={anchor===a}
      className="rounded-md border border-ui-line px-3 py-2 text-xs aria-pressed:bg-white/15 disabled:opacity-40"
      onClick={()=>{setSelected(null);onAnchor(a);}}>{labels[a]}</button>)}</div>}
    {dateOnly && <p className="text-xs">원문은 날짜만 제공해 발표 시각 표시가 어렵습니다.</p>}
    {trace && trace.anchor===anchor && <><p className="text-xs text-ui-muted">조회 시작 {time(new Date(trace.start).toISOString())} · {unit}</p>
      {points.length>0 && plot(trace)}
      {points.length>0 && <><label className="flex flex-wrap items-center gap-2 text-sm">관측값
        <select className="rounded bg-ui-panel p-1" value={selectedPoint?.at??points[points.length-1].at} onChange={e=>setSelected(Number(e.target.value))}>
          {points.map(p=><option key={p.at} value={p.at}>{clock(p.at)} · {format(p.value)}</option>)}</select></label>
        {venue && trace.precise && <p className="text-xs">해당 5분 체결량 · {price.format((selectedPoint??points[points.length-1]).volume!)} {symbol}</p>}
        <p className="mt-1 text-xs text-ui-muted">확보 {time((selectedPoint??points[points.length-1]).observed)} · 빈 구간은 관측 공백입니다.</p></>}
    </>}
    {venue && trace?.venueCollection && <p className={trace.venueCollection.delayed?"mt-2 text-xs text-amber-300":"mt-2 text-xs text-ui-muted"}>
      {trace.venueCollection.delayed?"시세 갱신 지연":trace.venueCollection.complete?"발표 전후 구간 조회 완료":"발표 전후 구간 수집 중"}
      {" · 마지막 조회 성공 "+time(trace.venueCollection.checkedAt)}
    </p>}
    {venue && <p className="mt-2 text-xs text-ui-muted">공지 발표 전후에 해당 거래소에서 체결된 구간만 표시합니다.</p>}
    {failed ? <p role="status">가격 이력을 불러오지 못했습니다.</p> : (!trace || !points.length) && <p className="text-sm">이 구간의 가격은 미확보입니다.</p>}
  </section>;
}
