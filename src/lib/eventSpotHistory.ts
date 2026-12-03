import type { RadarRelease } from "./eventRadar";

export const hourMs=3600000;
const weekMs=168*hourMs;
export const referenceAssets=["binance-op","binance-baby","binance-tia","btc","eth","ltc","ada","xrp","xlm","zec","dash","atom","doge","stx","bch","sol","dot","avax","fil","arb","sui"];
export const spotVenues={upbit:"업비트",binance:"바이낸스",bithumb:"빗썸"} as const;
export const historyVenues={...spotVenues,alpaca_iex:"Alpaca · 미국 IEX",alpaca_sip:"Alpaca · 미국 SIP 통합 시세"} as const;
export type SpotVenue=keyof typeof spotVenues;
export interface HistoryMarket {venue:keyof typeof historyVenues;asset:string;quote:string}
export function spotMarket(release:RadarRelease,asset:string,allowed:string[]):HistoryMarket|null {
  if (!release.assets.includes(asset) || release.facts.status==="review") return null;
  for (const venue of Object.keys(spotVenues) as SpotVenue[]) {
    if (release.source!==venue+"_notices") continue;
    const quote=venue==="bithumb"?"KRW":release.facts.chartQuotes?.[asset];
    return allowed.includes(release.source) && quote?{venue,asset,quote}:null;
  }
  if (release.facts.factor==="op_supply" || release.facts.factor==="foundation_unlock") {
    const marketAsset=release.assets.find(id=>id.startsWith("binance-") && referenceAssets.includes(id));
    return marketAsset!==undefined && allowed.includes("binance_directory") && allowed.includes("binance_notices")?{venue:"binance",asset:marketAsset,quote:"USDT"}:null;
  }
  return allowed.includes("binance_notices") && referenceAssets.includes(asset)?{venue:"binance",asset,quote:"USDT"}:null;
}
export interface SpotWeek {
  week_start:string; covered_until:string|null; error_code:string|null;
  bars:Record<string,{close:number;volume:number;observed:string}>;
}
export interface RelatedChartEvent {
  id:string; source:string; title:string; at_time:string; time_basis:"published"|"detected"|"document"|"submitted"|"ledger";
}
export interface SpotHistory {
  related?:RelatedChartEvent[];
  relatedUnavailable?:boolean;
  market:HistoryMarket; anchor:number; detected:boolean; precise:boolean;
  checkedThrough:number|null; delayed:boolean;
  points:{at:number;value:number;volume?:number;observed:string}[];
}
export function listingTradeEvidence(release:RadarRelease,history:SpotHistory,now=Date.now()) {
  const {facts}=release, {asset,venue,quote}=history.market;
  if (facts.status!=="spot_listing" || facts.listingFollowup || release.source!==venue+"_notices" ||
      !facts.noticeMarkets?.[asset]?.includes(quote)) return null;
  const scheduled=Date.parse(facts.effectiveAt??"");
  if (!Number.isFinite(scheduled) || now<scheduled) return null;
  // Points are validated positive-volume bars timestamped at the interval close.
  const bar=history.points.find(p=>p.at-hourMs>=scheduled && p.at<=now);
  return {close:bar?.at??null};
}
export function spotRange(anchor:number) {
  const bucket=Math.floor(anchor/hourMs)*hourMs;
  const start=bucket-hourMs, end=bucket+weekMs;
  const monday=Date.UTC(2000,0,3);
  const week=(at:number)=>monday+Math.floor((at-monday)/weekMs)*weekMs;
  return {start,end,firstWeek:week(start),lastWeek:week(end-1)};
}
export function spotHistory(market:HistoryMarket,anchor:number,detected:boolean,precise:boolean,weeks:SpotWeek[],now=Date.now()):SpotHistory {
  const {start,end}=spotRange(anchor);
  const points:SpotHistory["points"]=[];
  let checkedThrough:number|null=null, delayed=false;
  for (const week of [...weeks].sort((a,b)=>Date.parse(a.week_start)-Date.parse(b.week_start))) {
    const weekStart=Date.parse(week.week_start),covered=Math.min(Date.parse(week.covered_until??""),Math.floor(now/hourMs)*hourMs);
    delayed ||= !!week.error_code;
    if (!Number.isFinite(covered)) continue;
    if (weekStart<=(checkedThrough??start) && covered>start) checkedThrough=Math.min(end,covered);
    for (const [iso,bar] of Object.entries(week.bars)) {
      const t=Date.parse(iso),at=t+hourMs;
      const observed=Date.parse(bar.observed);
      if (t<start || at>end || t<weekStart || at>covered || t%hourMs!==0 || !(observed>=at && observed<=now) ||
          !(bar.close>0 && Number.isFinite(bar.close) && bar.volume>0 && Number.isFinite(bar.volume))) continue;
      points.push({at,value:bar.close,observed:bar.observed,...(precise?{volume:bar.volume}:{})});
    }
  }
  points.sort((a,b)=>a.at-b.at);
  if (!precise && points.length) {
    const base=points[0].value;
    for (const p of points) p.value=Math.sign(p.value-base);
  }
  const dueThrough=Math.min(end,Math.floor((now-15*60000)/hourMs)*hourMs);
  if (dueThrough>start && (points.length>0 || checkedThrough!==null) && (checkedThrough??start)<dueThrough) delayed=true;
  return {market,anchor,detected,precise,points,checkedThrough,delayed};
}
