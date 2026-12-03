import { NextResponse } from "next/server";
import { resolveEventAsset } from "@/lib/server/eventVenueAssets";
import { eventRadarEnabled, eventRadarSourceIds, supplySources, releaseProjects } from "@/lib/eventRadar";
import { getRequestEntitlement } from "@/lib/server/requestEntitlement";
import { readJsonBodyLimited } from "@/lib/server/rateLimit";
import { supabaseAdminRpc } from "@/lib/server/supabaseAdmin";
import { supabaseRest } from "@/lib/supabase";

export const dynamic = "force-dynamic";
function reply(body: unknown,status=200) {
  return NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store",Vary:"Authorization"}});
}
const hour = (value: unknown) => value === null || (typeof value === "number" && Number.isInteger(value) && value>=0 && value<24);
async function settings(request: Request) {
  if (!eventRadarEnabled()) return reply({},404);
  const asset=new URL(request.url).searchParams.get("asset");
  let entry;
  try {entry=await resolveEventAsset(asset);} catch {return reply({},503);}
  if (!entry) return reply({},400);
  const stock=entry.scope==="stocks";
  const actor=await getRequestEntitlement(request, "all");
  if (!actor.userId) return reply({},401);
  if (actor.state==="unavailable") return reply({},503);
  if (actor.state==="deletion_pending") return reply({},403);
  const sources=stock?eventRadarSourceIds():[];
  if (stock && !sources.includes("filings_"+asset) && !sources.includes("ownership_"+asset)) return reply({},404);
  try {
    if (request.method==="GET") {
      const rows=await supabaseRest<unknown[]>("event_radar_alert_settings?select=filing_ownership,filing_reports,filing_current,filing_amendments,upbit_alerts,binance_alerts,bithumb_alerts,factor_alerts,releases,corrections,security_advisories,exchange_incidents,minimum,quiet_from,quiet_to,revision&asset_id=eq."+asset+"&user_id=eq."+actor.userId,
        {accessToken:request.headers.get("authorization")!.replace(/^Bearer\s+/i,"")});
      return reply(rows[0] ?? {filing_ownership:false,filing_reports:false,filing_current:false,filing_amendments:false,upbit_alerts:false,binance_alerts:false,bithumb_alerts:false,factor_alerts:false,releases:false,corrections:false,security_advisories:false,exchange_incidents:false,minimum:"normal",quiet_from:null,quiet_to:null,revision:0});
    }
    const parsed=await readJsonBodyLimited<Record<string,unknown>>(request,1024);
    if (!parsed.ok || !parsed.value) return reply({},400);
    const {upbit_alerts,binance_alerts,bithumb_alerts,factor_alerts,releases,corrections,security_advisories=false,exchange_incidents=false,minimum,quiet_from,quiet_to,revision}=parsed.value;
    if (stock) {
      const {filing_reports,filing_current,filing_amendments,filing_ownership}=parsed.value;
      if (filing_ownership!==undefined && typeof filing_ownership!=="boolean" || filing_ownership===true && !sources.includes("ownership_"+asset)) return reply({},400);
      if ([filing_reports,filing_current,filing_amendments].some(v=>typeof v!=="boolean") || !["normal","high"].includes(String(minimum)) ||
        !hour(quiet_from) || !hour(quiet_to) || (quiet_from===null)!==(quiet_to===null) || quiet_from!==null && quiet_from===quiet_to ||
        typeof revision!=="number" || !Number.isSafeInteger(revision) || revision<0) return reply({},400);
      if ((filing_reports || filing_current || filing_amendments || filing_ownership) && !actor.isPaid) return reply({},403);
      const result=await supabaseAdminRpc<string>("set_event_stock_preferences",{p_ownership:filing_ownership??null,p_owner:actor.userId,p_asset:asset,p_reports:filing_reports,
        p_current:filing_current,p_amendments:filing_amendments,p_minimum:minimum,p_quiet_from:quiet_from,p_quiet_to:quiet_to,p_revision:revision});
      return reply({saved:result==="ok"},result==="ok"?200:result==="conflict"?409:403);
    }
    const listingPrefs=upbit_alerts!==undefined || binance_alerts!==undefined;
    if (listingPrefs && [upbit_alerts,binance_alerts,bithumb_alerts].some(v=>typeof v!=="boolean")) return reply({},400);
    if ((bithumb_alerts!==undefined && (typeof bithumb_alerts!=="boolean" || typeof factor_alerts!=="boolean")) || (factor_alerts!==undefined && typeof factor_alerts!=="boolean") || typeof security_advisories!=="boolean" || typeof exchange_incidents!=="boolean" || typeof releases!=="boolean" || typeof corrections!=="boolean" || !["normal","high"].includes(String(minimum)) ||
      !hour(quiet_from) || !hour(quiet_to) || (quiet_from===null)!==(quiet_to===null) || (quiet_from!==null && quiet_from===quiet_to) ||
      typeof revision!=="number" || !Number.isSafeInteger(revision) || revision<0) return reply({},400);
    if (asset==="btc" && security_advisories) return reply({error:"Bitcoin Core 보안 공지는 날짜 단위로 피드에 제공됩니다."},400);
    const enabled=eventRadarSourceIds();
    const releaseSource=asset==="btc"?"bitcoin_core":asset==="eth"?"geth_releases":releaseProjects.some(p=>p.asset===asset)?"project_"+asset:null;
    if (releases && (!releaseSource || !enabled.includes(releaseSource)) || security_advisories && (asset!=="eth" || !enabled.includes("geth_security")) ||
        exchange_incidents && !enabled.includes("coinbase_status")) return reply({error:"이 종목에서 제공하는 알림 유형을 선택해 주세요."},400);
    if (factor_alerts && !enabled.some(s=>Object.hasOwn(supplySources,s) && (asset===supplySources[s] || asset==="binance-"+supplySources[s])) && !((asset==="xrp" && enabled.includes("xrp_escrows") && process.env.EVENT_RADAR_XRPL_RPC_URL) ||
        (asset==="arb" && enabled.includes("arb_vesting_releases")) || (asset==="atom" && enabled.includes("atom_gov")))) return reply({error:"현재 이 종목의 요인 알림 수집이 연결되지 않았습니다."},400);
    if (upbit_alerts && !enabled.includes("upbit_notices") || binance_alerts && !enabled.includes("binance_notices")) return reply({},400);
    if (bithumb_alerts && !enabled.includes("bithumb_notices")) return reply({},400);
    if ((upbit_alerts || binance_alerts || bithumb_alerts || factor_alerts || releases || corrections || security_advisories || exchange_incidents) && !actor.isPaid) return reply({},403);
    const result=await supabaseAdminRpc<string>(listingPrefs?"set_event_radar_preferences_v5":bithumb_alerts!==undefined?"set_event_radar_preferences_v4":factor_alerts===undefined?"set_event_radar_preferences_v2":"set_event_radar_preferences_v3",{...(listingPrefs?{p_upbit:upbit_alerts,p_binance:binance_alerts}:{}),...(bithumb_alerts===undefined?{}:{p_bithumb:bithumb_alerts}),...(factor_alerts===undefined?{}:{p_factors:factor_alerts}),p_owner:actor.userId,p_asset:asset,p_releases:releases,p_corrections:corrections,p_minimum:minimum,p_quiet_from:quiet_from,p_quiet_to:quiet_to,p_revision:revision,p_security:security_advisories,p_incidents:exchange_incidents});
    return reply({saved:result==="ok"}, result==="ok" ? 200 : result==="conflict" ? 409 : 403);
  } catch { return reply({},503); }
}
export {settings as GET,settings as PATCH};
