import { equityDayChart,nyTradeDay,shiftTradeDate,type StoredDailyClose } from "@/lib/eventEquityDaily";
import { radarPriceAllowed,type RadarRelease } from "@/lib/eventRadar";
import type { RelatedChartEvent } from "@/lib/eventSpotHistory";
import { supabaseAdminRest,supabaseAdminRpc } from "./supabaseAdmin";

export async function readEquityDaily(asset:string,release:RadarRelease,paid:boolean,sources:string[]) {
  if(!radarPriceAllowed("market_history","display") || process.env.EVENT_RADAR_US_DAILY_HISTORY!=="enabled" || !sources.includes("filings_"+asset) ||
    release.facts.kind!=="filing" || !release.assets.includes(asset)) return null;
  const eventDay=nyTradeDay(release.publishedAt);
  const query=new URLSearchParams({asset_id:"eq."+asset,available:"eq.true",select:"trade_day,close_usd,observed_at",order:"trade_day.asc",limit:"15"});
  query.append("trade_day","gte."+shiftTradeDate(eventDay,-7));
  query.append("trade_day","lte."+shiftTradeDate(eventDay,7));
  const [state,rows]=await Promise.all([
    supabaseAdminRest<{last_success:string|null;through_at:string|null;error_code:string|null}[]>(
      "event_equity_daily_state?select=last_success,through_at,error_code&asset_id=eq."+asset,{timeoutMs:4000}),
    supabaseAdminRest<StoredDailyClose[]>("event_equity_daily_closes?"+query,{timeoutMs:4000})
  ]);
  if(!state[0] || ["identity_mismatch","invalid_daily_identity"].includes(state[0].error_code??"") || !state[0].last_success) return null;
  const {through_at:through,error_code:error,last_success:checked}=state[0];
  const chart=equityDayChart(release.publishedAt,rows,paid,through,!!error || Date.now()-Date.parse(checked)>2*86400000 ||
    !!through && Date.now()-Date.parse(through)>6*86400000);
  if (chart.points.length) {
    const markerId=asset==="nvda"?release.id.replace(/^sec-(?=\d)/,"sec-nvda-"):release.id;
    chart.related=await supabaseAdminRpc<RelatedChartEvent[]>("related_event_chart_markers",{
      p_asset:asset,p_current:markerId,p_sources:sources.filter(s=>s==="filings_"+asset || s==="ownership_"+asset),
      p_start:release.publishedAt,p_end:new Date(Date.parse(release.publishedAt)+7*86400000).toISOString(),p_limit:paid?24:3
    },{timeoutMs:3000}).catch(()=>undefined);
  }
  return chart;
}
