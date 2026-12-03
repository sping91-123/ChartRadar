import { setTimeout as wait } from "node:timers/promises";
import { fiveMinutes,traceRange } from "../src/lib/eventPriceTrace.ts";
import { isBinanceAsset,isUpbitAsset,eventAssetSymbol } from "../src/lib/eventRadar.ts";
import { jsonRequest } from "./event-radar-sources.mjs";

export async function collectNoticePrices(job,now=Date.now(),fetcher=fetch) {
  const frame=traceRange("published",Date.parse(job.published));
  const end=Math.min(frame.end,Math.floor(now/fiveMinutes)*fiveMinutes);
  const venue=(job.source??"bithumb_notices").split("_")[0];
  try {
    const bars=await readSpotBars({venue,asset:job.asset,quote:job.quote??"KRW",start:frame.start,end,minutes:5},now,fetcher);
    return {end:new Date(end).toISOString(),bars};
  } catch (error) {
    const day=86400000;
    const unavailableMarket=error.code==="http_404" || (venue==="binance" && error.code==="http_400");
    if (now-frame.end>day && unavailableMarket) {
      return {error:error.code,retryAt:new Date(Math.max(now+day,Date.parse(error.retryAt)||0)).toISOString()};
    }
    throw error;
  }
}

import { radarPriceAllowed } from "../src/lib/eventRadar.ts";
export async function readSpotBars({venue,asset,quote,start,end,minutes},now=Date.now(),fetcher=fetch) {
  if (!["binance","bithumb","upbit"].includes(venue) || (!/^[a-z0-9]{1,12}$/.test(asset) && !(venue==="upbit" && isUpbitAsset(asset)) && !(venue==="binance" && isBinanceAsset(asset))) || !/^[A-Z0-9]{1,12}$/.test(quote)) throw Error("invalid_market");
  const step=minutes*60000,count=(end-start)/step;
  if (![5,60].includes(minutes) || !Number.isSafeInteger(count) || count<1 || count>168 || start%step || end>now) throw Error("invalid_range");
  const market=quote+"-"+eventAssetSymbol(asset);
  if (venue==="binance") {
    const url=new URL("https://data-api.binance.vision/api/v3/klines");
    url.search=new URLSearchParams({symbol:eventAssetSymbol(asset)+quote,interval:minutes===60?"1h":"5m",startTime:String(start),endTime:String(end-1),limit:String(count)}).toString();
    const {data}=await jsonRequest(url,{},fetcher,now,100000);
    if (!Array.isArray(data) || data.length>count) throw Error("invalid_klines");
    const bars=[];
    let last=-1;
    for (const row of data) {
      if (!Array.isArray(row) || row.length!==12) throw Error("invalid_kline");
      const [at,,,,price,quantity,until,,trades]=row;
      if (!Number.isSafeInteger(at) || at<start || at%step!==0 || at<=last || until!==at+step-1 || until>=end ||
          !Number.isSafeInteger(trades) || trades<0 || typeof price!=="string" || typeof quantity!=="string" ||
          !Number.isFinite(Number(price)) || Number(price)<=0 || !Number.isFinite(Number(quantity)) || Number(quantity)<0 || !quantity.trim()) throw Error("invalid_kline_values");
      last=at;
      if (trades>0 && Number(quantity)>0) bars.push({start:new Date(at).toISOString(),close:Number(price),volume:Number(quantity)});
    }
    return bars;
  }
  const upbit=venue==="upbit";
  const to=upbit?new Date(end).toISOString():new Date(end+9*3600000).toISOString().slice(0,19);
  const url=new URL("/v1/candles/minutes/"+minutes,upbit?"https://api.upbit.com":"https://api.bithumb.com");
  url.search=new URLSearchParams({market,to,count:String(count)}).toString();
  const {data}=await jsonRequest(url,{},fetcher,now,100000);
  if (!Array.isArray(data) || data.length>count) throw Error("invalid_candles");
  const bars=[];
  const seen=new Set();
  for (const row of data) {
    if (row.market!==market || row.unit!==minutes || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(row.candle_date_time_utc)) throw Error("invalid_candle_identity");
    const at=Date.parse(row.candle_date_time_utc+"Z");
    const kst=new Date(at+9*3600000).toISOString().slice(0,19);
    if (kst!==row.candle_date_time_kst || at%step!==0 || at+step>end || seen.has(at)) throw Error("invalid_candle_time");
    seen.add(at);
    if (at<start) continue;
    const last=Number(row.timestamp), close=row.trade_price, volume=row.candle_acc_trade_volume;
    if (!Number.isFinite(last) || last<at || (upbit?last>now:last>=at+step) || !Number.isFinite(close) || close<=0 || !Number.isFinite(volume) || volume<0) throw Error("invalid_candle_values");
    if (minutes===5 || volume>0) bars.push({start:new Date(at).toISOString(),close,volume});
  }
  return bars;
}
export async function fillNoticeFrames(rpc,source,limit=12,env=process.env) {
  if (!radarPriceAllowed(source.split("_")[0],"storage",env)) return {status:"off"};
  let processed=0, bars=0, failed=0;
  let uncertain;
  for (;processed<limit;processed++) {
    const job=source==="bithumb_notices"?await rpc("claim_bithumb_frame",{}):await rpc("claim_listing_frame",{p_source:source});
    if (!job) break;
    let result;
    try {
      if (["upbit_notices","binance_notices"].includes(source) && !uncertain) uncertain=new Set((await rpc("read_"+source.split("_")[0]+"_notice_directory",{})).filter(r=>r.conflict).map(r=>r.asset_id));
      result=uncertain?.has(job.asset)?{error:"identity_unconfirmed",retryAt:new Date(Date.now()+86400000).toISOString()}:await collectNoticePrices(job);
    }
    catch (error) { result={error:/^http_\d{3}$/.test(error.code??"")?error.code:"candle_unavailable",retryAt:error.retryAt}; }
    const saved=await rpc("finish_bithumb_frame",{p_event:job.id,p_asset:job.asset,p_lease:job.lease,p_result:result});
    if (!saved || result.error==="http_429" || result.error==="http_403") return {processed,bars,status:result.error??"lease_expired"};
    if (result.error) failed++;
    bars+=result.bars?.length??0;
    await wait(1050);
  }
  return {processed,bars,failed,status:failed?"partial":"checked"};
}
