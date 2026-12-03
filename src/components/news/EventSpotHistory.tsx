"use client";
import { eventAssetSymbol } from "@/lib/eventRadar";

import { eventScheduleMarker } from "@/lib/eventScheduleMarker";
import { useState } from "react";
import { hourMs,historyVenues,listingTradeEvidence,type SpotHistory } from "@/lib/eventSpotHistory";
import type { RadarRelease } from "@/lib/eventRadar";
import Link from "next/link";
import { sourceNames,time } from "./radarPresentation";

const number=new Intl.NumberFormat("ko-KR",{maximumSignificantDigits:7});
const stamp=(t:number)=>new Intl.DateTimeFormat("ko-KR",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false,timeZone:"Asia/Seoul"}).format(t);
const pct=(a:number,b:number)=>new Intl.NumberFormat("ko-KR",{maximumFractionDigits:2,signDisplay:"exceptZero"}).format(100*(b/a-1))+"%";

const markerTimes={published:"원문 발표",detected:"앱 감지",document:"문서 수정",submitted:"제안 제출",ledger:"원장 실행"};

export function EventSpotHistory({history,release,asset}:{history:SpotHistory;release:RadarRelease;asset:string}) {
  const [hours,setHours]=useState<24|168>(24);
  const [selected,setSelected]=useState<number|null>(null);
  const bucket=Math.floor(history.anchor/hourMs)*hourMs, end=bucket+hours*hourMs, start=bucket-hourMs;
  const points=history.points.filter(p=>p.at<=end);
  const inRange=(at:string)=>Date.parse(at)>=start && Date.parse(at)<=end;
  const followups=(release.warningFollowups??[]).map(m=>({id:m.id,source:"upbit_notices",title:m.stage==="warning_lifted"?"거래유의 지정 해제":"거래유의 지정 연장",at_time:m.published,time_basis:"published" as const}));
  const linkedIds=new Set(followups.map(m=>m.id));
  const related=[...(history.related??[]).filter(m=>!linkedIds.has(m.id)),...followups].filter(m=>inRange(m.at_time)).sort((a,b)=>Date.parse(a.at_time)-Date.parse(b.at_time));
  const outside=followups.filter(m=>!inRange(m.at_time));
  const eventPath=(id:string)=>"/?event="+encodeURIComponent(id)+"&asset="+encodeURIComponent(asset);
  const first=points[0],last=points.at(-1),point=points.find(p=>p.at===selected)??last;
  const equity=history.market.venue.startsWith("alpaca_");
  const sym=eventAssetSymbol(history.market.asset),pair=sym+"/"+history.market.quote;
  const value=(v:number)=>history.precise?number.format(v):v===0?"같음":v>0?"높음":"낮음";
  const ledger=release.facts.factor==="vesting_release" || release.facts.factor==="escrow" && release.facts.status!=="scheduled";
  const anchorLabel=history.detected?"앱 최초 감지":ledger?"원장 실행":release.facts.documentSchedule?"공식 문서 수정":"원문 발표";
  const markerLabel=history.detected?"감지":ledger?"원장 실행":release.facts.documentSchedule?"문서 수정":"발표";
  const range=history.precise?points.map(p=>p.value):[-1,1];
  const low=Math.min(...range),high=Math.max(...range);
  const axisLeft=history.precise?65:35;
  const x=(t:number)=>axisLeft+(304-axisLeft)*(t-start)/(end-start);
  const y=(v:number)=>high===low?63:103-72*(v-low)/(high-low);
  const levels=high===low?[low]:[high,(high+low)/2,low];
  const line=points.map((p,i)=>(i && p.at-points[i-1].at===hourMs?"L":"M")+x(p.at)+","+y(p.value)).join(" ");
  const revisions=release.history.filter(v=>["update","correction","tag_changed"].includes(v.change)).map(v=>{
    const source=Date.parse(v.facts?.listingFollowup?.publishedAt??v.sourceUpdatedAt),hasTime=source>history.anchor && !release.facts.dateOnly && !release.facts.observationOnly;
    return {at:hasTime?source:Date.parse(v.detectedAt),label:(v.change==="correction"?"정정":"후속")+(hasTime?(release.facts.documentSchedule?" 문서 수정":" 발표"):" 감지")};
  }).filter(v=>v.at>=start && v.at<=end);
  for (const filing of release.filingSeries??[]) {
    const at=Date.parse(filing.posted);
    if (filing.accession!==filing.original && at>=start && at<=end && !revisions.some(v=>v.at===at)) revisions.push({at,label:"정정 공시"});
  }
  const trading=listingTradeEvidence(release,history);
  const schedule=eventScheduleMarker(release.facts);
  if (schedule && schedule.at>=start && schedule.at<=end) revisions.push(schedule);
  const postponement=release.facts.listingFollowup;
  if (postponement) {
    const at=Date.parse(postponement.publishedAt);
    if (at>=start && at<=end && !revisions.some(v=>v.at===at)) revisions.push({at,label:"상장 연기 발표"});
  }
  return <section className="space-y-3 rounded-xl border border-ui-line bg-[#101b20] p-4" aria-label={equity?"공시 이후 원주 가격 추적":"사건 이후 현물 가격 추적"}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="font-bold">사건 이후 가격 추적</h2><p className="text-xs text-ui-muted">{historyVenues[history.market.venue]} · {pair} {equity?"원주":"현물"} · 1시간봉</p></div>
      <div className="flex gap-1" aria-label="추적 기간">{([24,168] as const).map(n=><button type="button" key={n}
        className="rounded border border-ui-line px-3 py-2 text-xs aria-pressed:bg-white/15" aria-pressed={hours===n}
        onClick={()=>{setHours(n);setSelected(null);}}>{n===24?"24시간":"7일"}</button>)}</div>
    </div>
    <p className="text-xs text-ui-muted">{anchorLabel} {stamp(history.anchor)} KST</p>
    {trading && <p className="text-sm">{trading.close===null?"거래 시작 예정 시각 경과 · 예정 시각 이후 체결 시간봉 미확보":pair+" 예정 시각 이후 체결 확인 · "+stamp(trading.close-hourMs)+" ~ "+stamp(trading.close)+" KST"}</p>}
    {!!points.length && <><p className="text-xs text-ui-muted">{history.precise?"종가 ("+history.market.quote+")":"첫 관측 종가 대비"}</p><svg data-radar-chart className="block w-full" viewBox="0 0 316 136" role="img" aria-label={pair+" 시간봉 종가와 사건 시각"}>
      {levels.map(level=><g key={level}>
        <text x={axisLeft-5} y={y(level)+3} textAnchor="end" fontSize="10" fill="#bac9d1">{value(level)}</text>
        <line x1={axisLeft} x2="304" y1={y(level)} y2={y(level)} stroke="#33434b" strokeDasharray="3 4"/>
      </g>)}
      <path d={line} fill="none" stroke="#65dcbc" strokeWidth="2"/>
      {points.map(p=><circle key={p.at} cx={x(p.at)} cy={y(p.value)} r={p===point?3.6:1.7} fill="#88e9d1"/>)}
      <line x1={x(history.anchor)} x2={x(history.anchor)} y1="17" y2="107" stroke="#ffd080" strokeDasharray="4 3"/>
      <text x={x(history.anchor)+2} y="13" fontSize="10" fill="#ffd080">{markerLabel}</text>
      {revisions.map((m,i)=><g key={i}><title>{m.label} {stamp(m.at)}</title><line x1={x(m.at)} x2={x(m.at)} y1="22" y2="107" stroke="#d4baff" strokeDasharray="2 3"/></g>)}
      {related.map(m=>{
        const pos=x(Date.parse(m.at_time));
        return <a key={m.id} href={eventPath(m.id)} aria-label={sourceNames[m.source]+" "+m.title+" 사건 상세"}>
          <title>{sourceNames[m.source]} · {m.title} · {markerTimes[m.time_basis]} {stamp(Date.parse(m.at_time))}</title>
          <rect x={pos-6} y="18" width="12" height="98" fill="transparent"/>
          <line x1={pos} x2={pos} y1="24" y2="108" stroke="#78b7fd" strokeDasharray="2 4"/>
          <path d={`M${pos-4},110 l4,-5 l4,5 l-4,5 Z`} fill="#78b7fd"/>
        </a>;
      })}
      <text x="12" y="130" fontSize="10" fill="#bac9d1">{stamp(start)}</text><text x="304" y="130" textAnchor="end" fontSize="10" fill="#bac9d1">{stamp(end)}</text>
    </svg>
    {history.precise && first && last && first!==last && <p className="text-sm">{first.at===bucket?markerLabel+" 직전 확정 종가":"첫 확보 종가"} 대비 {pct(first.value,last.value)}<span className="block text-xs text-ui-muted">{stamp(first.at)} ~ {stamp(last.at)} KST</span></p>}
    {point && <div className="text-xs"><label>관측 종가 <select className="max-w-full rounded bg-ui-panel p-1" value={point.at} onChange={e=>setSelected(Number(e.target.value))}>
      {points.map(p=><option key={p.at} value={p.at}>{stamp(p.at)} · {value(p.value)} {history.precise?history.market.quote:"(첫 관측 대비)"}</option>)}</select></label>
      {history.precise && <p>해당 시간 체결량 · {number.format(point.volume!)} {equity?"주":sym}</p>}
      <p className="text-ui-muted">자료 확보 {time(point.observed)}</p></div>}
    </>}
    {!points.length && <p className="text-sm">{history.checkedThrough!==null && history.checkedThrough>=end?"이 구간에 확인된 체결이 없습니다.":"이 구간의 가격은 미확보입니다."}</p>}
    {related.length>0 && <details className="rounded border border-ui-line px-3 py-2 text-sm">
      <summary>같은 종목의 다른 사건 · 표시 {related.length}건</summary>
      <ul className="mt-2 divide-y divide-ui-line">{related.map(m=><li key={m.id}>
        <Link href={eventPath(m.id)} className="block py-2 underline"><span className="block text-xs text-ui-muted">{sourceNames[m.source]??m.source} · {markerTimes[m.time_basis]} {stamp(Date.parse(m.at_time))} KST</span>{m.title}</Link>
      </li>)}</ul>
    </details>}
    {!!outside.length && <details className="rounded border border-ui-line px-3 py-2 text-sm">
      <summary>차트 구간 밖의 후속 발표 · {outside.length}건</summary>
      {outside.map(m=><Link key={m.id} href={eventPath(m.id)} className="block py-2 underline">{m.title} · {time(m.at_time)}</Link>)}
    </details>}
    {history.relatedUnavailable && <p className="text-xs text-ui-muted">같은 종목의 다른 사건을 불러오지 못했습니다.</p>}
    {history.delayed && <p className="text-xs text-amber-300">가격 자료 갱신 지연 · 수집이 끝난 시간까지 표시합니다.</p>}
    {revisions.map((r,i)=><p className="text-xs" key={i}>{r.label} · {stamp(r.at)} KST</p>)}
    <p className="text-xs text-ui-muted">{equity?"배당·분할 미조정 종가이며 시간외 체결을 포함합니다. ":""}체결이 있는 시간봉만 표시합니다. 사건이 가격 변화에 미친 영향은 별도 확인이 필요합니다.</p>
  </section>;
}
