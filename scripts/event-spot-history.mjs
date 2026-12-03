import { setTimeout as wait } from "node:timers/promises";
import { referenceAssets,spotVenues } from "../src/lib/eventSpotHistory.ts";
import { readSpotBars } from "./event-bithumb-prices.mjs";

import { radarPriceAllowed } from "../src/lib/eventRadar.ts";
export async function fillSpotHistory(rpc,sources,limit=8,env=process.env) {
  sources=sources.filter(s=>!s.endsWith("_notices") || radarPriceAllowed(s.split("_")[0],"storage",env));
  const venues=Object.keys(spotVenues).filter(venue=>sources.includes(venue+"_notices"));
  if (!venues.length) return {};
  const scheduled=await rpc("schedule_event_spot_weeks",{p_sources:sources,p_reference_assets:venues.includes("binance")?referenceAssets:[]});
  const stats={scheduled};
  await Promise.all(venues.map(async venue=>{
    const summary={checked:0,bars:0,failed:0};
    let uncertain;
    stats[venue]=summary;
    for(let i=0;i<limit;i++) {
      const job=await rpc("claim_event_spot_week",{p_venue:venue});
      if (!job) break;
      let bars=[],error=null,retry=null;
      try {
        if (["upbit","binance"].includes(venue) && !uncertain) uncertain=new Set((await rpc("read_"+venue+"_notice_directory",{})).filter(r=>r.conflict).map(r=>r.asset_id));
        if (uncertain?.has(job.asset)) throw Object.assign(Error("identity_unconfirmed"),{code:"identity_unconfirmed"});
        bars=await readSpotBars({venue,asset:job.asset,quote:job.quote,start:Date.parse(job.start),end:Date.parse(job.end),minutes:60});}
      catch (err) {
        error=err.code==="identity_unconfirmed" || /^http_[0-9]{3}$/.test(err.code??"")?err.code:"invalid_or_missing_candles";
        retry=err.retryAt??null;
        if (["http_404","http_400","identity_unconfirmed"].includes(error)) retry=new Date(Date.now()+86400000).toISOString();
      }
      const saved=await rpc("finish_event_spot_week",{p_lease:job.lease,p_end:job.end,p_bars:bars,p_error:error,p_retry:retry});
      if (!saved) break;
      if (error) summary.failed++; else {summary.checked++;summary.bars+=bars.length;}
      if (error==="http_429" || error==="http_403") break;
      if (i+1<limit) await wait(350);
    }
  }));
  return stats;
}
