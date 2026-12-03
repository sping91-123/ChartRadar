import { eventRadarEnabled } from "@/lib/eventRadar";
import { isUuid } from "@/lib/perpetualMonitor";
import { readJsonBodyLimited } from "@/lib/server/rateLimit";
import { getRequestEntitlement } from "@/lib/server/requestEntitlement";
import { supabaseAdminRpc } from "@/lib/server/supabaseAdmin";

export async function POST(request: Request) {
  const empty=(status:number)=>new Response(null,{status,headers:{"Cache-Control":"private, no-store"}});
  if (!eventRadarEnabled()) return empty(404);
  const actor=await getRequestEntitlement(request,"crypto");
  if (!actor.userId) return empty(401);
  if (actor.state==="deletion_pending" || actor.state==="unavailable") return empty(403);
  const body=await readJsonBodyLimited<{id?:string;receipt?:string;kind?:string;observedAt?:string}>(request,512);
  if (!body.ok || !body.value || !isUuid(body.value.id ?? "") || !isUuid(body.value.receipt ?? "") ||
    !["received","opened"].includes(body.value.kind ?? "")) return empty(400);
  const seen=body.value.observedAt;
  if (seen!==undefined && (typeof seen!=="string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(seen) || !Number.isFinite(Date.parse(seen)))) return empty(400);
  try {
    const saved=await supabaseAdminRpc<boolean>("ack_event_radar_callback",{p_owner:actor.userId,p_id:body.value.id,p_secret:body.value.receipt,p_kind:body.value.kind,p_observed:seen??null});
    return empty(saved ? 204 : 404);
  } catch { return empty(503); }
}
