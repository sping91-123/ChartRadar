import { jsonRequest,checkProviderResponse } from "./event-radar-sources.mjs";
import { readBoundedOfficialResponseText } from "../src/lib/server/news/boundedOfficialResponse.ts";
import { factor } from "./event-radar-factors.mjs";

const months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const monthKey=(y,m)=>y+"-"+String(m+1).padStart(2,"0");
function tableRows(text) {
  return text.split(/\r?\n/).filter(l=>l.trim().startsWith("|")).map(l=>l.trim().slice(1,-1).split("|").map(s=>s.trim()));
}
function one(rows,key,columns) {
  const found=rows.filter(r=>r[0]===key && r.length===columns);
  if (found.length!==1) throw Error("ambiguous_allocation_row");
  return found[0];
}
function whole(s) {
  if (!/^[1-9]\d{0,2}(,\d{3})*$/.test(s)) throw Error("invalid_allocation_amount");
  return s.replaceAll(",","");
}
export function babylonTerms(text) {
  const rows=tableRows(text);
  if (one(rows,"Token Name",2)[1]!=="BABY" || one(rows,"Denomination",2)[1]!=="ubbn (micro BBN)" ||
    !rows.some(r=>r.join("|")==="Category|Allocation (BABY)|Allocation (%)|Vesting|Unlocking")) throw Error("invalid_babylon_document");
  const [investors,team,advisors]=["Early Private Investors","Team","Advisors"].map(name=>one(rows,name,5));
  const schedule=investors[4];
  if (team[4]!==schedule || advisors[4]!==schedule) throw Error("divergent_allocation_schedules");
  const window=/^Yes, (\d+) monthly unlocks from ([A-Z][a-z]{2}) (20\d\d) through ([A-Z][a-z]{2}) (20\d\d)$/.exec(schedule);
  if (!window) throw Error("unknown_unlock_schedule");
  const parts=Number(window[1]),first=months.indexOf(window[2]),last=months.indexOf(window[4]);
  if (first<0 || last<0 || parts<2 || parts>120 || (+window[5]-+window[3])*12+last-first+1!==parts) throw Error("invalid_unlock_window");
  const total=/^([\d,]+) BABY(?: \([^)]+\))?$/.exec(one(rows,"Total Initial Supply",2)[1]);
  if (!total) throw Error("invalid_babylon_supply");
  const sections=text.split(/(?=^#{1,6} )/m);
  const statements=[investors,team,advisors].map((row,i)=>{
    const share=/^(\d{1,3})(?:\.(\d{1,2}))?%$/.exec(row[2]);
    const heading=i===0?"Early Private-Round Investors":row[0];
    const matches=sections.filter(section=>section.split(/\r?\n/,1)[0].trim()==="### "+heading+" ("+row[2]+")");
    if (!share || matches.length!==1) throw Error("unconfirmed_cohort");
    const basisPoints=BigInt(share[1])*100n+BigInt((share[2]??"").padEnd(2,"0"));
    if (BigInt(whole(total[1]))*basisPoints!==BigInt(whole(row[1]))*10000n) throw Error("inconsistent_allocation");
    const clauses=[...matches[0].replace(/\s+/g," ").matchAll(/first unlocking event(?: for vested tokens)? occurs on (\d{1,2}) ([A-Z][a-z]+) (20\d\d), releasing 1\/(\d+)(?:st|nd|rd|th) of the locked tokens, followed by (\d+) additional monthly unlocks of 1\/(\d+)(?:st|nd|rd|th) each, ending in ([A-Z][a-z]+) (20\d\d)/g)];
    if (clauses.length!==1) throw Error("unconfirmed_monthly_amount");
    return clauses[0];
  });
  if (!statements.every(m=>m[2].slice(0,3)===window[2] && m[3]===window[3] && +m[4]===parts && +m[5]===parts-1 && +m[6]===parts && m[7].slice(0,3)===window[4] && m[8]===window[5] && m[1]===statements[0][1])) throw Error("unconfirmed_monthly_amount");
  const fromMonth=monthKey(window[3],first),firstDate=fromMonth+"-"+statements[0][1].padStart(2,"0");
  if (new Date(firstDate+"T00:00:00Z").toISOString().slice(0,10)!==firstDate) throw Error("invalid_unlock_start");
  const groups={investors:whole(investors[1]),team:whole(team[1]),advisors:whole(advisors[1])};
  return {status:"plan",fromMonth,period:monthKey(window[5],last),firstDate,parts,groups,
    allocation:Object.values(groups).reduce((sum,n)=>sum+BigInt(n),0n).toString()};
}
export function celestiaTerms(text) {
  const rows=tableRows(text),allocation=one(rows,"R&D & Ecosystem",3),unlock=one(rows,"R&D & Ecosystem",2);
  const genesis=/Celestia will have a total supply of ([\d,]+) TIA at genesis/.exec(text.replace(/\s+/g," "));
  const share=/^(\d{1,2})\.(\d{2})%$/.exec(allocation[2]);
  const rule=/^(\d{1,3})\.(\d\d)% unlocked at launch\.<br\s*\/?>Remaining (\d{1,3})\.(\d\d)% unlocks continuously from year (\d+) to year (\d+)\.$/.exec(unlock[1]);
  // Use the calendar convention specified by Celestia, including its leap-year adjustment.
  if (!genesis || !rule || !share || !text.includes("yearly unlock intervals will occur on October 30th of each year") ||
    !text.includes("year 1 will occur on October 30, 2024")) throw Error("unconfirmed_tia_schedule");
  const shareBps=Number(share[1]+share[2]),remainingBps=Number(rule[3]+rule[4]),start=+rule[5],end=+rule[6];
  if (!shareBps || shareBps>10000 || !remainingBps || Number(rule[1]+rule[2])+remainingBps!==10000 || start<1 || end<=start || end>20) throw Error("invalid_tia_terms");
  const startDate=(2023+start)+"-10-30",endDate=(2023+end)+"-10-30";
  return {status:"plan",genesisSupply:whole(genesis[1]),shareBps,remainingBps,startDate,endDate,period:endDate.slice(0,7)};
}
export const foundationDocs={
  baby:{source:"baby_unlocks",repo:"babylonlabs-io/babylonlabs.github.io",path:"docs/guides/overview/babylon_genesis/baby_tokenomics.mdx",
    original:"https://docs.babylonlabs.io/guides/overview/babylon_genesis/baby_tokenomics/",id:"investors-team-advisors",parse:babylonTerms},
  tia:{source:"tia_unlocks",repo:"celestiaorg/docs",path:"app/learn/TIA/staking-governance-supply/page.mdx",
    original:"https://docs.celestia.org/learn/TIA/staking-governance-supply/",id:"rd-ecosystem-continuous",parse:celestiaTerms}
};
export async function collectFoundationUnlock(asset,state,now=Date.now(),fetcher=fetch) {
  const doc=foundationDocs[asset], endpoint="https://api.github.com/repos/"+doc.repo;
  const headers={"User-Agent":"ChartRadar",Accept:"application/vnd.github+json"};
  if (state.etag) headers["If-None-Match"]=state.etag;
  const index=await jsonRequest(endpoint+"/commits?path="+encodeURIComponent(doc.path)+"&per_page=1",headers,fetcher,now,100000);
  if (index.res.status===304) return {items:[],etag:state.etag};
  const [entry]=index.data;
  const hash=entry?.sha,updated=entry?.commit?.committer?.date;
  if (!/^[0-9a-f]{40}$/.test(hash) || entry.html_url!=="https://github.com/"+doc.repo+"/commit/"+hash ||
    !Number.isFinite(Date.parse(updated)) || Date.parse(updated)>now+300000) throw Error("invalid_document_version");
  const res=await fetcher("https://raw.githubusercontent.com/"+doc.repo+"/"+hash+"/"+doc.path,{redirect:"error",signal:AbortSignal.timeout(9000)});
  checkProviderResponse(res,now);
  const text=await readBoundedOfficialResponseText(res,{maxBytes:160000,contentType:/text\/plain/i,contentTypeError:"wrong_document_type",tooLargeError:"document_too_large"});
  const item=factor(asset,doc.id,asset.toUpperCase()+" 공식 공급 일정",doc.original,updated,
    {factor:"foundation_unlock",...doc.parse(text),documentHash:hash,documentUpdatedAt:updated,documentSchedule:true});
  return {items:[item],etag:index.res.headers.get("etag"),snapshotComplete:true};
}
