import { NextResponse } from "next/server";
import { radarPriceAllowed,eventRadarAssets,eventRadarEnabled,eventRadarSourceIds,supplySources } from "@/lib/eventRadar";
import { readVenueAssets } from "@/lib/server/eventVenueAssets";
import { supabaseAdminRest,supabaseAdminRpc } from "@/lib/server/supabaseAdmin";

export const dynamic = "force-dynamic";
export async function GET() {
  const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
  if (!eventRadarEnabled()) return reply({assets:[]});
  try {
    const rows=await supabaseAdminRest<{id:string}[]>("event_radar_assets?select=id&enabled=eq.true&id=in.("+eventRadarAssets.map(a=>a.id).join(",")+")",{timeoutMs:5000});
    const allowed=eventRadarSourceIds();
    const catalog=await supabaseAdminRest<{id:string;assets:string[];family:string}[]>("event_radar_source_catalog?select=id,assets,family&enabled=eq.true",{timeoutMs:5000});
    const visible=catalog.filter(source=>allowed.includes(source.id));
    // Failure to rank the front page must not prevent searching the asset catalog.
    const featured:string[]=await supabaseAdminRpc<string[]>("event_discovery_assets",{p_sources:allowed},{timeoutMs:3500}).catch(()=>[]);
    const [directory,activity,dailyStates]=await Promise.all([readVenueAssets(visible.map(c=>c.id)),
      supabaseAdminRpc<Record<string,{published:string|null;checked:string|null;delayed:boolean;missing:boolean}>>("event_asset_activity",{p_sources:allowed},{timeoutMs:5000}).catch(()=>null),
      process.env.EVENT_RADAR_US_DAILY_HISTORY==="enabled" && radarPriceAllowed("market_history","display")
        ?supabaseAdminRest<{asset_id:string;through_at:string;error_code:string|null}[]>("event_equity_daily_state?select=asset_id,through_at,error_code&last_success=not.is.null",{timeoutMs:3500}).catch(()=>[])
        :Promise.resolve([])]);
    const dailyThrough=new Map(dailyStates.filter(s=>!["identity_mismatch","invalid_daily_identity"].includes(s.error_code??"")).map(s=>[s.asset_id,s.through_at]));
    return reply({assets:[...eventRadarAssets,...directory].filter(asset=>(rows.some(row=>row.id===asset.id) || "directoryConflict" in asset) && visible.some(source=>(source.family==="event" || source.id==="sec_nvda" || source.id.startsWith("filings_") || source.id.startsWith("ownership_")) && source.assets.includes(asset.id)))
      .map(asset=>({...asset,activity:activity?.[asset.id]??null,...(asset.scope==="stocks" && visible.some(s=>s.id==="filings_"+asset.id) && dailyThrough.has(asset.id)?{dailyThrough:dailyThrough.get(asset.id)}:{}),factorAlerts:visible.some(source=>(source.id==="arb_vesting_releases" || Object.hasOwn(supplySources,source.id)) && source.assets.includes(asset.id)) || asset.id==="atom" || asset.id==="xrp" && !!process.env.EVENT_RADAR_XRPL_RPC_URL,featured:featured.includes(asset.id),sources:visible.filter(source=>source.assets.includes(asset.id)).map(source=>source.id)}))});
  } catch { return reply({},503); }
}
