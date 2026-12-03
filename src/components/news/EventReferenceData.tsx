import Link from "next/link";
import { eventRadarSourceIds } from "@/lib/eventRadar";
import { supabaseAdminRest } from "@/lib/server/supabaseAdmin";
import { time } from "./radarPresentation";

interface Observation {id:number;source_at:string;observed_at:string;url:string;facts:{actual:number;start:string;end:string;form:string;accession:string;amountSats:string;thresholdSats:string;address:string;hash:string;direction:string;thorHeight:string;confirmations:number|null;tipHeight:number;kind:string;action:string;version:number;eventId:string;status:string;effectiveAt:string|null;tokenIsin:string;underlyingIsin:string;deployments:{network:string;chainId:number|null;address:string}[]}}
function btc(sats:string){return sats.padStart(9,"0").slice(0,-8)+"."+sats.padStart(9,"0").slice(-8);}
export async function EventReferenceData() {
  const ids=eventRadarSourceIds();
  const read=async(id:string,filter="",limit=4)=>{
    if(!ids.includes(id)) return {rows:[],status:"미연결"};
    try {
      const enabled=await supabaseAdminRest<{id:string;interval_minutes:number}[]>("event_radar_source_catalog?select=id,interval_minutes&enabled=eq.true&id=eq."+id);
      if (!enabled.length) return {rows:[],status:"미연결"};
      const [rows,state]=await Promise.all([
        supabaseAdminRest<Observation[]>("event_radar_observations?select=id,source_at,observed_at,url,facts&source_id=eq."+id+filter+"&order=source_at.desc,observed_at.desc&limit="+limit),
        supabaseAdminRest<{ok:boolean;last_success:string|null}[]>("event_radar_source_state?select=ok,last_success&id=eq."+id)]);
      const last=state[0]?.last_success;
      const delayed=!state[0]?.ok || !last || Date.now()-Date.parse(last)>(enabled[0].interval_minutes+5)*60000;
      return {rows,status:delayed?"갱신 지연":!rows.length?"조건에 맞는 기록 없음":"수집 중"};
    }catch{return {rows:[],status:"미확보"};}
  };
  const [sec,swaps,token,actions]=await Promise.all([read("sec_nvda"),read("midgard_actions"),read("xstocks_nvda","&external_id=eq.NVDAx",1),read("xstocks_nvda","&external_id=neq.NVDAx")]);
  const hashes=Array.from(new Set(swaps.rows.map(r=>r.facts.hash).filter(h=>/^[a-f0-9]{64}$/.test(h))));
  const proofs=hashes.length?await read("bitcoin_chain","&external_id=in.("+hashes.join(",")+")",100):{rows:[]};
  const confirmed=new Map<string,Observation>();
  for(const row of proofs.rows) if(!confirmed.has(row.facts.hash)) confirmed.set(row.facts.hash,row);
  const identity=token.rows[0]?.facts;
  return <section className="mx-auto w-full max-w-3xl space-y-5 rounded-lg bg-ui-panel p-4 text-sm"><h1 className="text-xl font-bold">추가 데이터와 지원 범위</h1>
    <section className="space-y-2"><h2 className="font-semibold">Bitcoin 대형 스왑 · {swaps.status}</h2>
      <p>THORChain Midgard의 최근 네이티브 BTC 스왑 50건에서 기준 수량 이상의 입출력만 확인합니다. 외부 거래소 소유 주소와 실제 매도 여부는 미확인입니다.</p>
      {swaps.rows.map(r=><details key={r.id} className="break-all rounded border border-ui-line p-2"><summary>{btc(r.facts.amountSats)} BTC · {r.facts.direction==="in"?"풀로 입력":"풀에서 출력"} · {time(r.source_at)}</summary>
        <p>거래 해시 <a className="underline" href={r.url}>{r.facts.hash}</a></p><p>Bitcoin 주소 {r.facts.address}</p>
        <p>Midgard 성공 · THORChain 블록 {r.facts.thorHeight} · 기준 {btc(r.facts.thresholdSats)} BTC · 확보 {time(r.observed_at)}</p>
        {confirmed.get(r.facts.hash)?.facts.confirmations!=null?<p>mempool.space · 관측 당시 {confirmed.get(r.facts.hash)!.facts.confirmations}회 확인 · Bitcoin 기준 블록 {confirmed.get(r.facts.hash)!.facts.tipHeight} · 관측 {time(confirmed.get(r.facts.hash)!.observed_at)}</p>:<p>Bitcoin 확정 수 미확보</p>}
      </details>)}</section>
    <section className="space-y-2"><h2 className="font-semibold">NVIDIA 분기 실적 · {sec.status}</h2>
      <p>SEC 공시의 미국 회계기준 희석 주당순이익입니다. 비교 가능한 시장 예상치는 미확보입니다.</p>
      {sec.rows.map(r=><div key={r.id} className="rounded border border-ui-line p-2"><p>{r.facts.start} ~ {r.facts.end} · <strong>{r.facts.actual} USD/주</strong></p>
        <a href={r.url} className="underline">SEC {r.facts.form} 원문</a> · CIK 0001045810 · 접수 {time(r.source_at)} · 확보 {time(r.observed_at)}</div>)}</section>
    <section className="space-y-2"><h2 className="font-semibold">토큰화 주식 NVDAx · {token.status}</h2>
      {identity && <><p>토큰 ISIN {identity.tokenIsin} · 기초 주식 ISIN {identity.underlyingIsin} · 식별 정보 확보 {time(token.rows[0].observed_at)}</p>
        {identity.deployments.map(d=><p className="break-all" key={d.network+d.address}>{d.network} {d.chainId && "· 체인 ID "+d.chainId} · {d.address}</p>)}</>}
      {actions.rows.map(r=><p key={r.id}><a className="underline" href={r.url}>xStocks {r.facts.action}</a> · {r.facts.status} · 버전 {r.facts.version} · 게시 {time(r.source_at)} · 효력 {r.facts.effectiveAt?time(r.facts.effectiveAt):"미확인"}</p>)}
      <p>거래소 주소의 소유권 라벨, 수탁·상환 운영 상태와 NVDAx 토큰 가격은 미확보입니다.</p></section>
    <Link className="underline" href="/?view=assets">관심 종목으로</Link>
  </section>;
}
