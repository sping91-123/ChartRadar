import { supabaseAdminRest,supabaseAdminRpc } from "./supabaseAdmin";
import { issuers,secCurrentForms,type EventRadarFeed,type RadarRelease,type RadarFacts } from "@/lib/eventRadar";

export const filingId = /^sec-(?:((?:stock-)?[a-z]+)-)?(\d{10}-\d{2}-\d{6})$/;
interface Filing {source_id:string; external_id:string; source_at:string; observed_at:string; url:string;
  facts:{start:string;end:string;form:string;actual:number;cik:string;unit:string;accession:string;items?:string[];transactions?:NonNullable<RadarFacts["ownership"]>["transactions"];planned?:boolean;values?:{eps?:number;contractRevenue?:number}}}

export async function filingForNotice(asset:string,id:string,sources:string[]) {
  const eligible=["filings_"+asset,"ownership_"+asset].filter(s=>sources.includes(s));
  if (!eligible.length || !issuers.some(i=>i.asset===asset)) return null;
  const query=new URLSearchParams({id:"eq."+id,asset_id:"eq."+asset,source_id:"in.("+eligible.join(",")+")",select:"external_id",limit:"1"});
  const [row]=await supabaseAdminRest<{external_id:string}[]>("event_radar_releases?"+query,{timeoutMs:5000});
  if (!row || !/^\d{10}-\d{2}-\d{6}$/.test(row.external_id)) return null;
  return "sec-"+(asset==="nvda"?"":asset+"-")+row.external_id;
}

