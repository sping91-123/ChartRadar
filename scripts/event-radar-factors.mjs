import { readBoundedOfficialResponseText } from "../src/lib/server/news/boundedOfficialResponse.ts";
import { BLS_PUBLIC_API_URL,BLS_SERIES } from "../src/lib/macro/sourceAdapters/bls.ts";
import { collectFilings } from "./event-radar-universe.mjs";
import { jsonRequest } from "./event-radar-sources.mjs";

const suiUrl="https://sui-circulation.suiexplorer.com/api/sui_circulation";
const avaUrl="https://api.avax.network/ext/bc/P";
const hub="https://rest.cosmos.directory/cosmoshub";
const fedUrl="https://www.federalreserve.gov/feeds/press_monetary.xml";
const date = value => new Date(value).toISOString();
export function units(raw,decimals) {
  if (typeof raw!=="string" || !/^\d{1,30}$/.test(raw)) throw Error("invalid_amount");
  const padded=raw.padStart(decimals+1,"0");
  const fraction=padded.slice(-decimals).replace(/0+$/,"");
  return BigInt(padded.slice(0,-decimals)).toString()+(fraction?"."+fraction:"");
}
export function factor(asset,id,tag,url,stamp,details) {
  return {externalId:id,tag,url,published:stamp,updated:stamp,live:false,assets:[asset],
    facts:{kind:"factor",importance:"normal",...details}};
}
export async function readRpc(url,method,params,fetcher=fetch,ripple=false) {
  const payload=ripple?{method,params:[{api_version:2,...params}]}:{jsonrpc:"2.0",id:1,method,params};
  const {data}=await jsonRequest(url,{"Content-Type":"application/json"},(target,options)=>
    fetcher(target,{...options,method:"POST",body:JSON.stringify(payload)}),Date.now(),5*1024*1024);
  if (!data.result || data.error || data.result.error) throw Error("rpc_unavailable");
  return data.result;
}
export function suiPlan(rows,now) {
  if (!Array.isArray(rows) || !rows.length) throw Error("missing_schedule");
  const periods=new Map();
  for (const row of rows) {
    const {year,month,circulatingSupplyValue:value}=row;
    if (!Number.isInteger(year)||year<2023||year>2100||!Number.isInteger(month)||month<1||month>12 ||
        !Number.isFinite(value)||value<0||value>1e10) throw Error("invalid_schedule");
    const key=year*12+month-1;
    if (periods.has(key)) throw Error("duplicate_period");
    periods.set(key,value);
  }
  const items=[];
  for (const [key,amount] of periods) {
    const period=date(Date.UTC(Math.floor(key/12),key%12,1)).slice(0,7);
    const prior=periods.get(key-1);
    items.push(factor("sui",period,period,"https://www.sui.io/token-schedule",date(now),
      {factor:"circulation",status:"plan",period,amount:String(amount),delta:prior===undefined?undefined:String(Math.round((amount-prior)*100)/100),observationOnly:true}));
  }
  return items;
}
export async function collectSui(state,now=Date.now(),fetcher=fetch) {
  const {data,res}=await jsonRequest(suiUrl,state.etag?{"If-None-Match":state.etag}:{},fetcher,now);
  return {items:res.status===304?[]:suiPlan(data,now),snapshotComplete:res.status!==304,etag:res.headers.get("etag")??state.etag};
}
export async function collectStake(_state,now=Date.now(),fetcher=fetch) {
  const {timestamp}=await readRpc(avaUrl,"platform.getTimestamp",{},fetcher);
  if (!(Math.abs(now-Date.parse(timestamp))<900000)) throw Error("stale_chain");
  const {validators}=await readRpc(avaUrl,"platform.getCurrentValidators",{},fetcher);
  if (!Array.isArray(validators)||!validators.length) throw Error("invalid_validators");
  const items=[];
  for (const v of validators) {
    const end=Number(v.endTime)*1000;
    if (!Number.isSafeInteger(end)||end<Date.parse(timestamp)||end>now+30*86400000) continue;
    if (!/^[1-9A-HJ-NP-Za-km-z]{45,55}$/.test(v.txID)||!/^NodeID-[1-9A-HJ-NP-Za-km-z]{20,50}$/.test(v.nodeID)) throw Error("invalid_staker");
    const amount=units(v.stakeAmount??v.weight,9);
    items.push(factor("avax",v.txID,v.nodeID,"https://subnets.avax.network/p-chain/tx/"+v.txID,date(timestamp),
      {factor:"stake",status:"scheduled",effectiveAt:date(end),amount,node:v.nodeID,observationOnly:true}));
  }
  return {items,snapshotComplete:true};
}
const governanceFallback="https://cosmos-rest.publicnode.com";
const rpcError=code=>Object.assign(new Error(code),{code});

