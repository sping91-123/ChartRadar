"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { startVisiblePolling } from "@/lib/visiblePolling";
import dynamic from "next/dynamic";
import { useSupabaseAuth } from "@/lib/useSupabaseAuth";
import { hasAnyPaidEntitlement } from "@/lib/billing";
import { EventCard,MarketDetail } from "./EventRadarDetail";
import { radarActivity,useRadarActivity } from "./useRadarActivity";
import { EventRadarInbox } from "./EventRadarInbox";
import { sourceNames,time } from "./radarPresentation";
import { EventRadarAlertSettings } from "./EventRadarAlertSettings";
import { eventImportanceLabel,eventAssetSymbol,isBinanceAsset,isVenueAsset,noticeVenues,supplySources, eventRadarAssets, type EventRadarFeed, type RadarRelease } from "@/lib/eventRadar";

import type { EventView } from "./EventWorkspaceFrame";
import { EventSpotHistory } from "./EventSpotHistory";
import { EventEquityDailyChart } from "./EventEquityDailyChart";
import { nyTradeDay } from "@/lib/eventEquityDaily";
import { EventPriceChart } from "./EventPriceChart";
import type { TraceAnchor } from "@/lib/eventPriceTrace";

const DevicePush = dynamic(()=>import("@/components/RadarAlertCenter").then(m=>m.RadarAlertCenter));
const guestKey = "chartRadar.guest.eventWatchlist.v1";
type Asset = (typeof eventRadarAssets)[number] & {activity?:{published:string|null;checked:string|null;delayed:boolean;missing:boolean}|null;sources:string[];featured:boolean;factorAlerts:boolean;dailyThrough?:string;underlying?:string|null};
function configurableAlerts(asset:Asset) {
  const sources=asset.sources;
  if (asset.scope==="stocks") return sources.includes("filings_"+asset.id) || sources.includes("ownership_"+asset.id);
  return sources.some(source=>Object.hasOwn(noticeVenues,source) || ["coinbase_status","bitcoin_core","geth_releases","geth_security"].includes(source) ||
    source.startsWith("project_") || (asset.factorAlerts && (Object.hasOwn(supplySources,source) || ["atom_gov","xrp_escrows","arb_vesting_releases"].includes(source))));
}
function supportsFocus(asset:Asset) {
  return asset.sources.some(s=>Object.hasOwn(noticeVenues,s) || s==="coinbase_status" || s==="geth_security" || s==="filings_"+asset.id);
}
function settingsSources(asset:Asset) {
  return asset.sources.filter(source=>source!=="xrp_escrows" || asset.factorAlerts);
}
function btn() { return "rounded border border-ui-line px-3 py-2 text-sm font-semibold text-ui-text disabled:opacity-50"; }

export function EventRadarPanel({ eventId, eventAsset=null, view="feed" }: { view?:EventView; eventId: string | null; eventAsset?: string | null }) {
  const { user, session, isLoading, entitlementState, profile } = useSupabaseAuth();
  const [coverage,setCoverage]=useState<"loading"|"enabled"|"disabled"|"failed">("loading");
  const [assets,setAssets]=useState<Asset[]>([]);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    getJson<{assets:Asset[]}>("/api/event-assets",null,{signal:ctrl.signal})
      .then(data=>{if (!ctrl.signal.aborted) {setAssets(data.assets);setCoverage(data.assets.length?"enabled":"disabled");}})
      .catch(()=>{if (!ctrl.signal.aborted) setCoverage("failed");});
    return ()=>ctrl.abort();
  },[attempt]);
  if (coverage==="loading") return <p className="p-4" role="status">지원 종목을 확인하고 있습니다.</p>;
  if (coverage==="disabled") return <p className="p-4">현재 사건을 제공하는 종목이 없습니다.</p>;
  if (coverage==="failed") return <p className="p-4">지원 목록을 불러오지 못했습니다. <button className="underline" onClick={()=>setAttempt(n=>n+1)}>다시 확인</button></p>;
  if (isLoading) return <p className="p-4 text-ui-muted" role="status">계정을 확인하고 있습니다.</p>;
  if (session && (!user || session.userId !== user.id)) return <p className="p-4 text-ui-muted">계정을 확인한 뒤 다시 열어 주세요.</p>;
  if (entitlementState === "deletion_pending") return <p className="p-4">계정 삭제 요청 처리 중입니다.</p>;
  if (entitlementState === "unavailable") return <p className="p-4">계정 권한을 확인하고 있습니다.</p>;
  return <AccountFeed view={view} assets={assets} key={[user?.id ?? "guest", entitlementState, profile?.plan, eventId, eventAsset, view].join("/")} token={session?.accessToken ?? null} paid={hasAnyPaidEntitlement(profile?.plan)} eventId={eventId} eventAsset={eventAsset} />;
}

