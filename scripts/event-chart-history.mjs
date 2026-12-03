import { historicalPool } from "./event-radar-sources.mjs";
import { pathToFileURL } from "node:url";
import { fiveMinutes, traceRange } from "../src/lib/eventPriceTrace.ts";
import { setTimeout as wait } from "node:timers/promises";

const base = new URL(process.env.EVENT_RADAR_DEV_SUPABASE_URL);
if (process.env.EVENT_RADAR_MODE!=="local" || process.env.VERCEL || base.origin!==process.env.NEXT_PUBLIC_SUPABASE_URL ||
    base.protocol!=="http:" || !["localhost","127.0.0.1"].includes(base.hostname)) throw Error("Development database required");
const key=process.env.EVENT_RADAR_DEV_SERVICE_KEY;
if (!key) throw Error("Development database key required");
async function db(path, body) {
  const res=await fetch(new URL("/rest/v1/"+path,base),{method:body?"POST":"GET",redirect:"error",
    signal:AbortSignal.timeout(12000),headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},
    ...(body?{body:JSON.stringify(body)}:{})});
  if (!res.ok) throw Error("Local database HTTP "+res.status);
  return res.text().then(text=>text?JSON.parse(text):null);
}
export async function backfillRecentEvents() {
  for (const asset of ["btc","eth"]) {
    const feed=await db("rpc/event_radar_feed_v2",{p_asset:asset,p_event:null,p_limit:3,p_details:false,
      p_sources:["bitcoin_core","geth_releases","bitcoin_security","geth_security","coinbase_status","midgard_"+asset]});
    if (!feed.sources.some(s=>s.id==="midgard_"+asset)) continue;
    for (const event of feed.releases.filter(r=>!r.facts.dateOnly)) {
      const range=traceRange("published",Date.parse(event.publishedAt));
      const end=Math.min(range.end,Math.floor(Date.now()/fiveMinutes)*fiveMinutes);
      const query=new URLSearchParams({select:"end_at",asset_id:"eq."+asset,order:"end_at.asc",limit:"1000"});
      query.append("end_at","gt."+new Date(range.start).toISOString());
      query.append("end_at","lte."+new Date(end).toISOString());
      if (end<=range.start) continue;
      const saved=await db("event_radar_pool_windows?"+query);
      if (new Set(saved.map(w=>w.end_at)).size===(end-range.start)/fiveMinutes) continue;
      const rows=await historicalPool(asset,event.publishedAt);
      const observed=new Date().toISOString();
      for (const row of rows) await db("rpc/store_event_pool_for_asset",{p_asset:asset,p_window:{...row,observed}});
      console.log(asset,event.id,event.publishedAt,rows.length+" closed windows",observed);
      await wait(700);
    }
  }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await backfillRecentEvents();
