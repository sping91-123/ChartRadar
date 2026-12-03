import { setTimeout as wait } from "node:timers/promises";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { readBoundedOfficialResponseText } from "../src/lib/server/news/boundedOfficialResponse.ts";
import { jsonRequest, checkProviderResponse } from "./event-radar-sources.mjs";

const parser=new XMLParser({processEntities:false,parseTagValue:false,ignoreAttributes:true});
const accession=/^\d{10}-\d{2}-\d{6}$/;
const primary=/^(?:xslF345X\d{2}\/)?([A-Za-z0-9_-][A-Za-z0-9_.-]*\.xml)$/;
const day=s=>typeof s==="string" && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
const list=v=>v===undefined?[]:Array.isArray(v)?v:[v];
const scale=100000000n;
const batchSize=5;
const error=code=>Object.assign(Error(code),{code});

function shareUnits(value) {
  if (typeof value!=="string" || !/^\d{1,18}(?:\.\d{1,8})?$/.test(value)) return null;
  const [whole,part=""]=value.split(".");
  return BigInt(whole)*scale+BigInt(part.padEnd(8,"0"));
}
function formatShares(value) {
  const fractional=(value%scale).toString().padStart(8,"0").replace(/0+$/,"");
  return (value/scale).toString()+(fractional?"."+fractional:"");
}

export function ownershipRows(issuer,data,now) {
  if (String(data?.cik).padStart(10,"0")!==issuer.cik || !data.tickers?.includes(issuer.symbol)) throw error("issuer_mismatch");
  const recent=data.filings?.recent;
  if (!Array.isArray(recent?.accessionNumber)) throw error("invalid_filing_list");
  const unique=new Map();
  for (const [i,id] of recent.accessionNumber.entries()) {
    const form=recent.form[i];
    if (form!=="4" && form!=="4/A") continue;
    const path=recent.primaryDocument[i], accepted=recent.acceptanceDateTime[i];
    const file=primary.exec(path);
    if (!accession.test(id) || !file || !/(Z|[+-]\d\d:\d\d)$/.test(accepted) || !Number.isFinite(Date.parse(accepted)) || Date.parse(accepted)>now) continue;
    const base="https://www.sec.gov/Archives/edgar/data/"+Number(issuer.cik)+"/"+id.replaceAll("-","")+"/";
    unique.set(id,{id,form,at:new Date(accepted).toISOString(),url:base+path,xml:base+file[1]});
  }
  return [...unique.values()].sort((a,b)=>a.at.localeCompare(b.at)||a.id.localeCompare(b.id));
}

export function ownershipEvidence(issuer,row,xml) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || XMLValidator.validate(xml)!==true) throw error("invalid_ownership_xml");
  const doc=parser.parse(xml).ownershipDocument;
  if (!doc || doc.documentType!==row.form) throw error("ownership_form_mismatch");
  // Issuer submissions also contain filings made by the issuer as a holder of another company.
  if (String(doc.issuer?.issuerCik??"").padStart(10,"0")!==issuer.cik || doc.issuer?.issuerTradingSymbol?.toUpperCase()!==issuer.symbol) return null;
  const groups=new Map();
  for (const t of list(doc.nonDerivativeTable?.nonDerivativeTransaction)) {
    const code=t.transactionCoding?.transactionCode,amount=t.transactionAmounts,date=t.transactionDate?.value;
    if (!/^common (stock|shares)$/i.test(t.securityTitle?.value??"") || !["P","S"].includes(code) ||
      amount?.transactionAcquiredDisposedCode?.value!==(code==="P"?"A":"D")) continue;
    const units=shareUnits(amount.transactionShares?.value);
    if (!day(date) || date>row.at.slice(0,10) || units===null || units<=0n) continue;
    const key=date+code,group=groups.get(key)??{date,code,units:0n};
    group.units+=units;groups.set(key,group);
  }
  if (!groups.size) return null;
  const transactions=[...groups.values()].map(({date,code,units})=>({date,code,shares:formatShares(units)}));
  return {id:row.id,at:row.at,url:row.url,subject:"sec:"+issuer.cik,facts:{accession:row.id,cik:issuer.cik,form:row.form,items:[],transactions,
    planned:["1","true"].includes(doc.aff10b5One)}};
}

export async function collectOwnership(issuer,state,now=Date.now(),fetcher=fetch) {
  const agent={"User-Agent":process.env.NEWS_OFFICIAL_USER_AGENT||"ChartRadar/1.0 (https://chartradar.kr/contact)"};
  // Keep the accepted-time/accession cursor separate from the optional HTTP validator.
  const [afterId="",...tagParts]=(state.etag??"").split("|");
  const validator=tagParts.join("|");
  const headers={...agent,Accept:"application/json"};
  if (validator && validator!=="!") headers["If-None-Match"]=validator;
  const {data,res}=await jsonRequest("https://data.sec.gov/submissions/CIK"+issuer.cik+".json",headers,fetcher,now,12*1024*1024);
  if (res.status===304 && headers["If-None-Match"]) return {items:[]};
  const rows=ownershipRows(issuer,data,now);
  const watermark=Date.parse(state.coveredUntil);
  const resumed=Number.isFinite(watermark);
  const pending=resumed?rows.filter(r=>Date.parse(r.at)>watermark || Date.parse(r.at)===watermark && r.id>afterId):rows.slice(-batchSize);
  const selected=pending.slice(0,batchSize),items=[];
  for (const row of selected) {
    await wait(300);
    const res=await fetcher(row.xml,{headers:{...agent,Accept:"application/xml,text/xml"},redirect:"error",signal:AbortSignal.timeout(9000)});
    checkProviderResponse(res,now);
    const xml=await readBoundedOfficialResponseText(res,{maxBytes:512*1024,contentType:/^(?:text|application)\/xml\b/i,
      contentTypeError:"unexpected_ownership_type",tooLargeError:"ownership_document_too_large"});
    const item=ownershipEvidence(issuer,row,xml);
    if (item) items.push(item);
  }
  const last=selected.at(-1);
  const times=(data.filings.recent.acceptanceDateTime??[]).map(t=>Date.parse(t)).filter(Number.isFinite);
  const earliest=times.length?Math.min(...times):null;
  const lastIndex=Date.parse(state.lastSuccess);
  const lastCheck=validator==="!" || !Number.isFinite(lastIndex)?watermark:lastIndex;
  const gap=resumed && earliest!==null && Number.isFinite(lastCheck) && lastCheck<earliest;
  const tag=pending.length>batchSize?null:res.headers.get("etag");
  const lastId=last?.id??afterId;
  const etag=lastId+"|"+(pending.length>batchSize?"!":tag??"");
  return {items,etag,...(last?{coveredUntil:last.at}:!resumed?{coveredUntil:new Date(now).toISOString()}:{}),
    ...(gap?{gap:true,gapFrom:new Date(lastCheck).toISOString(),gapUntil:new Date(earliest).toISOString()}:{}),
    ...(pending.length>batchSize?{retryAt:new Date(now+60000).toISOString()}:{})};
}
