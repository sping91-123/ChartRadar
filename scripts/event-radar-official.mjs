import { coinNetworks } from "../src/lib/eventRadar.ts";
import { XMLParser } from "fast-xml-parser";
import { readBoundedOfficialResponseText } from "../src/lib/server/news/boundedOfficialResponse.ts";
import { cftcContractCode } from "../src/lib/cftcPositioning.ts";
import { jsonRequest } from "./event-radar-sources.mjs";

const coinbase = "https://status.coinbase.com";
const components = new Map(coinNetworks.map(c=>[c.component,c.symbol.toLowerCase()]));
const bitcoinSite = "https://bitcoincore.org";
const bitcoinIndex = bitcoinSite+"/en/security-advisories/";
const geth = "https://github.com/ethereum/go-ethereum/security/advisories/";
const headers = {Accept:"application/json","User-Agent":"ChartRadar/1.0 (+https://chartradar.kr/contact)"};
const incidentStates=new Set(["investigating","identified","monitoring","resolved","postmortem"]);
const rowId = /^[a-z0-9]{12}$/;
function timestamp(value,now) {
  const ms=Date.parse(value);
  if (!Number.isFinite(ms) || ms>now+300000) throw new Error("invalid_official_timestamp");
  return new Date(ms).toISOString();
}
function output(items,state,res) {
  return {items,etag:res.headers.get("etag") ?? state.etag ?? null};
}

export function incidentItems(payload,state,now) {
  if (payload?.page?.id!=="kr0djjh0jyy9" || !Array.isArray(payload.incidents)) throw new Error("invalid_status_page");
  const items=[];
  for (const event of payload.incidents) {
    if (!rowId.test(event.id) || event.page_id!==payload.page.id || !Array.isArray(event.incident_updates)) continue;
    const mapped=(rows,id)=>[...new Set((rows??[]).map(c=>components.get(c[id])).filter(Boolean))].sort();
    const current=mapped(event.components?.filter(c=>c.page_id===payload.page.id),"id");
    if (!current.length) continue;
    const published=timestamp(event.created_at,now);
    const updates=event.incident_updates.filter(u=>u.incident_id===event.id && rowId.test(u.id) && incidentStates.has(u.status))
      .sort((a,b)=>Date.parse(a.display_at)-Date.parse(b.display_at));
    const timeline=[];
    for (const update of updates) {
      // An update which names a different component does not concern the tracked asset.
      const explicit=mapped(update.affected_components,"code");
      const assets=update.affected_components?.length ? explicit : current;
      if (!assets.length) continue;
      const severity=update.affected_components?.some(c=>components.has(c.code) && c.new_status==="major_outage") ? "major" :
        (update.id===updates.at(-1)?.id && ["critical","major","minor","none"].includes(event.impact) ? event.impact : "unspecified");
      const highAssets=assets.filter(asset=>(update.affected_components??[]).some(c=>components.get(c.code)===asset && c.new_status==="major_outage") ||
        (assets.length===1 && current.length===1 && ["critical","major"].includes(severity)));
      const updated=timestamp(update.updated_at??update.created_at,now);
      timeline.push({id:update.id,status:update.status,at:timestamp(update.display_at,now),updated,assets,severity,highAssets});
    }
    const last=timeline.at(-1);
    if (!last) continue;
    const url=coinbase+"/incidents/"+event.id;
    items.push({externalId:event.id,tag:event.id,url,assets:current,published,updated:timestamp(event.updated_at,now),
      sourceEventTime:last.at,live:Boolean(state.lastSuccess),facts:{kind:"incident",status:last.status,severity:last.severity,
        importance:last.highAssets.length?"high":"normal",timeline:timeline.slice(-60),evidence:[url]}});
  }
  return items;
}
export async function collectIncidents(state,now=Date.now(),fetcher=fetch) {
  const {data,res}=await jsonRequest(coinbase+"/api/v2/incidents.json",headers,fetcher,now);
  const items=incidentItems(data,state,now);
  // Statuspage exposes the most recent fifty incidents. Preserve a detectable gap across a long outage.
  const dates=data.incidents.map(row=>Date.parse(row.created_at)).filter(Number.isFinite);
  const oldest=dates.length?Math.min(...dates):null;
  const gap=Boolean(data.incidents.length>=50 && state.lastSuccess && oldest!==null && oldest>Date.parse(state.lastSuccess));
  return {...output(items,state,res),gap,...(gap?{gapFrom:state.lastSuccess,gapUntil:new Date(oldest).toISOString()}:{})};
}

