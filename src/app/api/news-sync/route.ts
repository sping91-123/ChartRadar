import { NextResponse } from "next/server";
import { runNewsImpactSync } from "@/lib/server/news/newsImpactSync";

import { runEventCycle } from "../../../../scripts/event-radar-cycle.mjs";
import { eventRadarEnabled } from "@/lib/eventRadar";
import { supabaseAdminRpc } from "@/lib/server/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, {
      status: 401,
      headers: { "Cache-Control": "private, no-store, max-age=0" }
    });
  }
  const [legacy, radar]=await Promise.allSettled([runNewsImpactSync(),eventRadarEnabled() ?
    runEventCycle({rpc:(name,payload)=>supabaseAdminRpc(name,payload,{timeoutMs:15000})}) : Promise.resolve(null)]);
  const result=legacy.status==="fulfilled"?legacy.value:{status:"failed"};
  const events=radar.status==="fulfilled"?radar.value:{ok:false};
  const status=result.status==="failed" || events?.ok===false ? 500 : result.status==="unconfigured" && !events ? 503 : 200;
  return NextResponse.json({ ok: status === 200, ...result,events }, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" }
  });
}
