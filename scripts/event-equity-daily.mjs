import { issuers } from "../src/lib/eventRadar.ts";
import { jsonRequest } from "./event-radar-sources.mjs";

import { radarPriceAllowed } from "../src/lib/eventRadar.ts";
const endpoint="https://getmarkethistory.com/api/v1";
// SEC-listed venues for the original issuers, whose saved asset IDs predate the exchange field.
const nasdaq=new Set("NVDA AAPL MSFT GOOGL AMZN META TSLA AVGO AMD MU ASML INTC QCOM NFLX WMT COST PEP SHOP".split(" "));
const nyse=new Set("TSM ORCL CRM DIS JPM BAC V MA KO LLY JNJ UNH NVO CVX XOM TTE BHP GE CAT BA".split(" "));
const alternateNames={GOOGL:"Alphabet",AMD:"Advanced Micro Devices",TSM:"Taiwan Semiconductor",ASML:"ASML",
  DIS:"Walt Disney",XOM:"ExxonMobil Holdings",GE:"GE Aerospace",JNJ:"Johnson Johnson",TTE:"TotalEnergies"};
const clock=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
function fail(code) {throw Object.assign(Error(code),{code});}
function words(name) {
  return name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/\/(?:de|new|md|pa|oh)\/?$/i,"")
    .replace(/['’]/g,"").replace(/[^a-z0-9]+/g," ").trim().replace(/^the /,"").replace(/\b(?:incorporated|inc|corp|corporation|plc|ltd|limited|co|company|sa|se|nv)\b/g," ").replace(/\s+/g," ").trim();
}
export function checkEquityContract(data,issuer) {
  const contract=data?.contract,ticker=issuer.symbol;
  const exchange=issuer.exchange?.toUpperCase()??(nasdaq.has(ticker)?"NASDAQ":nyse.has(ticker)?"NYSE":null);
  const name=words(String(contract?.name??"")),expected=words(alternateNames[ticker]??issuer.alias);
  if (data?.dataset!=="stocks/us" || data.ticker!==ticker || contract?.asset_class!=="us_equity" || contract.status!=="active"
      || !exchange || contract.exchange!==exchange || !expected || /\b(?:warrants?|preferred|leveraged|inverse|etfs?|notes|options)\b/.test(name)
      || !(name===expected || name.startsWith(expected+" "))
      || !data.bars?.timeframes?.some(f=>f.feed==="consolidated" && f.venue==="US consolidated tape")) fail("identity_mismatch");
}
export async function collectEquityDaily(issuer,now=Date.now(),fetcher=fetch) {
  const symbol=issuer.symbol;
  if (!/^[A-Z]{1,8}$/.test(symbol)) fail("identity_mismatch");
  const meta=await jsonRequest(endpoint+"/stocks/us/"+symbol,{},fetcher,now,70000);
  checkEquityContract(meta.data,issuer);
  const {data,res}=await jsonRequest(endpoint+"/bars/stocks/us/"+symbol+"/1d?format=json&feed=consolidated&hours=regular&adjust=raw",{},fetcher,now,180000);
  const through=Date.parse(res.headers.get("x-data-through")??"");
  if (!Number.isFinite(through) || through>now || res.headers.get("x-feed")!=="consolidated" || res.headers.get("x-hours")!=="regular"
      || !Array.isArray(data?.bars) || data.next_cursor!==null || data.count!==data.bars.length || !data.count || data.count>100) fail("invalid_daily_series");
  const today=clock.format(now).slice(0,10),latest=clock.format(through).slice(0,10);
  let previous="",instrument;
  const days=[];
  for (const row of data.bars) {
    const at=Date.parse(row.timestamp);
    if (!Number.isFinite(at)) fail("invalid_daily_time");
    const local=clock.format(at),day=local.slice(0,10);
    if (!local.endsWith("00:00:00") || day<=previous || day>=today || day>latest || [0,6].includes(new Date(day+"T12:00:00Z").getUTCDay())
        || row.symbol!==symbol || !Number.isSafeInteger(row.symbol_id) || row.symbol_id<=0 || instrument!==undefined && row.symbol_id!==instrument) fail("invalid_daily_identity");
    previous=day;instrument=row.symbol_id;
    if (row.is_gap===true) continue;
    if (row.is_gap!==false || row.gap_fill_method!==0 || !Number.isSafeInteger(row.trade_count) || row.trade_count<=0 ||
      !Number.isSafeInteger(row.volume) || row.volume<=0 || ![row.open,row.high,row.low,row.close].every(p=>typeof p==="number" && Number.isFinite(p) && p>0) ||
      row.low>Math.min(row.open,row.close) || row.high<Math.max(row.open,row.close)) fail("invalid_traded_close");
    days.push({day,close:row.close});
  }
  if (!days.length) fail("missing_daily_trades");
  return {instrument,through:new Date(through).toISOString(),days};
}

export async function fillEquityDaily(rpc,sources,env=process.env) {
  if (env.EVENT_RADAR_US_DAILY_HISTORY!=="enabled" || !radarPriceAllowed("market_history","storage",env)) return {status:"off"};
  const selected=sources.filter(s=>s.startsWith("filings_") && !s.startsWith("filings_etp_"));
  if (!selected.length) return {status:"off"};
  const job=await rpc("claim_event_equity_daily",{p_sources:selected});
  if (!job) return {status:"idle"};
  let result;
  try {
    const issuer=issuers.find(i=>i.asset===job.asset && i.cik===job.cik && selected.includes("filings_"+i.asset));
    if (!issuer) fail("identity_mismatch");
    result=await collectEquityDaily(issuer);
  } catch (error) {
    result={error:/^[a-z0-9_]{1,45}$/.test(error.code??"")?error.code:"daily_source_unavailable",retryAt:error.retryAt??null};
  }
  const finish=p_result=>rpc("finish_event_equity_daily",{p_asset:job.asset,p_lease:job.lease,p_result});
  let saved;
  try {saved=await finish(result);}
  catch {
    result={error:"daily_storage_failed"};
    saved=await finish(result);
  }
  return {status:saved?result.error??"stored":"lease_or_identity_changed",asset:job.asset,days:result.days?.length??0};
}