export async function collectGethAdvisories(state,now=Date.now(),fetcher=fetch) {
  const requestHeaders={...headers,Accept:"application/vnd.github+json"};
  if (process.env.EVENT_GITHUB_TOKEN) requestHeaders.Authorization="Bearer "+process.env.EVENT_GITHUB_TOKEN;
  const {data,res}=await jsonRequest("https://api.github.com/repos/ethereum/go-ethereum/security-advisories?per_page=100&sort=updated&direction=desc",requestHeaders,fetcher,now);
  if (!Array.isArray(data)) throw new Error("invalid_advisories");
  const items=data.filter(a=>/^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(a.ghsa_id) && a.html_url===geth+a.ghsa_id && a.published_at).map(a=>{
    const cve=/^CVE-\d{4}-\d{4,}$/.test(a.cve_id) ? a.cve_id : null;
    const severity=["low","medium","high","critical"].includes(a.severity)?a.severity:"unspecified";
    return {externalId:a.ghsa_id,tag:a.ghsa_id,url:a.html_url,assets:["eth"],published:timestamp(a.published_at,now),
      updated:timestamp(a.withdrawn_at??a.updated_at,now),live:Boolean(state.lastSuccess),
      facts:{kind:"advisory",severity,status:a.withdrawn_at?"withdrawn":"published",importance:["high","critical"].includes(severity)?"high":"normal",
        ...(cve?{cve}:{}),evidence:[a.html_url,...(cve?["https://www.cve.org/CVERecord?id="+cve]:[])]}};
  });
  return {...output(items,state,res),gap: /rel="next"/.test(res.headers.get("link")??"")};
}
async function officialText(url,contentType,fetcher) {
  const res=await fetcher(url,{headers:{"User-Agent":headers["User-Agent"]},signal:AbortSignal.timeout(9000),redirect:"error"});
  if (!res.ok) throw new Error("official_site_unavailable");
  return readBoundedOfficialResponseText(res,{maxBytes:2*1024*1024,contentType,contentTypeError:"unexpected_type",tooLargeError:"response_too_large"});
}
export async function collectBitcoinAdvisories(state,now=Date.now(),fetcher=fetch) {
  const [index,rss]=await Promise.all([officialText(bitcoinIndex,/html/i,fetcher),officialText(bitcoinSite+"/en/rss.xml",/xml|rss/i,fetcher)]);
  if (/<!DOCTYPE[^>]*\[|<!ENTITY/i.test(rss)) throw new Error("unexpected_xml");
  const posts=new XMLParser({processEntities:false}).parse(rss)?.rss?.channel?.item;
  if (!Array.isArray(posts)) throw new Error("invalid_project_feed");
  const indexed=new Map();
  for (const match of index.matchAll(/<h2[^>]*>\s*<a\s+href="(\/en\/\d{4}\/\d{2}\/\d{2}\/[a-z0-9-]+\/)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    indexed.set(bitcoinSite+match[1],match[2].match(/\bCVE-\d{4}-\d{4,}\b/i)?.[0]?.toUpperCase());
  }
  if (!indexed.size) throw new Error("unrecognized_security_index");
  const items=posts.filter(p=>indexed.has(p.link) && p.guid===p.link).map(p=>{
    const cve=indexed.get(p.link);
    const published=timestamp(p.pubDate,now);
    return {externalId:new URL(p.link).pathname,tag:cve??new URL(p.link).pathname.split("/").at(-2),url:p.link,assets:["btc"],published,updated:published,
      live:false,facts:{kind:"advisory",status:"published",severity:"unspecified",importance:"normal",dateOnly:true,...(cve?{cve}:{}),evidence:[p.link,bitcoinIndex]}};
  });
  if (!items.length) throw new Error("security_feed_mismatch");
  return {items};
}

export async function collectCftc(state,now=Date.now(),fetcher=fetch) {
  const url=new URL("https://publicreporting.cftc.gov/resource/gpe5-46if.json");
  url.searchParams.set("$select","id,cftc_contract_market_code,report_date_as_yyyy_mm_dd,open_interest_all,change_in_open_interest_all");
  const items=[];
  for (const asset of ["btc","eth"]) {
    const code=cftcContractCode(asset);
    url.searchParams.set("$where","cftc_contract_market_code='"+code+"'");
    url.searchParams.set("$order","report_date_as_yyyy_mm_dd DESC");
    url.searchParams.set("$limit","1");
    const {data}=await jsonRequest(url.toString(),headers,fetcher,now);
    const row=data?.[0];
    if (row?.cftc_contract_market_code!==code || !/^\d{4}-\d\d-\d\dT/.test(row.report_date_as_yyyy_mm_dd) ||
        !/^\d{1,14}$/.test(row.open_interest_all)) throw new Error("invalid_cftc_observation");
    const date=row.report_date_as_yyyy_mm_dd.slice(0,10);
    timestamp(date,now);
    items.push({asset,date,contracts:Number(row.open_interest_all),change:/^-?\d{1,14}$/.test(row.change_in_open_interest_all)?Number(row.change_in_open_interest_all):null});
  }
  return {items};
}
export function advisoryReferences(rows) {
  if (!Array.isArray(rows)) throw new Error("invalid_reference_catalog");
  return rows.flatMap(row=>{
    const id=row.ghsa_id, url="https://github.com/advisories/"+id;
    if (!/^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(id) || row.html_url!==url) return [];
    const original=geth+id;
    const verified=row.source_code_location==="https://github.com/ethereum/go-ethereum" && Array.isArray(row.references) &&
      row.references.includes(original) && row.vulnerabilities?.some(v=>v.package?.name==="github.com/ethereum/go-ethereum" && v.package?.ecosystem==="go");
    return [{id,url,original:verified?original:null}];
  });
}
export async function collectAdvisoryReferences(state,now=Date.now(),fetcher=fetch) {
  const url=new URL("https://api.github.com/advisories");
  url.search=new URLSearchParams({ecosystem:"go",affects:"github.com/ethereum/go-ethereum",per_page:"100"}).toString();
  const requestHeaders={...headers};
  if(process.env.EVENT_GITHUB_TOKEN) requestHeaders.Authorization="Bearer "+process.env.EVENT_GITHUB_TOKEN;
  const {data,res}=await jsonRequest(url.toString(),requestHeaders,fetcher,now);
  return {items:advisoryReferences(data),gap:/rel="next"/.test(res.headers.get("link")??"")};
}
export async function collectFunding(state,now=Date.now(),fetcher=fetch) {
  const items=[];
  for(const asset of ["btc","eth"]){
    const ticker=asset.toUpperCase()+"-USD",url="https://indexer.dydx.trade/v4/historicalFunding/"+ticker+"?limit=2";
    const {data}=await jsonRequest(url,headers,fetcher,now);
    if(!Array.isArray(data.historicalFunding) || !data.historicalFunding.length) throw new Error("missing_funding_history");
    for(const row of data.historicalFunding){
      if(row.ticker!==ticker || !/^-?\d+(\.\d+)?$/.test(row.rate) || !/^\d{1,16}$/.test(row.effectiveAtHeight)) throw new Error("invalid_funding_observation");
      items.push({id:ticker+":"+row.effectiveAtHeight,subject:asset,at:timestamp(row.effectiveAt,now),url,
        facts:{ticker,rate:row.rate,height:row.effectiveAtHeight,interval:"hourly",product:"perpetual"}});
    }
  }
  return {items};
}