export async function readFilings(asset:string,event:string|null,limit:number,sources:string[]):Promise<EventRadarFeed> {
  const empty:EventRadarFeed={selectedAsset:asset,releases:[],window:null,sources:[]};
  const issuer=issuers.find(i=>i.asset===asset);
  if (!issuer) return empty;
  const ids=["filings_"+asset,"earnings_"+asset,"ownership_"+asset,...(asset==="nvda"?["sec_nvda"]:[])].filter(s=>sources.includes(s));
  if (!ids.length) return empty;
  const [catalog,assets]=await Promise.all([
    supabaseAdminRest<{id:string;interval_minutes:number}[]>("event_radar_source_catalog?enabled=eq.true&select=id,interval_minutes&id=in.("+ids.join(",")+")",{timeoutMs:5000}),
    supabaseAdminRest<unknown[]>("event_radar_assets?id=eq."+asset+"&enabled=eq.true&select=id",{timeoutMs:5000})]);
  if (!catalog.length || !assets.length) return empty;
  const allowed="in.("+catalog.map(s=>s.id).join(",")+")";
  const filter=event?"&external_id=eq."+filingId.exec(event)![2]:"";
  const [rows,state,gaps]=await Promise.all([
    supabaseAdminRest<Filing[]>("event_radar_observations?select=source_id,external_id,source_at,observed_at,url,facts&source_id="+allowed+
      "&subject=eq.sec:"+issuer.cik+filter+"&order=source_at.desc,observed_at.asc&limit=150",{timeoutMs:5000}),
    supabaseAdminRest<{id:string;ok:boolean;last_success:string|null;last_attempt:string|null}[]>("event_radar_source_state?id="+allowed+"&select=id,ok,last_success,last_attempt",{timeoutMs:5000}),
    supabaseAdminRest<{source_id:string}[]>("event_radar_source_runs?source_id="+allowed+"&gap_from=not.is.null&select=source_id&order=finished_at.desc&limit=1",{timeoutMs:5000})]);
  const releases=new Map<string,RadarRelease>();
  for(const row of rows) {
    const f=row.facts, id="sec-"+(asset==="nvda"?"":asset+"-")+row.external_id;
    const prefix="https://www.sec.gov/Archives/edgar/data/"+Number(issuer.cik)+"/"+row.external_id.replaceAll("-","")+"/";
    const isOwnership=row.source_id==="ownership_"+asset;
    const document=isOwnership?/^(?:xslF345X\d{2}\/)?[\w-][\w.-]*\.xml$/:/^[\w-][\w.-]*\.html?$/i;
    if (isOwnership && (!["4","4/A"].includes(f.form) || !f.transactions?.length)) continue;
    if (!filingId.test(id) || f.accession!==row.external_id || f.cik!==issuer.cik || !row.url.startsWith(prefix) ||
        !document.test(row.url.slice(prefix.length))) continue;
    const prior=releases.get(id);
    const eps=row.source_id==="sec_nvda" && f.unit==="USD/shares" && Number.isFinite(f.actual);
    const disclosure={form:f.form,issuer:issuer.name,accession:f.accession,items:f.items??prior?.facts.disclosure?.items??[]};
    const filing=eps?{start:f.start,end:f.end,form:f.form,actual:f.actual}:prior?.facts.filing;
    const enriched=row.source_id==="earnings_"+asset && f.values!==undefined;
    const quarter=enriched?{start:f.start,end:f.end,values:f.values!}:prior?.facts.quarter;
    const important=["8-K","8-K/A"].includes(f.form) && disclosure.items.some(v=>["1.03","3.01","4.02"].includes(v));
    const facts:RadarFacts={kind:"filing",importance:important?"high":"normal",disclosure,filing,quarter,
      ...(isOwnership?{ownership:{transactions:f.transactions!,planned:f.planned===true}}:{})};
    const history=prior?.history??[];
    if (eps || enriched) history.push({tag:f.form,change:history.length?"update":"first",detectedAt:row.observed_at,publishedAt:row.source_at,sourceUpdatedAt:row.source_at,facts});
    releases.set(id,{id,tag:f.form,source:quarter?"earnings_"+asset:filing?"sec_nvda":row.source_id,assets:[asset],sourceUrl:row.url,publishedAt:row.source_at,
      firstSeenAt:prior?.firstSeenAt??row.observed_at,sourceUpdatedAt:row.source_at,revision:Math.max(1,history.length),change:"first",
      hadCorrection:f.form.endsWith("/A"),history,facts});
  }
  const all=Array.from(releases.values());
  const visible=all.slice(0,event?1:60);
  const indexForms=new Set(sources.filter(s=>Object.hasOwn(secCurrentForms,s)).map(s=>secCurrentForms[s]));
  if (indexForms.size && catalog.some(s=>s.id==="filings_"+asset)) {
    const indexed=visible.filter(r=>indexForms.has(r.tag.replace(/\/A$/,"")));
    if (indexed.length) {
      const query=new URLSearchParams({source_id:"eq.filings_"+asset,verified_at:"not.is.null",
        accession:"in.("+indexed.map(r=>r.facts.disclosure!.accession).join(",")+")",
        select:"accession,form,index_url,accepted_at,first_seen_at,verified_at"});
      type IndexEntry={accession:string;form:string;index_url:string;accepted_at:string;first_seen_at:string;verified_at:string};
      const entries=await supabaseAdminRest<IndexEntry[]>("event_sec_filing_hints?"+query,{timeoutMs:3500}).catch(()=>[]);
      const byAccession=new Map(entries.map(h=>[h.accession,h]));
      for (const release of indexed) {
        const accession=release.facts.disclosure!.accession,h=byAccession.get(accession);
        const indexUrl="https://www.sec.gov/Archives/edgar/data/"+Number(issuer.cik)+"/"+accession.replaceAll("-","")+"/"+accession+"-index.htm";
        if (!h || h.index_url!==indexUrl || h.form!==release.tag || Date.parse(h.accepted_at)!==Date.parse(release.publishedAt)
            || !(Date.parse(h.verified_at)>=Date.parse(h.first_seen_at))) continue;
        release.filingIndex={url:indexUrl,seen:h.first_seen_at,verified:h.verified_at};
        if (Date.parse(h.first_seen_at)<Date.parse(release.firstSeenAt)) release.firstSeenAt=h.first_seen_at;
      }
    }
  }
  let seriesFailed=false;
  if (visible.length && catalog.some(c=>c.id==="filings_"+asset)) {
    const series=await supabaseAdminRpc<NonNullable<RadarRelease["filingSeries"]>>("event_filing_series",{
      p_source:"filings_"+asset,p_accessions:visible.map(r=>r.facts.disclosure!.accession)
    },{timeoutMs:5000}).catch(()=>{seriesFailed=true;return [];});
    const groups=new Map<string,typeof series>();
    for (const item of series) {
      const prefix="https://www.sec.gov/Archives/edgar/data/"+Number(issuer.cik)+"/"+item.accession.replaceAll("-","")+"/";
      if (!/^\d{10}-\d{2}-\d{6}$/.test(item.accession) || !item.url.startsWith(prefix) || !/^[\w-][\w.-]*\.html?$/i.test(item.url.slice(prefix.length))) continue;
      const group=groups.get(item.original)??[];group.push(item);groups.set(item.original,group);
    }
    for (const group of Array.from(groups.values())) {
      if (group.length<2 || group[0].original!==group[0].accession) continue;
      const members=new Set(group.map(r=>r.accession));
      for (const r of visible.filter(row=>members.has(row.facts.disclosure!.accession))) {
        r.filingSeries=group;r.hadCorrection=true;r.activityAt=group[group.length-1].posted;
      }
    }
  }
  if (seriesFailed) for (const r of visible) r.filingSeriesUnavailable=true;
  const seen=new Set<string>();
  const cards=visible.filter(r=>{
    const group=r.filingSeries?.[0].original;
    if (!group) return true;
    if (seen.has(group)) return false;
    seen.add(group);return true;
  });
  cards.sort((a,b)=>Date.parse(b.activityAt??b.publishedAt)-Date.parse(a.activityAt??a.publishedAt));
  return {...empty,releases:cards.slice(0,limit),sources:catalog.map(c=>{
    const s=state.find(row=>row.id===c.id);
    return {id:c.id,ok:s?.ok??false,lastSuccess:s?.last_success??null,lastAttempt:s?.last_attempt??null,minutes:c.interval_minutes,historyGap:gaps.some(row=>row.source_id===c.id)};
  })};
}