export async function collectGovernance(state,now=Date.now(),fetcher=fetch,env=process.env) {
  try { return await readGovernanceAt(hub,state,now,fetcher); }
  catch (error) {
    const temporary=["http_500","http_502","http_503","http_504","governance_head_stale","wrong_governance_height"].includes(error?.code)
      || error?.name==="TimeoutError" || (error instanceof TypeError && error.message==="fetch failed");
    if (env.EVENT_RADAR_COSMOS_FALLBACK!=="publicnode" || !temporary) throw error;
    return readGovernanceAt(governanceFallback,state,now,fetcher);
  }
}

async function readGovernanceAt(endpoint,state,now,fetcher) {
  const {data:block}=await jsonRequest(endpoint+"/cosmos/base/tendermint/v1beta1/blocks/latest",{},fetcher,now,4*1024*1024);
  const head=block?.block?.header;
  if (head?.chain_id!=="cosmoshub-4" || !/^[1-9]\d*$/.test(head.height)) throw rpcError("wrong_governance_chain");
  const headTime=Date.parse(head.time);
  if (!Number.isFinite(headTime) || headTime>now+60000) throw rpcError("invalid_governance_time");
  if (now-headTime>=900000) throw rpcError("governance_head_stale");
  const query="/cosmos/gov/v1/proposals?pagination.reverse=true&pagination.limit=30";
  const {res,data}=await jsonRequest(endpoint+query,{"x-cosmos-block-height":head.height},fetcher,now,5*1024*1024);
  if (res.headers.get("x-cosmos-block-height")!==head.height || !Array.isArray(data.proposals)) throw rpcError("wrong_governance_height");
  const items=data.proposals.map(p=>{
    const status=p.status?.replace("PROPOSAL_STATUS_","").toLowerCase();
    if (!/^\d+$/.test(p.id)||!["deposit_period","voting_period","passed","rejected","failed"].includes(status)||
        !Number.isFinite(Date.parse(p.submit_time))||Date.parse(p.submit_time)>now) throw Error("invalid_proposal");
    const messages=(p.messages??[]).map(m=>m["@type"]).filter(t=>typeof t==="string" && /^\/[\w.]+$/.test(t)).slice(0,10);
    const ends=Date.parse(p.voting_end_time);
    const record=factor("atom",p.id,"제안 "+p.id,hub+"/cosmos/gov/v1/proposals/"+p.id,date(p.submit_time),
      {factor:"governance",status,title:String(p.title||"제안 "+p.id).slice(0,240),messages,
       effectiveAt:ends>Date.parse(p.submit_time)?date(ends):undefined,height:head.height});
    record.updated=date(head.time);
    record.live=Boolean(state.lastSuccess);
    return record;
  });
  const oldest=Math.min(...items.map(r=>Date.parse(r.published)));
  const gap=!!data.pagination?.next_key && Date.parse(state.lastSuccess)<oldest;
  return {items,gap,transport:new URL(endpoint).hostname,blockHeight:head.height,...(gap?{gapFrom:state.lastSuccess,gapUntil:date(oldest)}:{})};
}
function xmlValue(item,tag) {
  const raw=item.match(new RegExp("<"+tag+">([\\s\\S]*?)</"+tag+">"))?.[1]?.trim()??"";
  return raw.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/,"$1").replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/&amp;/g,"&");
}
export async function collectMonetary(state,now=Date.now(),fetcher=fetch) {
  const res=await fetcher(fedUrl,{headers:state.etag?{"If-None-Match":state.etag}:{},signal:AbortSignal.timeout(10000),redirect:"error"});
  if (res.status===304) return {items:[],etag:state.etag};
  if (!res.ok) throw Object.assign(Error("feed_unavailable"),{code:"http_"+res.status});
  const xml=await readBoundedOfficialResponseText(res,{maxBytes:524288,contentType:/xml/i,contentTypeError:"invalid_feed",tooLargeError:"oversize_feed"});
  const items=[];
  for (const [item] of xml.matchAll(/<item>[\s\S]*?<\/item>/g)) {
    const url=xmlValue(item,"link"), title=xmlValue(item,"title"), time=Date.parse(xmlValue(item,"pubDate"));
    const id=/^https:\/\/www\.federalreserve\.gov\/newsevents\/pressreleases\/(monetary\d{8}[a-z])\.htm$/.exec(url)?.[1];
    if (!id || !title || !Number.isFinite(time) || time>now+300000) continue;
    const r=factor("macro",id,id,url,date(time),{factor:"monetary",status:"published",title:title.slice(0,240)});
    r.updated=date(now);
    items.push(r);
  }
  if (!items.length) throw Error("invalid_feed");
  return {items,etag:res.headers.get("etag")};
}
export const etpIssuers=[{asset:"btc",symbol:"IBIT",cik:"0001980994"},{asset:"eth",symbol:"ETHA",cik:"0002000638"}];
export async function collectEtp(issuer,state,now=Date.now(),fetcher=fetch) {
  const result=await collectFilings(issuer,state,now,fetcher);
  return {...result,items:result.items.map(item=>factor(issuer.asset,item.id,issuer.symbol+" "+item.facts.form,item.url,item.at,
    {factor:"etp",status:"filed",fund:issuer.symbol,form:item.facts.form,accession:item.id}))};
}
export async function collectBls(_state,now=Date.now(),fetcher=fetch) {
  const year=new Date(now).getUTCFullYear();
  const params={seriesid:Object.values(BLS_SERIES),startyear:String(year-1),endyear:String(year)};
  const {data}=await jsonRequest(BLS_PUBLIC_API_URL,{"Content-Type":"application/json"},(url,options)=>
    fetcher(url,{...options,method:"POST",body:JSON.stringify(params)}),now);
  if (data?.status!=="REQUEST_SUCCEEDED" || !Array.isArray(data.Results?.series)) throw Error("bls_unavailable");
  const periods=new Map(), seen=new Set();
  for (const line of data.Results.series) {
    if (!params.seriesid.includes(line.seriesID) || seen.has(line.seriesID) || !Array.isArray(line.data)) throw Error("invalid_bls_series");
    seen.add(line.seriesID);
    for (const p of line.data) {
      if (!/^M(0[1-9]|1[0-2])$/.test(p.period)) continue;
      if (typeof p.value==="string" && /^(?:-|–|—|N\/A|NA)?$/i.test(p.value.trim())) continue;
      if (!/^[0-9]{4}$/.test(p.year) || !/^[0-9]+(\.[0-9]+)?$/.test(p.value)) throw Error("invalid_bls_point");
      const period=p.year+"-"+p.period.slice(1);
      if (period>new Date(now).toISOString().slice(0,7)) throw Error("future_bls_point");
      const obs=periods.get(period)??{};
      if (line.seriesID in obs) throw Error("duplicate_bls_period");
      obs[line.seriesID]=p.value;periods.set(period,obs);
    }
  }
  if (seen.size!==params.seriesid.length || !periods.size) throw Error("missing_bls_series");
  return {items:[...periods.keys()].sort().reverse().slice(0,12).map(period=>factor("macro",period,period,"https://www.bls.gov/data/",date(now),
    {factor:"statistics",status:"observed",period,metrics:periods.get(period),observationOnly:true}))};
}
