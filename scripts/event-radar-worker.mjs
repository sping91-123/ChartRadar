import { setTimeout as sleep } from "node:timers/promises";
import { fillNoticeFrames } from "./event-bithumb-prices.mjs";
import { runEventCycle } from "./event-radar-cycle.mjs";
import { fillEquityDaily } from "./event-equity-daily.mjs";
import { eventRadarSourceIds } from "../src/lib/eventRadar.ts";

const url = new URL(process.env.EVENT_RADAR_DEV_SUPABASE_URL || "http://127.0.0.1:54321");
const serviceKey = process.env.EVENT_RADAR_DEV_SERVICE_KEY;
if (process.env.EVENT_RADAR_MODE!=="local" || process.env.VERCEL || !["127.0.0.1","localhost","[::1]"].includes(url.hostname) || !["http:","https:"].includes(url.protocol) ||
    !serviceKey || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
  throw new Error("Set EVENT_RADAR_DEV_SUPABASE_URL to a local Supabase gateway and set its EVENT_RADAR_DEV_SERVICE_KEY.");
}
async function rpc(name, payload) {
  const res = await fetch(new URL("/rest/v1/rpc/"+name,url), { method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { apikey: serviceKey, Authorization: "Bearer "+serviceKey, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  if (!res.ok) throw new Error("Local database RPC "+name+" (HTTP "+res.status+")");
  return res.json();
}
const repeat = process.argv.includes("--watch");
const venueSources=eventRadarSourceIds().filter(id=>["upbit_notices","binance_notices","bithumb_notices"].includes(id));
async function nextCycleDelay() {
  const fallback=300000;
  if (!venueSources.length) return fallback;
  try {
    const state=new URL("/rest/v1/event_radar_source_state",url);
    state.search=new URLSearchParams({select:"next_attempt_at",id:"in.("+venueSources.join(",")+")",order:"next_attempt_at.asc.nullslast",limit:"1"}).toString();
    const response=await fetch(state,{redirect:"error",signal:AbortSignal.timeout(5000),headers:{apikey:serviceKey,Authorization:"Bearer "+serviceKey}});
    if (!response.ok) return fallback;
    const rows=await response.json();
    const due=Date.parse(rows[0]?.next_attempt_at);
    return Number.isFinite(due)?Math.min(fallback,Math.max(15000,due-Date.now()+1000)):fallback;
  } catch {return fallback;}
}
const replayArgument = process.argv.indexOf("--replay-event");
const replayEvent = replayArgument < 0 ? null : process.argv[replayArgument+1];
if (replayArgument >= 0 && (repeat || !replayEvent)) throw new Error("A single development replay requires an event UUID");
const bootstrapEscrows=process.argv.includes("--bootstrap-xrpl");
if (bootstrapEscrows && (repeat || replayEvent)) throw Error("Escrow public-node bootstrap must run once");
// The daily equities queue runs between normal five-minute cycles. PostgreSQL coordinates all workers.
if (repeat && process.env.EVENT_RADAR_US_DAILY_HISTORY==="enabled") {
  const dailySources=eventRadarSourceIds();
  void (async()=>{
    while(true) {
      await sleep(35000);
      try {const result=await fillEquityDaily(rpc,dailySources);if(result.status!=="idle") console.log(JSON.stringify({equityDaily:result}));}
      catch {console.error("Daily equity collection deferred");}
    }
  })();
}
let nextHistoryCheck=0;
const postponement=process.argv.indexOf("--backfill-binance-postponement");
const binanceArticle=process.argv.indexOf("--backfill-binance-notice");
const upbitPage=process.argv.indexOf("--backfill-upbit-page");
const binancePage=process.argv.indexOf("--backfill-binance-page");
const venuePage=Math.max(upbitPage,binancePage);
if (upbitPage>=0 && binancePage>=0) throw Error("Select one historical venue at a time");
const arbBlock=process.argv.indexOf("--backfill-arb-release");
if (arbBlock>=0) {
  if (repeat || replayEvent || bootstrapEscrows || binanceArticle>=0 || venuePage>=0 || postponement>=0) throw Error("Historical Arbitrum block must run separately");
  const {collectArbReleases}=await import("./event-arb-releases.mjs");
  const data=await collectArbReleases({},Date.now(),fetch,Number(process.argv[arbBlock+1]));
  for (const item of data.items) {
    const saved=await rpc("store_event_radar_fact",{p_source:"arb_vesting_releases",p_item:item,p_seen:new Date().toISOString()});
    console.log("Historical ARB release",item.externalId,item.published,item.facts.amount,saved);
  }
  if (!data.items.length) console.log("No ARB release in the selected finalized block");
} else if (binanceArticle>=0) {
  if (repeat || replayEvent || bootstrapEscrows || venuePage>=0 || postponement>=0) throw Error("Historical Binance backfill must run separately");
  const {historicalBinanceNotice,binanceNoticeIdentities}=await import("./event-exchange-listings.mjs");
  const directory=binanceNoticeIdentities(await rpc("read_binance_notice_directory",{}));
  const item=await historicalBinanceNotice(process.argv[binanceArticle+1],directory);
  const status=await rpc("store_event_radar_fact",{p_source:"binance_notices",p_item:item,p_seen:new Date().toISOString()});
  console.log("Historical Binance notice",item.externalId,item.assets,status);
} else if (venuePage>=0) {
  if (repeat || replayEvent || bootstrapEscrows || postponement>=0) throw Error("Historical venue pages must run separately");
  const {collectUpbit,collectBinance,upbitNoticeIdentities,binanceNoticeIdentities}=await import("./event-exchange-listings.mjs");
  const venue=binancePage>=0?"binance":"upbit";
  const entries=await rpc("read_"+venue+"_notice_directory",{});
  const directory=binancePage>=0?binanceNoticeIdentities(entries):upbitNoticeIdentities(entries);
  const collect=binancePage>=0?collectBinance:collectUpbit;
  const result=await collect({},Date.now(),fetch,directory,Number(process.argv[venuePage+1]));
  const counts={};
  for (const item of result.items) {
    const status=await rpc("store_event_radar_fact",{p_source:venue+"_notices",p_item:item,p_seen:new Date().toISOString()});
    counts[status]=(counts[status]??0)+1;
  }
  console.log("Historical venue notice page",venue,process.argv[venuePage+1],counts);
} else if (postponement>=0) {
  if (repeat || replayEvent || bootstrapEscrows) throw Error("Historical listing backfill must run separately");
  const {historicalBinancePostponement}=await import("./event-exchange-listings.mjs");
  const items=await historicalBinancePostponement(process.argv[postponement+1]);
  for (const item of items) {
    const result=await rpc("store_event_radar_fact",{p_source:"binance_notices",p_item:item,p_seen:new Date().toISOString()});
    console.log("Historical Binance listing",item.externalId,result);
  }
} else do {
  try {
    const result=await runEventCycle({rpc,replayEvent,bootstrapEscrows});
    console.log(JSON.stringify({at:new Date().toISOString(),...result}));
    for (const {source} of result.sources.filter(s=>!replayEvent && ["bithumb_notices","upbit_notices","binance_notices"].includes(s.source))) {
      try {console.log(JSON.stringify({at:new Date().toISOString(),source,candleFrames:await fillNoticeFrames(rpc,source)}));}
      catch {console.error(source+" price collection deferred");}
    }
    if (repeat && Date.now()>=nextHistoryCheck) {
      nextHistoryCheck=Date.now()+3600000;
      try {
        const { backfillRecentEvents }=await import("./event-chart-history.mjs");
        await backfillRecentEvents();
      } catch(error) {
        const retry=Date.parse(error?.retryAt??"");
        if (Number.isFinite(retry)) nextHistoryCheck=Math.max(nextHistoryCheck,retry);
        console.error("Event chart history deferred until",new Date(nextHistoryCheck).toISOString());
      }
    }
    if (!result.ok && !repeat) process.exitCode=1;
  } catch { console.error("Event cycle unavailable"); if (!repeat) process.exitCode=1; }
  if (repeat) await sleep(await nextCycleDelay());
} while (repeat);
