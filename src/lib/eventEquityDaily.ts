import type { RelatedChartEvent } from "./eventSpotHistory";

const nyDate=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"});
export const nyTradeDay=(instant:string)=>nyDate.format(new Date(instant));
export const shiftTradeDate=(date:string,days:number)=>new Date(Date.parse(date+"T00:00:00Z")+days*86400000).toISOString().slice(0,10);
export interface EquityDailyChart {
  eventDay:string; start:string; end:string; baseline:string|null; afterOnly:boolean; precise:boolean;
  points:{day:string;change:number}[]; observed:string|null; sourceThrough:string|null; delayed:boolean;
  comparison?:{start:string;end:string;percent:number};
  related?:RelatedChartEvent[];
}
export interface StoredDailyClose {trade_day:string;close_usd:number;observed_at:string}
export function equityDayChart(published:string,rows:StoredDailyClose[],precise:boolean,through:string|null,delayed:boolean):EquityDailyChart {
  const eventDay=nyTradeDay(published), start=shiftTradeDate(eventDay,-7), end=shiftTradeDate(eventDay,7);
  const valid=rows.filter(r=>r.trade_day>=start && r.trade_day<=end && Number.isFinite(r.close_usd) && r.close_usd>0 && Number.isFinite(Date.parse(r.observed_at)))
    .sort((a,b)=>a.trade_day.localeCompare(b.trade_day));
  const before=valid.filter(r=>r.trade_day<eventDay);
  const base=before.at(-1)??valid[0];
  const points=valid.map(r=>{
    const pct=100*(r.close_usd/base.close_usd-1);
    return {day:r.trade_day,change:precise?Math.round(pct*2)/2:Math.sign(r.close_usd-base.close_usd)};
  });
  const endpoint=base && valid.find(r=>r.trade_day>base.trade_day && r.trade_day>=eventDay);
  const comparison=endpoint ? {start:base.trade_day,end:endpoint.trade_day,percent:Math.round((endpoint.close_usd/base.close_usd-1)*200)/2} : undefined;
  const stamps=valid.map(r=>Date.parse(r.observed_at));
  return {eventDay,start,end,baseline:base?.trade_day??null,afterOnly:!before.length,precise,points,comparison,
    observed:stamps.length?new Date(Math.max(...stamps)).toISOString():null,sourceThrough:through,delayed};
}
