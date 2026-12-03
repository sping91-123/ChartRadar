import { NextResponse } from "next/server";
import { eventRadarEnabled, eventRadarSourceIds } from "@/lib/eventRadar";
import { isUuid } from "@/lib/perpetualMonitor";
import { getRequestEntitlement } from "@/lib/server/requestEntitlement";
import { supabaseAdminRpc } from "@/lib/server/supabaseAdmin";

export const dynamic = "force-dynamic";
async function inbox(request:Request) {
  const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store",Vary:"Authorization"}});
  if (!eventRadarEnabled()) return reply({},404);
  const actor=await getRequestEntitlement(request,"crypto");
  if (!actor.userId) return reply({},401);
  if (actor.state==="unavailable") return reply({},503);
  if (actor.state==="deletion_pending") return reply({},403);
  const open=request.method==="POST" ? new URL(request.url).searchParams.get("id") : null;
  if (request.method==="POST" && (!open || !isUuid(open))) return reply({},400);
  try {
    const items=await supabaseAdminRpc("read_event_radar_inbox",{p_owner:actor.userId,p_sources:eventRadarSourceIds(),p_open:open});
    return items===null ? reply({},404) : reply({items});
  } catch {return reply({},503);}
}
export {inbox as GET,inbox as POST};
