import { setTimeout as wait } from "node:timers/promises";
import { jsonRequest } from "./event-radar-sources.mjs";
import { filingItems } from "./event-radar-universe.mjs";

const metrics=[
  {key:"eps",tag:"EarningsPerShareDiluted",unit:"USD/shares"},
  {key:"contractRevenue",tag:"RevenueFromContractWithCustomerExcludingAssessedTax",unit:"USD"}
];
const validDay=s=>typeof s==="string" && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;

export function reportedQuarters(issuer,submissions,company,now) {
  if (String(company.cik).padStart(10,"0")!==issuer.cik) throw Error("issuer_mismatch");
  const filings=filingItems(issuer,submissions,now);
  const recent=submissions.filings.recent;
  const dates=new Map(recent.accessionNumber.map((id,i)=>[id,recent.reportDate?.[i]]));
  const results=[];
  for (const item of filings) {
    const form=item.facts.form, end=dates.get(item.id);
    if (!/^10-[QK](\/A)?$/.test(form) || !validDay(end) || Date.parse(end)>Date.parse(item.at)) continue;
    const values={};let start;
    for (const metric of metrics) {
      const rows=company.facts?.["us-gaap"]?.[metric.tag]?.units?.[metric.unit]??[];
      const candidates=rows.filter(r=>r.accn===item.id && r.form===form && r.end===end && validDay(r.start) && Number.isFinite(r.val)
        && (Date.parse(end)-Date.parse(r.start))/86400000>=77 && (Date.parse(end)-Date.parse(r.start))/86400000<=99);
      if (!candidates.length || new Set(candidates.map(r=>r.start+"/"+r.val)).size!==1) continue;
      const fact=candidates[0];
      if (start && start!==fact.start || metric.key==="contractRevenue" && !Number.isSafeInteger(fact.val)) continue;
      start=fact.start;values[metric.key]=fact.val;
    }
    if (start) {
      const {cik,accession,form,items}=item.facts;
      results.push({...item,facts:{cik,accession,form,items,start,end,values}});
    }
  }
  return results;
}
export async function collectReportedQuarters(issuer,state,now=Date.now(),fetcher=fetch) {
  const headers={Accept:"application/json","User-Agent":process.env.NEWS_OFFICIAL_USER_AGENT||"ChartRadar/1.0 (https://chartradar.kr/contact)"};
  const get=async path=>(await jsonRequest("https://data.sec.gov/"+path,headers,fetcher,now,24*1024*1024)).data;
  const filings=await get("submissions/CIK"+issuer.cik+".json");
  await wait(300);
  const company=await get("api/xbrl/companyfacts/CIK"+issuer.cik+".json");
  return {items:reportedQuarters(issuer,filings,company,now)};
}
