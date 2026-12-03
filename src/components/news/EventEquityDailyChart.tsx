"use client";
import Link from "next/link";
import { useState } from "react";
import { eventAssetSymbol } from "@/lib/eventRadar";
import { nyTradeDay,type EquityDailyChart } from "@/lib/eventEquityDaily";
import { time } from "./radarPresentation";

export function EventEquityDailyChart({chart,asset,published,transactionDates=[]}:{chart:EquityDailyChart;asset:string;published:string;transactionDates?:string[]}) {
  const [selected,setSelected]=useState<string|null>(null);
  const {points,eventDay,precise}=chart;
  const dates=Array.from(new Set(transactionDates)).sort();
  const x=(day:string)=>41+283*(Date.parse(day)-Date.parse(chart.start))/(14*86400000);
  const scale=Math.max(1,...points.map(p=>Math.abs(p.change)));
  const y=(v:number)=>76-v/scale*41;
  const direction=(v:number)=>v>0?"높음":v<0?"낮음":"같음";
  const label=(v:number)=>precise?(v>0?"+":"")+v.toFixed(1)+"%":direction(v);
  const point=points.find(p=>p.day===selected)??points.at(-1);
  const related=(chart.related??[]).filter(r=>nyTradeDay(r.at_time)<=chart.end);
  return <section aria-label="미국 주식 공시와 정규장 일봉" className="space-y-3 rounded-xl border border-ui-line bg-[#101b20] p-4">
    <header><h2 className="font-bold">공시와 정규장 종가</h2>
      <p className="text-xs text-ui-muted">{eventAssetSymbol(asset)} · 미국 상장 종목 · USD · Market History 미국 통합 체결 시세</p></header>
    <p className="text-sm">공시 접수 {time(published)} · 뉴욕 현지 {eventDay}</p>
    {dates.length>0 && <p className="text-sm">공시에 기재된 거래일 · {dates.map(day=>day+(day<chart.start || day>chart.end?" (차트 범위 밖)":"")).join(", ")}</p>}
    {chart.comparison && <p className="text-sm">{chart.comparison.start} ~ {chart.comparison.end} 정규장 종가 변화 {chart.comparison.percent > 0 ? "+" : ""}{chart.comparison.percent}% · 0.5%p 단위</p>}
    {point && chart.baseline ? <>
      <p className="text-sm">{chart.baseline} 정규장 종가 기준{chart.afterOnly?" · 공시일 이후 확보한 첫 종가":""} · {precise?"0.5%p 단위 변화":"기준 종가 대비 방향"}</p>
      <svg data-radar-chart viewBox="0 0 350 144" className="block w-full" role="group" aria-label={"뉴욕 날짜별 종가 변화와 "+eventDay+" 공시 표시"}>
        <line x1="37" x2="328" y1="76" y2="76" stroke="#56746e" strokeDasharray="3 4"/>
        <line x1={x(eventDay)} x2={x(eventDay)} y1="20" y2="122" stroke="#f4bf6d" strokeDasharray="4 3"/>
        <text x={x(eventDay)} y="14" textAnchor="middle" fill="#f4bf6d" fontSize="11">공시 접수일</text>
        {[scale,0,-scale].map(v=><text key={v} x="33" y={y(v)+3} textAnchor="end" fill="#b5c7c2" fontSize="8">{precise?(v>0?"+":"")+v+"%":direction(v)}</text>)}
        {dates.filter(day=>day>=chart.start && day<=chart.end).map(day=><g key={day} aria-label={"내부자 거래일 "+day}>
          <title>공시에 기재된 거래일 · {day}</title>
          <path d={`M ${x(day)} 21 l 4 4 l -4 4 l -4 -4 Z`} fill="#dab4ff"/>
          <line x1={x(day)} x2={x(day)} y1="30" y2="116" stroke="#dab4ff" strokeDasharray="2 4"/>
        </g>)}
        {points.map((p,i)=>{
          const prev=points[i-1];
          const adjacent=prev && Date.parse(p.day)-Date.parse(prev.day)===86400000;
          return <g key={p.day}>
            {adjacent && <line x1={x(prev.day)} x2={x(p.day)} y1={y(prev.change)} y2={y(p.change)} stroke="#4f8a81" strokeWidth="1.5"/>}
            <circle cx={x(p.day)} cy={y(p.change)} r={p.day===point.day?4.8:3.3} fill="#75ebcb"/>
            <rect x={x(p.day)-9} width="18" y="23" height="100" fill="transparent" role="button" tabIndex={0}
              aria-label={p.day+" "+label(p.change)} aria-pressed={p.day===point.day}
              onClick={()=>setSelected(p.day)} onKeyDown={e=>{if(e.key==="Enter" || e.key===" "){e.preventDefault();setSelected(p.day);}}}/>
          </g>;
        })}
        {Array.from(new Set(related.map(r=>nyTradeDay(r.at_time)))).map(day=><path key={day} d={`M ${x(day)-4} 116 l 8 0 l -4 6 Z`} fill="#9db9ff"/>)}
        {[chart.start,eventDay,chart.end].map(day=><text key={day} x={x(day)} y="140" textAnchor="middle" fill="#b5c7c2" fontSize="10">{day.slice(5)}</text>)}
      </svg>
      <label className="block text-sm">관측 거래일 <select value={point.day} onChange={e=>setSelected(e.target.value)} className="rounded border border-ui-line bg-ui-bg px-2 py-1">
        {points.map(p=><option key={p.day} value={p.day}>{p.day}{dates.includes(p.day)?" · 내부자 거래일":""}{p.day===eventDay?" · 공시 접수일":""}</option>)}</select> <strong>{label(point.change)}</strong></label>
      {!points.some(p=>p.day>eventDay) && <p className="text-xs text-ui-muted">공시 다음 거래일부터의 종가는 아직 미확보입니다.</p>}
      {related.length>0 && <div className="space-y-1 text-xs"><p className="font-semibold text-[#9db9ff]">같은 종목의 후속 공시</p>
        {related.map(r=><Link key={r.id} className="block underline" href={"/?event="+r.id+"&asset="+asset}>{nyTradeDay(r.at_time)} · {r.title}</Link>)}</div>}
    </>:<p className="text-sm">이 공시 전후의 정규장 종가를 확보하지 못했습니다.</p>}
    <p className="text-xs text-ui-muted">분할·배당 미조정 일봉입니다. 공시 당일에는 하루의 종가만 관측되며 장중 반응과 인과관계는 미확인입니다.</p>
    <p className="text-xs text-ui-muted">{chart.delayed?"갱신 지연 · ":""}통상 거래일로부터 48시간 이상 지연
      {chart.sourceThrough && " · 공급자 자료 기준 "+time(chart.sourceThrough)}{chart.observed && " · 표시한 종가의 최근 확보 "+time(chart.observed)}</p>
    <a className="text-xs underline" href="https://getmarkethistory.com/docs/coverage/#stocksus--us-stocks" target="_blank" rel="noopener noreferrer">가격 자료와 시장 범위</a>
  </section>;
}
