import { NextResponse } from "next/server";
import { resolveEventAsset } from "@/lib/server/eventVenueAssets";
import { eventRadarAssets, eventRadarEnabled, eventRadarSourceIds, type EventRadarFeed } from "@/lib/eventRadar";
import { getRequestEntitlement } from "@/lib/server/requestEntitlement";
import { supabaseAdminRest,supabaseAdminRpc } from "@/lib/server/supabaseAdmin";
import { supabaseRest } from "@/lib/supabase";
import { isUuid } from "@/lib/perpetualMonitor";

import { readEventTrace,readSpotHistory } from "@/lib/server/eventPriceTrace";
import { filingForNotice,filingId, readFilings } from "@/lib/server/eventFilings";
import { readEquityDaily } from "@/lib/server/eventEquityDaily";

export const dynamic = "force-dynamic";
function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } });
}
export async function GET(request: Request) {
  if (!eventRadarEnabled()) return json({ error: "현재 이용할 수 없는 기능입니다." }, 404);
  const query = new URL(request.url).searchParams;
  const asset = query.get("asset");
  const id = query.get("event");
  const filing = id ? filingId.exec(id) : null;
  const issuerAsset = filing ? filing[1]??"nvda" : asset;
  const stock = eventRadarAssets.some(a=>a.id===issuerAsset && a.scope==="stocks");
  if ((filing && (!stock || (asset && asset!==issuerAsset))) || (stock && id && !filing && !isUuid(id))) return json({error:"공시 종목을 확인해 주세요."},400);
  const anchor = query.get("anchor") ?? "published";
  if (anchor!=="published" && anchor!=="detected" && anchor!=="latest") return json({error:"차트 구간을 확인해 주세요."},400);
  let definition;
  try {definition=await resolveEventAsset(asset);} catch {return json({error:"종목 정보를 불러오지 못했습니다."},503);}
  if ((!(id && (!asset || asset==="macro")) && !definition) || (id !== null && !isUuid(id) && !filingId.test(id))) return json({ error: "종목이나 사건을 확인해 주세요." }, 400);
  const actor = await getRequestEntitlement(request, "all");
  if (request.headers.has("authorization") && !actor.userId) return json({ error: "다시 로그인해 주세요." }, 401);
  if (actor.state === "unavailable") return json({ error: "계정 권한을 확인하지 못했습니다." }, 503);
  if (actor.state === "deletion_pending") return json({ error: "계정 삭제 처리 중입니다." }, 403);
  try {
    if (actor.userId && !id) {
      const rows = await supabaseRest<{asset_id: string}[]>(
        "event_watchlist?select=asset_id&user_id=eq." + encodeURIComponent(actor.userId) + "&asset_id=eq." + encodeURIComponent(asset!),
        { accessToken: request.headers.get("authorization")!.replace(/^Bearer\s+/i, "") }
      );
      if (!rows.length) return json({ releases: [], window: null, sources: [] });
    }
    if (stock) {
      const sources=eventRadarSourceIds();
      const canonical=id && isUuid(id)?await filingForNotice(issuerAsset!,id,sources):id;
      if (id && !canonical) return json({error:"공시를 찾을 수 없습니다."},404);
      const data = await readFilings(issuerAsset!,canonical,actor.isPaid?50:3,sources);
      if (id && !data.releases.length) return json({error:"공시를 찾을 수 없습니다."},404);
      if (id) {
        const [hourly,daily]=await Promise.allSettled([readSpotHistory(data,actor.isPaid,sources),
          readEquityDaily(issuerAsset!,data.releases[0],actor.isPaid,sources)]);
        if(hourly.status==="fulfilled") data.spotHistory=hourly.value; else data.spotHistoryFailed=true;
        if(daily.status==="fulfilled") data.equityDaily=daily.value; else data.equityDailyFailed=true;
      }
      return json(data);
    }
    const data = await supabaseAdminRpc<EventRadarFeed>("event_radar_feed_v2", {
      p_asset: asset, p_limit: actor.isPaid ? 50 : 3, p_event: id, p_details: actor.isPaid, p_sources:eventRadarSourceIds()
    }, { timeoutMs: 8000 });
    if (id && !data.releases.length) return json({ error: "사건을 찾을 수 없습니다." }, 404);
    if (id && data.releases.length) {
      const release=data.releases[0];
      if (release.source==="upbit_notices" && release.facts.status==="warning") {
        release.warningFollowups=await supabaseAdminRpc<NonNullable<typeof release.warningFollowups>>("event_upbit_warning_followups",{p_event:release.id,p_asset:data.selectedAsset??release.assets[0]},{timeoutMs:3000}).catch(()=>{release.warningLinksUnavailable=true;return undefined;});
      }
      if (release.source==="upbit_notices" && ["warning_extended","warning_lifted"].includes(release.facts.status??"")) {
        const references=await supabaseAdminRest<{prior_id:string}[]>("event_upbit_warning_references?select=prior_id&event_id=eq."+release.id+"&version=eq."+release.revision,{timeoutMs:3000}).catch(()=>{release.warningLinksUnavailable=true;return [];});
        if (references[0]) release.priorWarningId=references[0].prior_id;
      }
      if (["upbit_notices","binance_notices"].includes(data.releases[0].source)) {
        const venue=data.releases[0].source.split("_")[0];
        const matches=await supabaseAdminRest<{asset_id:string}[]>("event_"+venue+"_directory?select=asset_id&conflict=eq.true&asset_id=eq."+encodeURIComponent(data.selectedAsset??""),{timeoutMs:4000}).catch(()=>null);
        if (!matches || matches.length) return json({...data,marketIdentityPending:true});
      }
      const [near,follow]=await Promise.allSettled([readEventTrace(data,anchor,actor.isPaid),readSpotHistory(data,actor.isPaid,eventRadarSourceIds())]);
      if (near.status==="fulfilled") data.trace=near.value; else data.traceFailed=true;
      if (follow.status==="fulfilled") data.spotHistory=follow.value; else data.spotHistoryFailed=true;
    }
    return json({...data, analysisEnabled: Boolean(process.env.EVENT_RADAR_AI === "ollama" && process.env.EVENT_RADAR_MODE === "local" && process.env.EVENT_RADAR_AI_MODEL || process.env.EVENT_RADAR_AI === "groq" && process.env.GROQ_API_KEY && process.env.GROQ_MODEL)});
  } catch { return json({ error: "사건 저장소를 불러오지 못했습니다." }, 503); }
}
