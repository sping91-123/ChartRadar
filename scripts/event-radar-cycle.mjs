import { collectPool,collectReleases } from "./event-radar-sources.mjs";
import { collectGethAdvisories,collectIncidents,collectBitcoinAdvisories,collectCftc,collectAdvisoryReferences,collectFunding } from "./event-radar-official.mjs";
import { analyzeNext } from "./event-radar-analysis.mjs";
import { sendTestNotice,sendPublishedNotices } from "./event-radar-delivery.mjs";
import { issuers,secCurrentForms,quarterlyIssuers,ownershipIssuers,releaseProjects,eventRadarSourceIds } from "../src/lib/eventRadar.ts";

import {collectLargeSwaps,collectEarnings,collectBitcoinConfirmations,collectTokenActions} from "./event-radar-reference.mjs";

import { collectCurrentFilings } from "./event-sec-current.mjs";
import { collectFilings, collectProject } from "./event-radar-universe.mjs";
import { setTimeout as delay } from "node:timers/promises";

import { collectSui,collectStake,collectGovernance,collectMonetary,collectBls,etpIssuers,collectEtp } from "./event-radar-factors.mjs";
import { collectFoundationUnlock } from "./event-foundation-unlocks.mjs";
import { collectOptimismSupply } from "./event-optimism-supply.mjs";
import { collectArbReleases } from "./event-arb-releases.mjs";
import { collectArbVesting } from "./event-radar-arb-vesting.mjs";
import { collectEscrows } from "./event-radar-escrow.mjs";
import { collectCliffs } from "./event-radar-cliffs.mjs";
import { collectBithumb } from "./event-radar-bithumb.mjs";
import { fillEquityHistory } from "./event-equity-history.mjs";
import { fillEquityDaily } from "./event-equity-daily.mjs";
import { fillSpotHistory } from "./event-spot-history.mjs";
import { fillNoticeFrames } from "./event-bithumb-prices.mjs";
import { collectBinanceDirectory } from "./event-binance-directory.mjs";
import { collectUpbitDirectory } from "./event-upbit-directory.mjs";
import { collectUpbit, collectBinance, binanceNoticeIdentities, upbitNoticeIdentities } from "./event-exchange-listings.mjs";
import { collectReportedQuarters } from "./event-sec-results.mjs";
import { collectOwnership } from "./event-sec-ownership.mjs";
const collectors={
  ...Object.fromEntries(Object.keys(secCurrentForms).map(id=>[id,state=>collectCurrentFilings(id,state)])),
  ...Object.fromEntries(ownershipIssuers.map(i=>["ownership_"+i.asset,state=>collectOwnership(i,state)])),
  ...Object.fromEntries(quarterlyIssuers.map(i=>["earnings_"+i.asset,state=>collectReportedQuarters(i,state)])),
  binance_directory:collectBinanceDirectory,upbit_directory:collectUpbitDirectory,upbit_notices:collectUpbit,binance_notices:collectBinance,
  bithumb_notices:collectBithumb,
  baby_unlocks:state=>collectFoundationUnlock("baby",state),tia_unlocks:state=>collectFoundationUnlock("tia",state),op_foundation_supply:collectOptimismSupply,
  arb_vesting_releases:collectArbReleases,arb_vesting:collectArbVesting,xrp_escrows:collectEscrows, sui_supply:collectSui, avax_stake:collectStake, atom_gov:collectGovernance,
  bls_macro:collectBls,fed_monetary:collectMonetary, tokenomist_cliffs:collectCliffs,
  ...Object.fromEntries(etpIssuers.map(i=>["filings_etp_"+i.symbol.toLowerCase(),state=>collectEtp(i,state)])),
  ...Object.fromEntries(issuers.map(i=>["filings_"+i.asset,state=>collectFilings(i,state)])),
  ...Object.fromEntries(releaseProjects.map(p=>["project_"+p.asset,state=>collectProject(p,state)])),
  bitcoin_chain:collectBitcoinConfirmations,xstocks_nvda:collectTokenActions,
  dydx_funding:collectFunding,geth_citations:collectAdvisoryReferences,sec_nvda:collectEarnings,midgard_actions:collectLargeSwaps,
  bitcoin_core:collectReleases,geth_releases:state=>collectReleases(state,Date.now(),fetch,"eth"),
  bitcoin_security:collectBitcoinAdvisories,geth_security:collectGethAdvisories,coinbase_status:collectIncidents,
  midgard_btc:collectPool,midgard_eth:state=>collectPool(state,Date.now(),fetch,"eth"),cftc_tff:collectCftc
};
export async function runEventCycle({rpc,replayEvent=null,env=process.env,adapters=collectors,notify,bootstrapEscrows=false}) {
  const sources=eventRadarSourceIds(env).filter(id=>id!=="xrp_escrows" || env.EVENT_RADAR_XRPL_RPC_URL || bootstrapEscrows);
  if (!sources.length) return {ok:true,sources:[],inbox:0,delivery:"off",analysis:"off"};
  if (replayEvent && (env.EVENT_RADAR_MODE!=="local" || env.VERCEL)) throw new Error("replay_is_local_only");
  let inbox=0;
  const dispatch=notify??(()=>env.EVENT_RADAR_MODE==="local"?sendTestNotice(rpc,{replayEvent,env}):sendPublishedNotices(rpc,sources,env));
  let earlyDelivery=null;
  let additionalInbox=false;
  function startDispatch() {
    if (!earlyDelivery) earlyDelivery=Promise.resolve().then(dispatch).catch(()=>"failed");
    return earlyDelivery;
  }
  async function deliverInbox() {
    const count=await rpc("deliver_event_radar_inbox",{p_sources:sources});
    inbox+=count;
    if (count>0 && !replayEvent) {
      if (earlyDelivery) additionalInbox=true;
      else startDispatch();
    }
  }
  async function collect(source) {
    try {
      const state=await rpc("claim_event_radar_source",{p_source:source});
      if (!state) return {source,status:"deferred"};
      let result;
      try {
        if (adapters[source]===collectUpbit && sources.includes("upbit_directory")) {
          const directory=await rpc("read_upbit_notice_directory",{});
          result=await collectUpbit(state,Date.now(),fetch,upbitNoticeIdentities(directory));
        } else if (adapters[source]===collectBinance && sources.includes("binance_directory")) {
          const directory=await rpc("read_binance_notice_directory",{});
          result=await collectBinance(state,Date.now(),fetch,binanceNoticeIdentities(directory));
        } else result=bootstrapEscrows && source==="xrp_escrows"?await collectEscrows(state,Date.now(),fetch,{bootstrap:true}):await adapters[source](state);
        result.observed=new Date().toISOString();
        if (["baby_unlocks","tia_unlocks","op_foundation_supply"].includes(source)) {
          const previous=Date.parse(state.lastSuccess??"");
          for (const item of result.items) item.live=Number.isFinite(previous) && previous>=Date.now()-8*3600000 &&
            (item.facts.observationOnly || Date.parse(item.updated)>=previous);
        }
        if (["midgard_btc","midgard_eth"].includes(source)) for (const item of result.items) item.observed=result.observed;
      } catch (error) {
        const code=error?.name==="TimeoutError" ? "source_timeout"
          : typeof error?.code==="string" && /^[a-z0-9_]{1,60}$/.test(error.code) ? error.code : "source_unavailable";
        result={error:code,retryAt:error?.retryAt??new Date(Date.now()+300000).toISOString()};
      }
      let saved;
      try {saved=await rpc("finish_event_radar_source",{p_source:source,p_lease:state.lease,p_result:result});}
      catch {
        await rpc("finish_event_radar_source",{p_source:source,p_lease:state.lease,p_result:{error:"storage_failed",retryAt:new Date(Date.now()+300000).toISOString()}});
        return {source,status:"storage_failed"};
      }
      if (!saved) return {source,status:"lease_expired"};
      const recentFiling=(source.startsWith("filings_") || source.startsWith("ownership_")) && !source.startsWith("filings_etp_") && result.items?.some(item=>Date.parse(item.at)>=Date.now()-3600000);
      if ((recentFiling || source.startsWith("project_") || ["arb_vesting_releases","baby_unlocks","tia_unlocks","op_foundation_supply","upbit_notices","binance_notices","bithumb_notices","xrp_escrows","atom_gov","bitcoin_core","geth_releases","bitcoin_security","geth_security","coinbase_status"].includes(source)) && result.items?.length) {
        try {await deliverInbox();} catch {return {source,status:"inbox_failed",items:result.items.length};}
      }
      return {source,status:result.error??(result.gap?"partial":"stored"),items:result.items?.length??0,
        ...(source==="atom_gov" && result.transport?{transport:result.transport,blockHeight:result.blockHeight}:{})};
    } catch { return {source,status:"database_error"}; }
  }
  // Independent provider queues. Claim just before collection so leases do not expire waiting in line.
  async function sequence(ids) {
    const results=[];
    let cooling=false;
    for (const id of ids) {
      if (cooling) {results.push({source:id,status:"deferred"});continue;}
      const row=await collect(id);
      results.push(row);
      cooling=["http_403","http_429"].includes(row.status);
      if (row.status!=="deferred") await delay(350);
    }
    return results;
  }
  const github=["baby_unlocks","tia_unlocks","bitcoin_core","geth_releases","geth_security","geth_citations",...sources.filter(id=>id.startsWith("project_"))].filter(id=>sources.includes(id));
  const current=Object.keys(secCurrentForms).filter(id=>sources.includes(id));
  const edgar=["sec_nvda",...sources.filter(id=>id.startsWith("filings_")),...sources.filter(id=>id.startsWith("earnings_")),...sources.filter(id=>id.startsWith("ownership_"))].filter(id=>sources.includes(id));
  const upbit=sources.filter(s=>s==="upbit_directory" || s==="upbit_notices").sort();
  const binance=sources.filter(s=>s==="binance_directory" || s==="binance_notices").sort();
  async function collectEdgar(){
    const indexes=await sequence(current);
    if (!edgar.length || indexes.some(row=>["http_403","http_429"].includes(row.status))) return indexes;
    let due;
    try {
      due=await rpc("due_event_sec_sources",{p_sources:edgar,p_limit:env.EVENT_RADAR_MODE==="local"?40:28});
      if (!Array.isArray(due)) throw Error("invalid_sec_schedule");
    } catch {
      return indexes.concat(edgar.map(source=>({source,status:"schedule_failed"})));
    }
    return indexes.concat(await sequence(due.filter(id=>edgar.includes(id))));
  }
  const batches=await Promise.all([
    Promise.all(sources.filter(id=>!github.includes(id) && !current.includes(id) && !edgar.includes(id) && !upbit.includes(id) && !binance.includes(id)).map(collect)),
    collectEdgar(),sequence(github),sequence(upbit),sequence(binance)
  ]);
  const results=batches.flat();
  await deliverInbox();
  let delivery=await startDispatch();
  if (additionalInbox && !["failed","unknown","retry_pending"].includes(delivery)) {
    const trailing=await Promise.resolve().then(dispatch).catch(()=>"failed");
    if (delivery!=="accepted" || ["failed","unknown","retry_pending"].includes(trailing)) delivery=trailing;
  }
  const analysis=await analyzeNext(rpc,sources,env);
  // Hosted cron has a bounded candle budget. The local worker drains a larger batch.
  const candleFrames={};
  if (env.EVENT_RADAR_MODE==="published") {
    for (const source of sources.filter(s=>["bithumb_notices","upbit_notices","binance_notices"].includes(s))) {
      try { candleFrames[source]=await fillNoticeFrames(rpc,source,1,env); }
      catch { candleFrames[source]={status:"deferred"}; }
    }
  }
  if (!replayEvent && sources.some(id=>["upbit_notices","binance_notices","bithumb_notices"].includes(id))) {
    try {candleFrames.hourly=await fillSpotHistory(rpc,sources,env.EVENT_RADAR_MODE==="local"?8:1,env);}
    catch {candleFrames.hourly={status:"deferred"};}
  }
  if (!replayEvent && sources.some(s=>s.startsWith("filings_") || s.startsWith("ownership_"))) {
    try {candleFrames.equityDaily=await fillEquityDaily(rpc,sources,env);} catch {candleFrames.equityDaily={status:"deferred"};}
    try {candleFrames.equities=await fillEquityHistory(rpc,sources,env,env.EVENT_RADAR_MODE==="local"?4:1);}
    catch {candleFrames.equities={status:"deferred"};}
  }
  return {candleFrames,ok:results.every(r=>["stored","partial","deferred"].includes(r.status)) && !["failed","unknown"].includes(delivery) && (!replayEvent||delivery==="accepted"),sources:results,inbox,delivery,analysis};
}
