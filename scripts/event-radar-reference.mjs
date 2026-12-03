import { createHash } from "node:crypto";
import { base58,createBase58check,bech32,bech32m } from "@scure/base";
import { jsonRequest } from "./event-radar-sources.mjs";

const gateway="https://gateway.liquify.com/chain/thorchain_midgard/v2";
const issuer="0001045810";
const sec="https://data.sec.gov";
const day=/^\d{4}-\d{2}-\d{2}$/;
function validDay(value) {
  return day.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
}
const checked58=createBase58check(bytes=>createHash("sha256").update(bytes).digest());
function bitcoinAddress(address) {
  if (typeof address!=="string" || address.length>90) return false;
  try {
    if (/^bc1/i.test(address)) {
      const codec=/^bc1q/i.test(address)?bech32:bech32m;
      const {prefix,words}=codec.decode(address);
      const version=words[0], size=codec.fromWords(words.slice(1)).length;
      return prefix==="bc" && version>=0 && version<=16 && (version===0?[20,32].includes(size):size>=2 && size<=40);
    }
    const bytes=checked58.decode(address);
    return bytes.length===21 && (bytes[0]===0 || bytes[0]===5);
  } catch {return false;}
}
export function quarterEarnings(filings,concept,now=Date.now()) {
  if (String(filings.cik).padStart(10,"0")!==issuer || String(concept.cik).padStart(10,"0")!==issuer ||
    concept.taxonomy!=="us-gaap" || concept.tag!=="EarningsPerShareDiluted") throw new Error("issuer_or_concept_mismatch");
  const recent=filings.filings.recent;
  const items=[];
  for (const [i,accession] of recent.accessionNumber.slice(0,300).entries()) {
    const form=recent.form[i],end=recent.reportDate[i],doc=recent.primaryDocument[i];
    if (!["10-Q","10-Q/A","10-K","10-K/A"].includes(form) || !/^\d{10}-\d{2}-\d{6}$/.test(accession) || !validDay(end) || !/^[\w.-]+\.htm[l]?$/i.test(doc)) continue;
    const rows=concept.units?.["USD/shares"]?.filter(r=>r.accn===accession && r.end===end && r.form===form && typeof r.val==="number" && Number.isFinite(r.val) && validDay(r.start) && (Date.parse(end)-Date.parse(r.start))/86400000>=77 && (Date.parse(end)-Date.parse(r.start))/86400000<=99)??[];
    const values=new Set(rows.map(r=>r.start+"/"+r.val));
    if (values.size!==1) continue;
    const r=rows[0],accepted=recent.acceptanceDateTime[i];
    if (!/(Z|[+-]\d\d:\d\d)$/.test(accepted)||!Number.isFinite(Date.parse(accepted)) || !validDay(accepted.slice(0,10)) || Date.parse(accepted)<Date.parse(end) || Date.parse(accepted)>now+300000) continue;
    items.push({id:accession,subject:"sec:"+issuer,at:new Date(accepted).toISOString(),url:"https://www.sec.gov/Archives/edgar/data/1045810/"+accession.replaceAll("-","")+"/"+doc,
      facts:{cik:issuer,form,accession,start:r.start,end,period:r.fp,unit:"USD/shares",basis:"US-GAAP diluted EPS",actual:r.val,estimate:null}});
    if (items.length>=4) break;
  }
  return items;
}
export async function collectEarnings(state,now=Date.now(),fetcher=fetch) {
  const headers={Accept:"application/json","User-Agent":process.env.NEWS_OFFICIAL_USER_AGENT||"ChartRadar/1.0 (https://chartradar.kr/contact)"};
  const filing=await jsonRequest(sec+"/submissions/CIK"+issuer+".json",headers,fetcher,now);
  const fact=await jsonRequest(sec+"/api/xbrl/companyconcept/CIK"+issuer+"/us-gaap/EarningsPerShareDiluted.json",headers,fetcher,now);
  const items=quarterEarnings(filing.data,fact.data,now);
  if (!items.length) throw new Error("quarterly_facts_unavailable");
  return {items};
}
export function largeSwaps(data,now,threshold) {
  if (!Array.isArray(data.actions) || !/^\d{1,17}$/.test(threshold) || BigInt(threshold)<=0n) throw new Error("invalid_actions_or_threshold");
  const items=[];
  for (const action of data.actions) {
    if (action.type!=="swap" || action.status!=="success" || !/^\d{1,20}$/.test(action.date) || !/^\d{1,16}$/.test(action.height)) continue;
    const ms=Number(BigInt(action.date)/1000000n);
    if (ms>now+300000 || ms<Date.UTC(2019,0,1)) continue;
    for (const direction of ["in","out"]) for (const [i,leg] of (action[direction]??[]).entries()) {
      const coin=leg.coins?.find(c=>c.asset==="BTC.BTC" && /^\d{1,18}$/.test(c.amount));
      if (!coin || BigInt(coin.amount)<BigInt(threshold) || !/^[a-fA-F0-9]{64}$/.test(leg.txID) || !bitcoinAddress(leg.address)) continue;
      const hash=leg.txID.toLowerCase();
      items.push({id:hash+":"+direction+":"+i,subject:"btc",at:new Date(ms).toISOString(),url:"https://mempool.space/tx/"+hash,
        facts:{chain:"Bitcoin",hash,address:leg.address,amountSats:coin.amount,thresholdSats:threshold,direction,thorHeight:String(action.height),indexerStatus:action.status,bitcoinConfirmations:null,addressLabel:null}});
    }
  }
  return items;
}
export async function collectLargeSwaps(state,now=Date.now(),fetcher=fetch) {
  const {data}=await jsonRequest(gateway+"/actions?limit=50&type=swap&asset=BTC.BTC",{"x-client-id":"ChartRadar",Accept:"application/json"},fetcher,now);
  return {items:largeSwaps(data,now,process.env.EVENT_RADAR_SWAP_MIN_SATS||"100000000")};
}
const explorer="https://mempool.space/api";
const hashPattern=/^[0-9a-f]{64}$/;
export async function collectBitcoinConfirmations(state,now=Date.now(),fetcher=fetch) {
  const hashes=state.hashes??[];
  if (!hashes.length) return {items:[]};
  if (hashes.length>2 || hashes.some(h=>!hashPattern.test(h))) throw new Error("invalid_transaction_hash");
  const read=async path=>(await jsonRequest(explorer+path,{Accept:"application/json"},fetcher,now)).data;
  const [tip]=await read("/blocks");
  if (!tip || !Number.isSafeInteger(tip.height) || tip.height<=0 || !hashPattern.test(tip.id)) throw new Error("invalid_chain_tip");
  const items=[];
  for (const hash of hashes) {
    let tx;
    try {tx=await read("/tx/"+hash+"/status");}
    catch (err) {
      if (err?.code!=="http_404") throw err;
      items.push({id:hash,subject:"btc",at:new Date(now).toISOString(),url:"https://mempool.space/tx/"+hash,
        facts:{hash,confirmations:null,status:"not_found",retryAfter:new Date(now+3600000).toISOString()}});
      continue;
    }
    if (typeof tx.confirmed!=="boolean") throw new Error("unknown_confirmation");
    if (tx.confirmed) {
      if (!Number.isSafeInteger(tx.block_height) || tx.block_height<=0 || tx.block_height>tip.height || !hashPattern.test(tx.block_hash)) throw new Error("inconsistent_block");
      const block=await read("/block/"+tx.block_hash+"/status");
      if (block.in_best_chain!==true || block.height!==tx.block_height) throw new Error("chain_changed");
    }
    items.push({id:hash,subject:"btc",at:new Date(now).toISOString(),url:"https://mempool.space/tx/"+hash,
      facts:{hash,tipHeight:tip.height,tipHash:tip.id,blockHeight:tx.confirmed?tx.block_height:null,blockHash:tx.confirmed?tx.block_hash:null,
        confirmations:tx.confirmed?tip.height-tx.block_height+1:0}});
  }
  const pinned=await read("/block/"+tip.id+"/status");
  if (pinned.in_best_chain!==true || pinned.height!==tip.height) throw new Error("chain_changed");
  return {items};
}

