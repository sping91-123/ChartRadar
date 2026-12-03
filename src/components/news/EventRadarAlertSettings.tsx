"use client";

import { eventAssetSymbol,supplySources } from "@/lib/eventRadar";
import { useEffect, useState } from "react";

interface Settings {
  filing_ownership:boolean; filing_reports:boolean; filing_current:boolean; filing_amendments:boolean;
  upbit_alerts:boolean; binance_alerts:boolean; bithumb_alerts:boolean; factor_alerts:boolean; security_advisories:boolean; exchange_incidents:boolean; releases:boolean; corrections:boolean; minimum:"normal"|"high"; quiet_from:number|null; quiet_to:number|null; revision:number;
}
export function EventRadarAlertSettings({asset,token,sources}:{asset:string;token:string;sources:string[]}) {
  const [value,setValue]=useState<Settings|null>(null);
  const [message,setMessage]=useState("");
  const [saving,setSaving]=useState(false);
  const [reload,setReload]=useState(0);
  const endpoint="/api/event-alert-settings?asset="+encodeURIComponent(asset);
  useEffect(()=>{
    const ctrl=new AbortController();
    setValue(null);
    fetch(endpoint,{headers:{Authorization:"Bearer "+token}, cache:"no-store",signal:ctrl.signal})
      .then(async res=>{ if (!res.ok) throw new Error(); return res.json() as Promise<Settings>; })
      .then(v=>{ if (!ctrl.signal.aborted) setValue(v); })
      .catch(()=>{ if (!ctrl.signal.aborted) setMessage("알림 설정을 불러오지 못했습니다."); });
    return ()=>ctrl.abort();
  },[token,endpoint,reload]);
  async function save() {
    if (!value) return;
    setSaving(true); setMessage("");
    try {
      const res=await fetch(endpoint,{method:"PATCH", headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(value)});
      setMessage(res.ok ? "알림 설정을 저장했습니다." : res.status===409 ? "다른 기기에서 설정이 변경됐습니다. 최신 설정을 확인해 주세요." : "설정을 저장하지 못했습니다. 방해 금지 시작과 종료 시각을 확인해 주세요.");
      if (res.ok || res.status===409) setReload(n=>n+1);
    } catch { setMessage("연결 상태를 확인해 주세요."); }
    finally { setSaving(false); }
  }
  return <details className="rounded border border-ui-line px-3 py-2 text-sm"><summary className="cursor-pointer">{eventAssetSymbol(asset)} 알림 설정</summary>
    <p className="my-2 text-ui-muted">선택한 공식 발표를 계정 알림함에서 받습니다. 방해 금지 시간은 한국시간 기준입니다.</p>
    {value && <fieldset disabled={saving} className="space-y-2">
      {sources.includes("ownership_"+asset) && <label className="block"><input type="checkbox" checked={value.filing_ownership} onChange={e=>setValue({...value,filing_ownership:e.target.checked})}/> 내부자 보통주 매수·매도 신고 (Form 4·4/A)</label>}
      {sources.includes("filings_"+asset) && ([["filing_reports","분기·연간 공시"],["filing_current","수시 공시 (8-K·6-K)"],["filing_amendments","기업 공시 정정 (/A)"]] as const).map(([field,label])=><label key={field} className="block"><input type="checkbox" checked={value[field]} onChange={e=>setValue({...value,[field]:e.target.checked})}/> {label}</label>)}
      {sources.some(s=>s==="bitcoin_core" || s==="geth_releases" || s.startsWith("project_")) && <label className="block"><input type="checkbox" checked={value.releases} onChange={e=>setValue({...value,releases:e.target.checked})} /> 정식 릴리스</label>}
      {sources.some(s=>s==="arb_vesting_releases" || s==="atom_gov" || s==="xrp_escrows" || Object.hasOwn(supplySources,s)) && <label className="block"><input type="checkbox" checked={value.factor_alerts} onChange={e=>setValue({...value,factor_alerts:e.target.checked})}/> {asset==="arb"?"재단 베스팅 지갑 실제 지급":asset==="atom"?"거버넌스 제안과 상태 변경":asset==="xrp"?"에스크로 실제 해제·취소":"공식 공급 일정·전망 변경"}</label>}
      {sources.some(s=>s==="bitcoin_core" || s==="coinbase_status" || s==="geth_security" || s==="geth_releases" || s.startsWith("project_")) && <label className="block"><input type="checkbox" checked={value.corrections} onChange={e=>setValue({...value,corrections:e.target.checked})} /> 정정·공식 버전 태그 변경</label>}
      {sources.some(s=>s==="geth_security" || s==="bitcoin_security") && <label className="block"><input type="checkbox" disabled={asset==="btc"} checked={asset!=="btc" && value.security_advisories} onChange={e=>setValue({...value,security_advisories:e.target.checked})} /> 프로젝트 보안 권고{asset==="btc"?" · 날짜만 제공되어 피드에서 확인":""}</label>}
      {sources.includes("upbit_notices") && <label className="block"><input type="checkbox" checked={value.upbit_alerts} onChange={e=>setValue({...value,upbit_alerts:e.target.checked})}/> 업비트 현물 상장·거래지원 종료·거래유의 지정 및 변경</label>}
      {sources.includes("binance_notices") && <label className="block"><input type="checkbox" checked={value.binance_alerts} onChange={e=>setValue({...value,binance_alerts:e.target.checked})}/> 바이낸스 현물 상장·거래쌍 종료</label>}
      {sources.includes("bithumb_notices") && <label className="block"><input type="checkbox" checked={value.bithumb_alerts} onChange={e=>setValue({...value,bithumb_alerts:e.target.checked})}/> 빗썸 마켓·거래유의·입출금 공지</label>}
      {sources.includes("coinbase_status") && <label className="block"><input type="checkbox" checked={value.exchange_incidents} onChange={e=>setValue({...value,exchange_incidents:e.target.checked})} /> 거래소 서비스 상태</label>}
      <label className="block">최소 중요도 <select value={value.minimum} onChange={e=>setValue({...value,minimum:e.target.value as Settings["minimum"]})}><option value="normal">보통 이상</option><option value="high">높음</option></select></label>
      <label className="block"><input type="checkbox" checked={value.quiet_from!==null} onChange={e=>setValue({...value,quiet_from:e.target.checked?22:null,quiet_to:e.target.checked?7:null})} /> 방해 금지 시간 (한국시간)</label>
      {value.quiet_from!==null && (["quiet_from","quiet_to"] as const).map((key,i)=><label className="mr-2 inline-block" key={key}>{i?"종료":"시작"} <select value={value[key] ?? 0} onChange={e=>setValue({...value,[key]:Number(e.target.value)})}>{Array.from({length:24},(_,h)=><option value={h} key={h}>{h}시</option>)}</select></label>)}
      <button className="block rounded border border-ui-line px-3 py-2" onClick={save}>설정 저장</button>
    </fieldset>}
    {message && <p role="status" className="mt-2">{message}</p>}
  </details>;
}
