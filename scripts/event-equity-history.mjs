import { equityVenue } from "../src/lib/eventEquityHistory.ts";
import { issuers } from "../src/lib/eventRadar.ts";
import { jsonRequest } from "./event-radar-sources.mjs";
import { setTimeout as wait } from "node:timers/promises";

export async function readEquityBars(job,env=process.env,fetcher=fetch,now=Date.now()) {
  const venue=equityVenue(env);
  const issuer=issuers.find(i=>i.asset===job.asset);
  if (!venue || venue!==job.venue || job.quote!=="USD" || !issuer) throw Error("equity_market_unavailable");
  const symbol=issuer.symbol,start=Date.parse(job.start),end=Date.parse(job.end),hour=3600000;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start%hour!==0 || end%hour!==0 || end<=start || end-start>168*hour || end>now) throw Error("invalid_equity_range");
  const url=new URL("https://data.alpaca.markets/v2/stocks/bars");
  url.search=new URLSearchParams({symbols:symbol,timeframe:"1Hour",start:new Date(start).toISOString(),end:new Date(end-1).toISOString(),
    adjustment:"raw",feed:venue.slice(7),asof:"-",sort:"asc",limit:"1000"}).toString();
  const headers={"APCA-API-KEY-ID":env.APCA_API_KEY_ID,"APCA-API-SECRET-KEY":env.APCA_API_SECRET_KEY};
  const {data}=await jsonRequest(url,headers,fetcher,now,120000);
  if (!data.bars || typeof data.bars!=="object" || Array.isArray(data.bars) || data.next_page_token ||
      Object.keys(data.bars).some(key=>key!==symbol)) throw Error("invalid_equity_response");
  const rows=data.bars[symbol]??[];
  if (!Array.isArray(rows) || rows.length>(end-start)/hour) throw Error("invalid_equity_window");
  let previous=-1;
  return rows.map(row=>{
    const at=Date.parse(row.t);
    if (!Number.isFinite(at) || at%hour!==0 || at<start || at>=end || at<=previous || !Number.isFinite(row.c) || row.c<=0 ||
        !Number.isSafeInteger(row.v) || row.v<=0 || !Number.isSafeInteger(row.n) || row.n<=0) throw Error("invalid_equity_bar");
    previous=at;
    return {start:new Date(at).toISOString(),close:row.c,volume:row.v};
  });
}
export async function fillEquityHistory(rpc,sources,env=process.env,limit=4) {
  const venue=equityVenue(env);
  if (!venue) return {status:"unconfigured"};
  const scheduled=await rpc("schedule_event_equity_weeks",{p_sources:sources,p_venue:venue});
  let checked=0;
  for (let i=0;i<limit;i++) {
    const job=await rpc("claim_event_spot_week",{p_venue:venue});
    if (!job) break;
    let bars=[],error=null,retry=null;
    try {bars=await readEquityBars(job,env);}
    catch(err){error=/^http_[0-9]{3}$/.test(err.code??"")?err.code:"invalid_equity_bars";retry=err.retryAt??null;}
    const saved=await rpc("finish_event_spot_week",{p_lease:job.lease,p_end:job.end,p_bars:bars,p_error:error,p_retry:retry});
    if (!saved || error) return {status:error??"lease_expired",scheduled,checked};
    checked++;
    if (i+1<limit) await wait(350);
  }
  return {status:"checked",scheduled,checked};
}