const xBase="https://api.xstocks.fi/api/v2/public";
const xAsset=xBase+"/assets/NVDAx";
const evmNetworks={Ethereum:1,Polygon:137,Base:8453,Arbitrum:42161,Gnosis:100,BinanceSmartChain:56,Avalanche:43114,Optimism:10};
function deployment(row) {
  const {network,address,chainId}=row;
  if (typeof address!=="string" || typeof network!=="string") throw new Error("invalid_contract");
  let valid;
  if (network==="Solana") valid=chainId==null && base58.decode(address).length===32;
  else if (network==="Tron") {
    const bytes=checked58.decode(address);
    valid=chainId==null && bytes.length===21 && bytes[0]===65;
  }
  else if (network==="Ton") valid=chainId==null && /^-?\d+:[0-9a-fA-F]{64}$/.test(address);
  else if (Object.hasOwn(evmNetworks,network)) valid=chainId===evmNetworks[network] && /^0x[0-9a-fA-F]{40}$/.test(address);
  else return null;
  if (!valid) throw new Error("invalid_contract");
  return {network,address,chainId:chainId??null};
}
export async function readLicensedTokenIdentity(env=process.env,fetcher=fetch) {
  if (env.EVENT_RADAR_XSTOCKS_LICENSED!=="enabled") return {state:"unconnected"};
  const headers={Accept:"application/json"};
  if(env.EVENT_RADAR_XSTOCKS_KEY) headers["X-API-KEY"]=env.EVENT_RADAR_XSTOCKS_KEY;
  const {data}=await jsonRequest(xAsset,headers,fetcher,Date.now());
  if(data.symbol!=="NVDAx" || data.isin!=="CH1436219195" || data.underlying?.isin!=="US67066G1040" || !Array.isArray(data.deployments) || !data.deployments.length) throw new Error("invalid_token_identity");
  const deployments=data.deployments.map(deployment).filter(Boolean);
  if (!deployments.length) throw new Error("no_supported_contract");
  return {state:"identified",tokenIsin:data.isin,underlyingIsin:data.underlying.isin,underlyingCik:"0001045810",symbol:data.symbol,issuanceSource:"xStocks",deployments,price:null};
}
export async function collectTokenActions(state,now=Date.now(),fetcher=fetch,env=process.env) {
  const identity=await readLicensedTokenIdentity(env,fetcher);
  if (identity.state!=="identified") throw new Error("license_required");
  const items=[{id:"NVDAx",subject:"xstocks:"+identity.tokenIsin,at:new Date(now).toISOString(),url:xAsset,facts:{kind:"identity",...identity}}];
  const headers={Accept:"application/json",...(env.EVENT_RADAR_XSTOCKS_KEY?{"X-API-KEY":env.EVENT_RADAR_XSTOCKS_KEY}:{})};
  const datestr=v=>typeof v==="string" && /(?:Z|[+-]\d\d:\d\d)$/.test(v) && validDay(v.slice(0,10)) && Number.isFinite(Date.parse(v));
  for (const kind of ["history","upcoming"]) {
    const url=xBase+"/corporate-actions/"+kind+"?symbol=NVDAx&page=1&pageSize=25";
    const {data}=await jsonRequest(url,headers,fetcher,now);
    if (!Array.isArray(data.nodes)) throw new Error("invalid_actions");
    for (const row of data.nodes) {
      if (row.xstockSymbol!==identity.symbol || row.xstockIsin!==identity.tokenIsin) continue;
      if (!/^[a-f0-9]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.eventId) || !Number.isSafeInteger(row.version) || row.version<0 ||
        !["Initial","Corrected","Cancelled","Scheduled"].includes(row.status) || !/^[A-Za-z]{1,40}$/.test(row.caType) ||
        !datestr(row.createdTimeUtc) || Date.parse(row.createdTimeUtc)>now+300000 || (row.effectiveTimeUtc!=null && !datestr(row.effectiveTimeUtc))) throw new Error("invalid_action_version");
      items.push({id:row.eventId+":"+row.version,subject:"xstocks:"+identity.tokenIsin,at:row.createdTimeUtc,url,
        facts:{kind:"action",eventId:row.eventId,version:row.version,status:row.status,action:row.caType,tokenIsin:identity.tokenIsin,effectiveAt:row.effectiveTimeUtc??null}});
    }
  }
  return {items};
}
