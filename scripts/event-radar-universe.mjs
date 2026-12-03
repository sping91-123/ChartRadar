import { jsonRequest } from "./event-radar-sources.mjs";
const accession = /^\d{10}-\d{2}-\d{6}$/;
const forms = /^(8-K|10-Q|10-K|6-K|20-F|40-F)(\/A)?$/;

export function filingItems(issuer, data, now, since=null) {
  const tickerIndex=Array.isArray(data?.tickers)?data.tickers.indexOf(issuer.symbol):-1;
  if (String(data?.cik).padStart(10,"0")!==issuer.cik || tickerIndex<0 || issuer.exchange && data.exchanges?.[tickerIndex]!==issuer.exchange) {
    throw Error("issuer_mismatch");
  }
  const recent=data.filings?.recent;
  if (!Array.isArray(recent?.accessionNumber)) throw Error("missing_filing_list");
  const items=[], periods=new Map();
  for (const [i,id] of recent.accessionNumber.entries()) {
    const form=recent.form[i], doc=recent.primaryDocument[i], accepted=recent.acceptanceDateTime[i];
    if (!forms.test(form) || !accession.test(id) || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.html?$/i.test(doc) ||
        !/(Z|[+-]\d\d:\d\d)$/.test(accepted) || !Number.isFinite(Date.parse(accepted)) || Date.parse(accepted)>now+300000) continue;
    const codes=String(recent.items?.[i]??"").split(",").map(v=>v.trim()).filter(v=>/^\d\.\d{2}$/.test(v));
    const item={id, subject:"sec:"+issuer.cik, at:new Date(accepted).toISOString(),
      url:"https://www.sec.gov/Archives/edgar/data/"+Number(issuer.cik)+"/"+id.replaceAll("-","")+"/"+doc,
      facts:{cik:issuer.cik,accession:id,form,items:codes}};
    items.push(item);
    const period=recent.reportDate?.[i], fileNumber=recent.fileNumber?.[i], base=form.replace(/\/A$/,"");
    if (!["10-Q","10-K","20-F","40-F"].includes(base) || !/^\d{3}-\d{4,8}$/.test(fileNumber??"") ||
        !/^\d{4}-\d\d-\d\d$/.test(period??"") || !Number.isFinite(Date.parse(period)) || new Date(period).toISOString().slice(0,10)!==period || period>item.at.slice(0,10)) continue;
    item.facts.reportPeriod=period;
    item.facts.fileNumber=fileNumber;
    const key=[base,fileNumber,period].join("/");
    if (!periods.has(key)) periods.set(key,{base,period,fileNumber,rows:[]});
    periods.get(key).rows.push(item);
  }
  items.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at) || b.id.localeCompare(a.id));
  const after=Date.parse(since??"");
  const latest=items.filter((row,index)=>index<24 || Number.isFinite(after) && Date.parse(row.at)>=after-900000);
  const selected=new Set(latest.map(i=>i.id));
  for (const group of periods.values()) {
    const originals=group.rows.filter(r=>r.facts.form===group.base);
    if (originals.length!==1) continue;
    const root=originals[0];
    const amendments=group.rows.filter(r=>r.facts.form===group.base+"/A" && r.at>root.at);
    if (!amendments.length || ![root,...amendments].some(r=>selected.has(r.id))) continue;
    for (const record of [root,...amendments]) {
      record.facts.periodOriginal=root.id;
      if (!selected.has(record.id)) {latest.push(record);selected.add(record.id);}
    }
  }
  return latest;
}

export async function collectFilings(issuer,state,now=Date.now(),fetcher=fetch) {
  const headers={Accept:"application/json","User-Agent":process.env.NEWS_OFFICIAL_USER_AGENT||"ChartRadar/1.0 (https://chartradar.kr/contact)"};
  const tagPrefix="period-v2:";
  if (state.etag?.startsWith(tagPrefix)) headers["If-None-Match"]=state.etag.slice(tagPrefix.length);
  const {data,res}=await jsonRequest("https://data.sec.gov/submissions/CIK"+issuer.cik+".json",headers,fetcher,now,12*1024*1024);
  if (res.status===304) return {items:[],etag:state.etag};
  const items=filingItems(issuer,data,now,state.lastSuccess);
  const dates=data.filings.recent.acceptanceDateTime.map(Date.parse).filter(Number.isFinite);
  const oldest=dates.length?Math.min(...dates):NaN;
  const boundary=Number.isFinite(oldest)?new Date(oldest).toISOString():null;
  const gap=!!boundary && Date.parse(state.lastSuccess)<oldest && (data.filings.files??[]).some(archive=>
    typeof archive.filingTo==="string" && archive.filingTo>=state.lastSuccess.slice(0,10));
  const etag=res.headers.get("etag");
  return {items,etag:etag?tagPrefix+etag:null,gap,...(gap?{gapFrom:state.lastSuccess,gapUntil:boundary}:{})};
}

export function projectItems(project,data,now,live) {
  if (!Array.isArray(data)) throw Error("missing_release_list");
  return data.flatMap(r=>{
    const tag=r.tag_name;
    if (r.draft!==false || r.prerelease!==false || !/^v?\d+(?:\.\d+){1,3}$/.test(tag) ||
        !Number.isSafeInteger(r.id) || r.id<=0 || r.html_url!=="https://github.com/"+project.repo+"/releases/tag/"+tag ||
        r.url!=="https://api.github.com/repos/"+project.repo+"/releases/"+r.id) return [];
    const pub=Date.parse(r.published_at), updated=Date.parse(r.updated_at);
    if (!Number.isFinite(pub) || !Number.isFinite(updated) || Math.max(pub,updated)>now+300000) return [];
    return [{externalId:String(r.id),tag,url:r.html_url,published:new Date(pub).toISOString(),updated:new Date(updated).toISOString(),
      live,assets:[project.asset],facts:{kind:"release",importance:"normal"}}];
  });
}
export async function collectProject(project,state,now=Date.now(),fetcher=fetch) {
  const headers={Accept:"application/vnd.github+json","User-Agent":"ChartRadar"};
  if (state.etag) headers["If-None-Match"]=state.etag;
  if (process.env.EVENT_GITHUB_TOKEN) headers.Authorization="Bearer "+process.env.EVENT_GITHUB_TOKEN;
  const url="https://api.github.com/repositories/"+project.id+"/releases?per_page=20";
  const {data,res}=await jsonRequest(url,headers,fetcher,now,5*1024*1024);
  if (res.status===304) return {items:[],etag:state.etag};
  const items=projectItems(project,data,now,Boolean(state.lastSuccess));
  const oldest=Array.isArray(data)?Math.min(...data.map(r=>Date.parse(r.published_at))):NaN;
  const gap=data.length===20 && Number.isFinite(oldest) && Date.parse(state.lastSuccess)<oldest;
  return {items,etag:res.headers.get("etag"),gap,...(gap?{gapFrom:state.lastSuccess,gapUntil:new Date(oldest).toISOString()}:{})};
}
