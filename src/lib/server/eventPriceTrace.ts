import { radarPriceAllowed,noticeVenues, eventRadarAssets, type EventRadarFeed } from "@/lib/eventRadar";
import { buildTrace, buildVenueTrace, traceRange, type PriceObservation, type TraceAnchor, type VenueFrame } from "@/lib/eventPriceTrace";
import { equityVenue } from "@/lib/eventEquityHistory";
import { spotMarket,spotRange,spotHistory,type RelatedChartEvent,type SpotWeek,type HistoryMarket } from "@/lib/eventSpotHistory";
import { supabaseAdminRest,supabaseAdminRpc } from "./supabaseAdmin";

export async function readEventTrace(feed: EventRadarFeed, anchor: TraceAnchor, precise: boolean) {
  const release = feed.releases[0];
  const asset = eventRadarAssets.find(item => item.id === feed.selectedAsset);
  if (release && Object.hasOwn(noticeVenues,release.source)) {
    if (!radarPriceAllowed(release.source.split("_")[0],"display")) return null;
    const selected=feed.selectedAsset;
    if (!selected || !release.assets.includes(selected) || release.facts.status==="review") return null;
    const query=new URLSearchParams({select:"bars,checked_at,complete,error_code,quote_asset",event_id:"eq."+release.id,asset_id:"eq."+selected,limit:"1"});
    const [frame]=await supabaseAdminRest<(VenueFrame & {quote_asset:string})[]>(
      "event_bithumb_frames?"+query,{timeoutMs:5000});
    if (!frame || frame.quote_asset!==(release.source==="bithumb_notices"?"KRW":release.facts.chartQuotes?.[selected])) return null;
    return buildVenueTrace(frame,Date.parse(release.publishedAt),Date.parse(release.firstSeenAt),precise);
  }
  if (!release || !asset?.pool || !feed.sources.some(s => s.id === "midgard_" + asset.id)) return null;
  const eventAt = release.facts.dateOnly ? null : Date.parse(release.publishedAt);
  const detectedAt = Date.parse(release.firstSeenAt);
  const at = anchor === "latest" ? (feed.window ? Date.parse(feed.window.end) : null) : anchor === "detected" ? detectedAt : eventAt;
  if (at === null || !Number.isFinite(at)) return null;
  const range = traceRange(anchor, at);
  const query = new URLSearchParams({select:"start_at,end_at,observed_at,aggregated_until,rune_per_asset",
    asset_id:"eq." + asset.id, pool:"eq." + asset.pool, order:"start_at.asc,observed_at.desc", limit:"1000"});
  query.append("start_at", "gte." + new Date(range.start).toISOString());
  query.append("start_at", "lt." + new Date(range.end).toISOString());
  const rows = await supabaseAdminRest<PriceObservation[]>("event_radar_pool_windows?" + query, {timeoutMs:5000});
  return buildTrace(rows, {...range, anchor, eventAt, detectedAt, precise});
}

export async function readSpotHistory(feed:EventRadarFeed,precise:boolean,sources:string[]) {
  const release=feed.releases[0],asset=feed.selectedAsset;
  if (!release || !asset) return null;
  const equity=release.facts.kind==="filing"?equityVenue():null;
  const market:HistoryMarket|null=equity && release.assets.includes(asset)?{venue:equity,asset,quote:"USD"}:spotMarket(release,asset,sources);
  if (!market || (!market.venue.startsWith("alpaca_") && !radarPriceAllowed(market.venue,"display"))) return null;
  const detected=Boolean(release.facts.dateOnly || release.facts.observationOnly);
  const anchor=Date.parse(detected?release.firstSeenAt:release.publishedAt);
  if (!Number.isFinite(anchor)) return null;
  const {firstWeek,lastWeek,start,end}=spotRange(anchor);
  const query=new URLSearchParams({select:"week_start,bars,covered_until,error_code",venue:"eq."+market.venue,
    asset:"eq."+market.asset,quote:"eq."+market.quote,order:"week_start.asc",limit:"3"});
  query.append("week_start","gte."+new Date(firstWeek).toISOString());
  query.append("week_start","lte."+new Date(lastWeek).toISOString());
  const [weeks,markers]=await Promise.allSettled([
    supabaseAdminRest<SpotWeek[]>("event_spot_weeks?"+query,{timeoutMs:5000}),
    supabaseAdminRpc<RelatedChartEvent[]>("related_event_chart_markers",{p_asset:asset,p_current:release.id,p_sources:sources,
      p_start:new Date(start).toISOString(),p_end:new Date(end).toISOString(),p_limit:precise?24:3},{timeoutMs:4000})
  ]);
  if (weeks.status==="rejected") throw weeks.reason;
  const history=spotHistory(market,anchor,detected,precise,weeks.value);
  if (markers.status==="fulfilled") history.related=markers.value;
  else history.relatedUnavailable=true;
  return history;
}