async function getJson<T>(url: string, token: string | null, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, cache: "no-store", headers: token ? { Authorization: "Bearer "+token } : {} });
  if (!res.ok) throw Object.assign(new Error("request_failed"),{status:res.status});
  return res.json();
}

function readDeviceAssets(): string[] {
  const raw=localStorage.getItem(guestKey);
  const parsed:unknown=raw==="btc"?["btc"]:JSON.parse(raw??"[]");
  return Array.isArray(parsed)?parsed.filter((id):id is string=>typeof id==="string"):[];
}

function AccountFeed({assets,token,eventId,eventAsset,paid,view}:{view:EventView;assets:Asset[];token:string|null;eventId:string|null;eventAsset:string|null;paid:boolean}) {
  const [deviceAssets,setDeviceAssets]=useState<string[]>([]);
  const [saved,setSaved]=useState<string[]|null>(null);
  const browse=!eventId && view==="feed" && eventAsset!==null;
  const [scope,setScope]=useState<"all"|"crypto"|"stocks"|"tokenized">("all");
  const [query,setQuery]=useState("");
  const [allSchedules,setAllSchedules]=useState(false);
  const [pageSize,setPageSize]=useState(35);
  const [reload,setReload]=useState(0);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [feeds,setFeeds]=useState<EventRadarFeed[]|null>(null);
  const [failed,setFailed]=useState(false);
  const [anchor,setAnchor]=useState<TraceAnchor>("published");
  const [now,setNow]=useState(Date.now);
  const limit=paid?10:2;
  const [focus,setFocus]=useState<string|null>(null);
  const [limitAsset,setLimitAsset]=useState<string|null>(null);
  useEffect(()=>{
    const ctrl=new AbortController();
    async function read() {
      try {
        let ids:string[];
        if (token) {
          try {setDeviceAssets(readDeviceAssets());} catch {setDeviceAssets([]);}
          const list=await getJson<{assets:string[];focus:string|null}>("/api/event-watchlist",token,{signal:ctrl.signal});
          ids=list.assets;
          if (!ctrl.signal.aborted) setFocus(list.focus);
        } else {
          ids=readDeviceAssets();
        }
        if (!ctrl.signal.aborted) {setSaved(ids);setError("");}
      } catch {if(!ctrl.signal.aborted){setSaved(null);setError("관심 종목을 불러오지 못했습니다. 새로고침해 주세요.");}}
    }
    void read();
    return ()=>ctrl.abort();
  },[token,reload,view]);
  // A detail opened from a notification loads immediately, independent of the watchlist.
  const feedAssets=eventId?null:saved;
  useEffect(()=>{
    setFeeds(null);setFailed(false);
    if (browse && token && feedAssets===null) return;
    const discover=!browse && !eventId && feedAssets?.length===0;
    const publicPreview=discover || (browse && !feedAssets?.includes(eventAsset));
    const ids=browse?[eventAsset!]:discover?assets.filter(a=>a.featured).map(a=>a.id).slice(0,6):feedAssets??[];
    const paths=view!=="feed"?[]:eventId?["event="+encodeURIComponent(eventId)+(eventAsset?"&asset="+encodeURIComponent(eventAsset):"")+"&anchor="+anchor]:ids.filter(id=>assets.some(a=>a.id===id)).map(id=>"asset="+encodeURIComponent(id));
    if (!paths.length) {setFeeds([]);return;}
    let disposed=false;
    const stop=startVisiblePolling(async signal=>{
      setNow(Date.now());
      const results=await Promise.allSettled(paths.map(params=>
        getJson<EventRadarFeed>("/api/event-feed?"+params,publicPreview?null:token,{signal})));
      if (disposed) return;
      const loaded=results.flatMap(r=>r.status==="fulfilled"?[r.value]:[]);
      const failure=results[0];
      const status=failure.status==="rejected"?failure.reason?.status:undefined;
      const retainDetail=eventId && failure.status==="rejected" && (status===undefined || status===429 || status>=500);
      if (retainDetail) setFeeds(previous=>previous??[]);
      else setFeeds(discover?loaded.map(f=>({...f,releases:f.releases.slice(0,1)})):loaded);
      if (eventId && anchor==="published" && loaded[0]?.releases[0]?.facts.dateOnly) setAnchor("detected");
      setFailed(results.some(r=>r.status==="rejected"));
    },300000,15000);
    const timer=window.setInterval(()=>{if (document.visibilityState==="visible") setNow(Date.now());},60000);
    return ()=>{
      disposed=true;
      stop();
      window.clearInterval(timer);
    };
  },[assets,eventId,eventAsset,feedAssets,reload,token,view,anchor,browse]);
  async function toggle(id:string) {
    if (!saved || pending) return;
    const remove=saved.includes(id);
    setLimitAsset(null);
    if (!remove && saved.length>=limit) {
      setError("관심 종목 "+limit+"개를 모두 사용하고 있습니다. 종목을 해제하면 다른 종목을 담을 수 있습니다.");
      setLimitAsset(id);return;
    }
    const next=remove?saved.filter(other=>other!==id):[...saved,id];
    setPending(true);setError("");
    try {
      if (token) await getJson("/api/event-watchlist?asset="+id,token,{method:remove?"DELETE":"PUT"});
      else localStorage.setItem(guestKey,JSON.stringify(next));
      setSaved(next);
      if (remove && focus===id) setFocus(null);
      radarActivity(remove?"remove":"save",id);
    } catch {setError("변경 결과를 확인할 수 없습니다. 새로고침해 주세요.");}
    finally {setPending(false);}
  }
  async function changeFocus(id:string) {
    if (!token || pending) return;
    const on=focus!==id;
    setPending(true);setError("");
    try {
      await getJson("/api/event-watchlist?asset="+encodeURIComponent(id)+"&focus="+(on?"on":"off"),token,{method:"PATCH"});
      setFocus(on?id:null);
    } catch {setError("중요 알림 종목을 변경하지 못했습니다. 다시 확인해 주세요.");}
    finally {setPending(false);}
  }
  function focusButton(a:Asset) {
    if (!supportsFocus(a) && focus!==a.id) return null;
    return <button className={btn()} aria-pressed={focus===a.id} disabled={pending} onClick={()=>changeFocus(a.id)}>{assetLabel(a)} 중요 알림 {focus===a.id?"해제":focus?"이 종목으로 변경":"받기"}</button>;
  }
  const instrument=(a:Asset)=>a.underlying?"tokenized":a.scope;
  const list=assets.filter(a=>(scope==="all" || instrument(a)===scope) && (a.symbol+a.name+a.alias).toLowerCase().includes(query.trim().toLowerCase()));
  const tickers=new Set<string>(), repeated=new Set<string>();
  for (const a of assets) {if (tickers.has(a.symbol)) repeated.add(a.symbol);tickers.add(a.symbol);}
  const assetLabel=(a:Asset)=>repeated.has(a.symbol)?a.name+" "+a.symbol+" "+a.source:a.symbol;
  const events=new Map<string,RadarRelease>();
  const contexts=new Map<string,string>();
  for (const f of feeds??[]) for (const r of f.releases) {
    const context=f.selectedAsset??r.assets[0];
    const high=r.facts.timeline?.at(-1)?.highAssets;
    if (!events.has(r.id) || (high?.includes(context) && !high.includes(contexts.get(r.id)??""))) {
      events.set(r.id,r);
      contexts.set(r.id,context);
    }
  }
  const activity=(r:RadarRelease)=>Date.parse(r.activityAt??r.publishedAt);
  const isPriority=(r:RadarRelease)=>activity(r)>=now-72*3600000 &&
    (r.materialChange==="correction" || r.facts.disclosure?.form.endsWith("/A") || eventImportanceLabel(r.facts,contexts.get(r.id))==="높음");
  const sorted=Array.from(events.values()).sort((a,b)=>Number(isPriority(b))-Number(isPriority(a)) || activity(b)-activity(a));
  // Each owner-scoped feed already enforces its instrument history limit on the server.
  const previewCoins=new Set(sorted.filter(r=>r.facts.kind!=="filing").slice(0,3).map(r=>r.id));
  const releases=paid || saved?.length ? sorted : sorted.filter(r=>r.facts.kind==="filing" || previewCoins.has(r.id));
  const schedules=new Set<string>();
  const compact=releases.filter(r=>{
    if (eventId || !["avax_stake","xrp_escrows","sui_supply"].includes(r.source) || r.materialChange==="correction") return true;
    const key=r.source+"/"+contexts.get(r.id);
    if (schedules.has(key)) return false;
    schedules.add(key);
    return true;
  });
  const detail=eventId?releases[0]:undefined;
  const selectedId=detail?contexts.get(detail.id):browse?eventAsset:null;
  const selected=selectedId?assets.find(a=>a.id===selectedId):undefined;
  const activityRoot=useRadarActivity(detail,detail?contexts.get(detail.id):undefined);
  const selectedPath=selected?"/?"+new URLSearchParams(eventId?{event:eventId,asset:selected.id}:{asset:selected.id}):null;
  let followControls=null;
  if (selected && selectedPath && saved) {
    const tracked=saved.includes(selected.id);
    const importFromDevice=Boolean(token && deviceAssets.includes(selected.id));
    followControls=<section className="space-y-2" aria-label={assetLabel(selected)+" 관심 종목과 알림"}>
      {tracked?<p className="text-sm text-ui-muted" role="status">{assetLabel(selected)} · {token?"계정 관심 종목":"이 기기의 관심 종목"}</p>
        :<button className={btn()} disabled={pending} onClick={()=>toggle(selected.id)}>{assetLabel(selected)} {importFromDevice?"계정에 저장":"관심 추가"}</button>}
      {tracked && (!token?<Link href={"/login?"+new URLSearchParams({returnTo:selectedPath})} className="text-sm underline">로그인하고 계정에 저장</Link>
        :configurableAlerts(selected) && <div className="space-y-2">{focusButton(selected)}{paid ? <EventRadarAlertSettings asset={selected.id} sources={settingsSources(selected)} token={token}/> : <Link className="block text-sm underline" href={"/pro?"+new URLSearchParams({market:selected.scope,returnTo:selectedPath})}>차트레이더 Pro에서 여러 종목 알림 받기</Link>}<Link className="block text-sm underline" href="/?view=alerts">이 기기 알림 설정</Link></div>)}
    </section>;
  }
  const health=new Map((feeds??[]).flatMap(f=>f.sources).map(s=>[s.id,s]));
  const late=Array.from(health.values()).filter(s=>!s.ok||!s.lastSuccess||now-Date.parse(s.lastSuccess)>(s.minutes+5)*60000);
  const upgradeLink=<Link className="underline" href={"/pro?"+new URLSearchParams({returnTo:selectedPath??"/?view=assets"})}>차트레이더 Pro로 관심 종목 10개 추적하기</Link>;
  const pageTitle=eventId?"사건 상세":browse?(assets.find(a=>a.id===eventAsset)?.symbol??"미지원 종목")+" 소식":view==="assets"?"관심 종목":view==="alerts"?"내 알림":"사건 피드";
  return <section ref={activityRoot} onClickCapture={e=>{
    const link=e.target instanceof Element?e.target.closest<HTMLAnchorElement>("a[data-radar-source]"):null;
    const release=link?.dataset.radarSource?events.get(link.dataset.radarSource):undefined;
    if (release) radarActivity("source",contexts.get(release.id),release);
  }} className="mx-auto w-full max-w-3xl space-y-4 p-4 pt-6 text-ui-text" aria-label="관심 종목 사건">
    <header className="flex items-center justify-between gap-2"><h1 className="text-2xl font-bold">{pageTitle}</h1>
      <button className={btn()} onClick={()=>setReload(n=>n+1)} disabled={pending}>새로고침</button></header>
    {view==="assets" && <section className="space-y-3" aria-label="관심 종목 선택">{saved && <p className="text-sm text-ui-muted">내 관심 종목 {saved.length} / {limit}개 · 코인과 주식 함께 저장</p>}<label className="text-sm font-semibold" htmlFor="event-search">종목 검색</label>
      {token && saved && deviceAssets.some(id=>!saved.includes(id) && assets.some(a=>a.id===id)) && <div className="space-y-2 rounded-lg border border-ui-line p-3">
        <p className="text-sm font-semibold">이 기기에서 선택했던 종목</p>
        {assets.filter(a=>deviceAssets.includes(a.id) && !saved.includes(a.id)).map(a=><button key={a.id} className={btn()} disabled={pending} onClick={()=>toggle(a.id)}>{a.name} · {a.symbol} 계정에 추가</button>)}
      </div>}
      <input id="event-search" value={query} onChange={e=>{setQuery(e.target.value);setPageSize(35);}} placeholder="이름 또는 심볼" className="block w-full rounded border border-ui-line bg-transparent px-3 py-2" />
      <div className="flex flex-wrap gap-2">{([["all","전체"],["crypto","코인"],["stocks","주식"],["tokenized","토큰화 증권"]] as const).map(([key,label])=><button key={key} className={btn()+" aria-pressed:bg-white/15"} aria-pressed={scope===key} onClick={()=>{setScope(key);setPageSize(35);}}>{label} {assets.filter(a=>key==="all" || instrument(a)===key).length}</button>)}</div>
      {list.slice(0,pageSize).map(a=><div key={a.id} className="flex items-center justify-between gap-3"><div><Link className="font-bold underline underline-offset-4" href={"/?asset="+a.id} aria-label={assetLabel(a)+" 소식 보기"}>{a.name} · {a.symbol}</Link>
        <p className="text-xs text-ui-muted">{a.scope==="stocks"?"미국 상장 · 공시":isVenueAsset(a.id)?a.market:a.pool?"코인 · 사건 및 풀 가격":"코인 · 공식 소식"} · {a.sources.map(id=>sourceNames[id]).join(" · ")}{a.dailyThrough && " · 정규장 일봉 자료 기준 "+nyTradeDay(a.dailyThrough)}</p>
        <p className="text-xs text-ui-muted">{a.activity ? <>
          {a.activity.published?"최근 발표 "+time(a.activity.published):"저장된 발표 없음"} · {a.activity.checked?"정보원 최근 확인 "+time(a.activity.checked):"조회 기록 미확보"}
          {a.activity.delayed?" · 일부 갱신 지연":a.activity.missing?" · 일부 정보원 확인 대기":""}
        </>:"수집 상태 미확보"}</p>{limitAsset===a.id && error && <div className="mt-2 text-sm"><p role="alert">{error}</p>{!paid && upgradeLink}</div>}</div>
        <button className={btn()+" shrink-0"} aria-label={assetLabel(a)+(saved?.includes(a.id)?" 관심 해제":" 관심 추가")} disabled={saved===null||pending} onClick={()=>toggle(a.id)}>{saved?.includes(a.id)?"관심 해제":"관심 추가"}</button></div>)}
      {list.length>pageSize && <button className={btn()} onClick={()=>setPageSize(n=>n+35)}>종목 더 보기 ({pageSize}/{list.length})</button>}
      {!list.length && <p>지원 목록에 없는 종목입니다.</p>}
      {saved?.filter(id=>isVenueAsset(id) && !assets.some(a=>a.id===id)).map(id=><div key={id} className="flex items-center justify-between gap-3">
        <span>{isBinanceAsset(id)?"바이낸스":"업비트"} {eventAssetSymbol(id)} · 현재 수집 미지원</span><button className={btn()} disabled={pending} onClick={()=>toggle(id)}>관심 해제</button></div>)}
      {!token && <p className="text-xs text-ui-muted">이 기기에 저장합니다. <Link className="underline" href="/login?returnTo=%2F%3Fview%3Dassets">로그인</Link>하면 계정에 저장할 수 있습니다.</p>}
    </section>}
    {view==="assets" && <Link className="block text-sm underline" href="/?view=coverage">추가 데이터와 지원 범위</Link>}
    {view==="assets" && Boolean(saved?.length) && <Link className={btn()+" inline-block"} href="/">선택한 종목의 사건 보기</Link>}
    {browse && followControls}
    {view==="feed" && browse && <Link className="inline-block text-sm underline" href={"/?view=factors&asset="+encodeURIComponent(eventAsset!)}>이 종목의 가격 영향 요인</Link>}
    {view==="feed" && !browse && !eventId && Boolean(saved?.length) && <div className="flex gap-2">{saved?.map(id=><Link className="rounded-full bg-white/10 px-3 py-1 text-sm" key={id} href="/?view=assets">{eventAssetSymbol(id)}</Link>)}</div>}
    {error && !(limitAsset && view==="assets") && <div><p role="alert">{error}</p>{limitAsset && !paid && upgradeLink}</div>}
    {view==="alerts" && token && <EventRadarInbox token={token} reload={reload}/>}
    {view==="alerts" && !token && <Link className="inline-block underline" href="/login?returnTo=%2F%3Fview%3Dalerts">로그인하고 내 알림 확인</Link>}
    {view==="alerts" && token && <DevicePush deviceOnly/>}
    {view==="alerts" && token && saved && <section className="space-y-3" aria-label="관심 종목 알림"><h2 className="font-bold">중요 알림 종목 선택</h2><p className="text-sm text-ui-muted">선택한 한 종목의 중요 공식 발표와 같은 사건으로 확인된 정정을 받습니다.</p>{!assets.some(a=>saved.includes(a.id) && supportsFocus(a)) && <Link className="underline" href="/?view=assets">중요 알림을 지원하는 관심 종목 선택</Link>}{assets.filter(a=>saved.includes(a.id) && configurableAlerts(a)).map(a=><div key={a.id}>{focusButton(a)}{paid && <EventRadarAlertSettings asset={a.id} sources={settingsSources(a)} token={token}/>}</div>)}{!paid && <Link className="underline" href="/pro?returnTo=%2F%3Fview%3Dalerts">차트레이더 Pro 알림 범위 보기</Link>}</section>}
    {view==="feed" && !browse && !eventId && saved?.length===0 && <div className="space-y-4 rounded-xl border border-ui-line bg-[#101b20] p-5">
      <h2 className="text-xl font-semibold">어떤 종목의 소식을 볼까요?</h2>
      <p className="text-sm text-ui-muted">관심 종목을 추가하면 관련 공식 발표가 이곳에 모입니다.</p>
      <div className="flex flex-wrap items-center gap-4">
        <Link className="inline-block rounded-lg bg-[#75ebcb] px-4 py-2.5 text-sm font-bold text-[#0c1418]" href="/?view=assets">관심 종목 선택</Link>
        {assets.some(a=>a.sources.some(s=>Object.hasOwn(noticeVenues,s))) && <Link className="text-sm underline" href="/notices" prefetch={false}>최근 거래소 공지</Link>}
      </div></div>}
    {Array.from(health.values()).some(s=>s.historyGap) && <p className="text-xs text-ui-muted">일부 과거 공지는 수집 공백으로 누락되었을 수 있습니다.</p>}
    {late.length>0 && <p className="text-xs text-ui-muted">갱신 지연 · {late.map(s=>sourceNames[s.id]).join(", ")}</p>}
    {view==="feed" && !browse && !eventId && saved?.length===0 && <h2 className="pt-2 text-lg font-bold">지원 종목의 최근 발표</h2>}
    {view==="feed" && (eventId || browse || saved!==null) && (!feeds?(!error && <p role="status">사건을 불러오는 중입니다.</p>):<>
      {failed && <p role="alert">{eventId && releases.length?"갱신 지연 · 마지막으로 확인한 사건입니다.":"일부 사건을 불러오지 못했습니다. 새로고침해 주세요."}</p>}
      {!failed && !releases.length && <p>저장된 공식 발표가 없습니다.</p>}
      {compact.length<releases.length && <button className={btn()} aria-expanded={allSchedules} onClick={()=>setAllSchedules(v=>!v)}>
        {allSchedules?"이전 일정 접기":"이전 공급·스테이킹 일정 "+(releases.length-compact.length)+"건 보기"}</button>}
      {(allSchedules?releases:compact).map(r=><EventCard key={r.id} release={r} assetId={contexts.get(r.id)} detail={Boolean(eventId)} analysisEnabled={feeds.some(f=>f.analysisEnabled)}>{eventId && feeds[0]?.marketIdentityPending && <p className="text-sm">거래소 종목 정보 확인 중 · 가격 차트 보류</p>}{eventId && assets.find(a=>a.id===feeds[0]?.selectedAsset)?.underlying && <p className="text-sm">바이낸스 bStocks 토큰의 현물 가격입니다. 기초 주식·ETF 시세는 별도입니다.</p>}{eventId && !feeds[0]?.marketIdentityPending && (Object.hasOwn(noticeVenues,r.source) || assets.some(a=>a.id===feeds[0]?.selectedAsset && a.pool)) && <EventPriceChart venue={noticeVenues[r.source]} quote={r.source==="bithumb_notices"?"KRW":r.facts.chartQuotes?.[feeds[0]?.selectedAsset??r.assets[0]]} symbol={eventAssetSymbol(feeds[0]?.selectedAsset??r.assets[0])} trace={feeds[0]?.trace} failed={feeds[0]?.traceFailed} dateOnly={r.facts.dateOnly} anchor={Object.hasOwn(noticeVenues,r.source)?"published":anchor} onAnchor={setAnchor}/>}{eventId && feeds[0]?.spotHistory && <EventSpotHistory history={feeds[0].spotHistory} release={r} asset={feeds[0].selectedAsset??feeds[0].spotHistory.market.asset}/>}
        {eventId && feeds[0]?.equityDaily && <EventEquityDailyChart key={r.id} chart={feeds[0].equityDaily} asset={r.assets[0]} published={r.publishedAt} transactionDates={r.facts.ownership?.transactions.map(t=>t.date)}/>}
        {eventId && r.facts.kind==="filing" && !feeds[0]?.spotHistory && !feeds[0]?.equityDaily && !feeds[0]?.spotHistoryFailed && !feeds[0]?.equityDailyFailed && <p className="text-sm text-ui-muted">원주 가격 미확보 · 이 공시에 연결할 주식 시세를 아직 확보하지 못했습니다.</p>}
        {eventId && feeds[0]?.equityDailyFailed && <p role="status" className="text-sm">일봉 자료를 불러오지 못했습니다.</p>}
        {eventId && feeds[0]?.spotHistoryFailed && <p role="status" className="text-sm">시간봉 추적 자료를 불러오지 못했습니다.</p>}</EventCard>)}
      {eventId && <>{releases[0]?.assets.length>1 && <nav aria-label="시장 데이터 종목" className="flex flex-wrap gap-x-4 gap-y-2">{releases[0].assets.map(id=><Link key={id} className="underline" aria-current={id===feeds[0]?.selectedAsset?"page":undefined} href={"/?event="+eventId+"&asset="+id}>{eventAssetSymbol(id)} 시장 데이터</Link>)}</nav>}
        {releases.length>0 && releases[0].facts.kind!=="filing" && releases[0].facts.kind!=="factor" && !assets.find(a=>a.id===feeds[0]?.selectedAsset)?.pool && <p className="text-sm text-ui-muted">이 종목의 사건 가격 차트는 미연결입니다.</p>}
        {feeds[0] && <MarketDetail now={now} showComparison={paid} data={feeds[0]} assetId={feeds[0].selectedAsset??releases[0]?.assets[0]??""}/>}
        {followControls}
        <Link className="inline-block underline" href="/">사건 피드로</Link></>}
    </>)}
  </section>;
}
