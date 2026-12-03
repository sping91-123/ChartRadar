import { setTimeout as wait } from "node:timers/promises";
import { XMLParser,XMLValidator } from "fast-xml-parser";
import { issuers,secCurrentForms } from "../src/lib/eventRadar.ts";
import { readBoundedOfficialResponseText } from "../src/lib/server/news/boundedOfficialResponse.ts";
import { checkProviderResponse } from "./event-radar-sources.mjs";

const feedId="https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent";
const tracked=new Set(issuers.map(i=>i.cik));
const parser=new XMLParser({ignoreAttributes:false,parseTagValue:false,processEntities:false});
const values=v=>v===undefined?[]:Array.isArray(v)?v:[v];
const error=code=>Object.assign(Error(code),{code});
export function parseCurrentFilings(xml,form,now) {
  if (/<!(DOCTYPE|ENTITY)\b/i.test(xml) || XMLValidator.validate(xml)!==true) throw error("invalid_sec_atom");
  const {feed}=parser.parse(xml);
  if (feed?.id!==feedId || feed["@_xmlns"]!=="http://www.w3.org/2005/Atom" || !Object.values(secCurrentForms).includes(form)) throw error("invalid_sec_feed");
  const entries=values(feed.entry),times=[],items=[];
  if (entries.length>100) throw error("unexpected_sec_feed_size");
  for (const entry of entries) {
    const t=Date.parse(entry.updated);
    if (!Number.isFinite(t) || !/(?:Z|[+-]\d\d:\d\d)$/.test(entry.updated) || t>now+300000) throw error("invalid_sec_feed_time");
    times.push(t);
    const title=/^([^ ]+) - .+ \((\d{10})\) \(Filer\)$/.exec(String(entry.title));
    if (!title || !tracked.has(title[2]) || title[1]!==form && title[1]!==form+"/A") continue;
    const [,reported,cik]=title;
    const id=/^urn:tag:sec\.gov,2008:accession-number=(\d{10}-\d{2}-\d{6})$/.exec(entry.id)?.[1];
    if (!id || !values(entry.category).some(c=>c["@_scheme"]==="https://www.sec.gov/" && c["@_term"]===reported)) throw error("invalid_sec_feed_identity");
    const url="https://www.sec.gov/Archives/edgar/data/"+Number(cik)+"/"+id.replaceAll("-","")+"/"+id+"-index.htm";
    if (!values(entry.link).some(l=>l["@_rel"]==="alternate" && l["@_href"]===url)) throw error("invalid_sec_feed_link");
    items.push({cik,accession:id,form:reported,at:new Date(t).toISOString(),url});
  }
  return {items,times};
}
export async function collectCurrentFilings(source,state,now=Date.now(),fetcher=fetch) {
  const form=secCurrentForms[source],previous=Date.parse(state.coveredUntil??"");
  const headers={Accept:"application/atom+xml,application/xml","User-Agent":process.env.NEWS_OFFICIAL_USER_AGENT||"ChartRadar/1.0 (https://chartradar.kr/contact)"};
  const items=new Map();
  let head=previous,oldest,etag=null,gap=false,retried=false;
  async function readPage(url,requestHeaders) {
    const res=await fetcher(url,{redirect:"error",headers:requestHeaders,signal:AbortSignal.timeout(10000)});
    if(res.status===304) return {res};
    checkProviderResponse(res,now);
    const xml=await readBoundedOfficialResponseText(res,{maxBytes:700000,contentType:/application\/(?:atom\+)?xml|text\/xml/i,contentTypeError:"unexpected_sec_feed_type",tooLargeError:"sec_feed_too_large"});
    return {res,xml};
  }
  for(let page=0;page<3;page++){
    const url=new URL(feedId);
    for(const [k,v] of Object.entries({type:form,owner:"include",count:"100",output:"atom",start:String(page*100)}))url.searchParams.set(k,v);
    const requestHeaders=page===0&&state.etag?{...headers,"If-None-Match":state.etag}:headers;
    let response;
    try { response=await readPage(url,requestHeaders); }
    catch(e) {
      const interrupted=e?.name==="TimeoutError" || (e instanceof TypeError && e.message==="fetch failed");
      if (!interrupted || retried) throw e;
      retried=true;
      await wait(350);
      response=await readPage(url,requestHeaders);
    }
    const {res,xml}=response;
    if(res.status===304) {
      if(page===0 && state.etag) return {items:[],etag:state.etag};
      throw error("unexpected_sec_not_modified");
    }
    const batch=parseCurrentFilings(xml,form,now);
    if(page===0)etag=res.headers.get("etag");
    if(!batch.times.length) break;
    head=Math.max(Number.isFinite(head)?head:0,...batch.times);
    for(const row of batch.items) items.set(row.cik+"/"+row.accession,row);
    const pageOldest=Math.min(...batch.times);
    if(!Number.isFinite(previous) || batch.times.length<100 || pageOldest<previous){oldest=pageOldest;break;}
    if(page===2 || pageOldest===oldest){gap=true;oldest=pageOldest;break;}
    oldest=pageOldest;
    await wait(350);
  }
  return {items:[...items.values()],etag,...(Number.isFinite(head)?{coveredUntil:new Date(head).toISOString()}:{}),
    ...(gap?{gap:true,gapFrom:new Date(previous).toISOString(),gapUntil:new Date(Math.max(previous,oldest)).toISOString()}:{})};
}
