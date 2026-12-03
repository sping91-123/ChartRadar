import assert from "node:assert/strict";
import { coinNetworks, eventImportanceLabel, issuers, releaseProjects } from "../src/lib/eventRadar.ts";
import { collectFilings, collectProject, filingItems, projectItems } from "./event-radar-universe.mjs";

const incident={kind:"incident",importance:"high",timeline:[{highAssets:["eth"]}]};
assert.equal(eventImportanceLabel(incident),"높음");
assert.equal(eventImportanceLabel(incident,"eth"),"높음");
assert.equal(eventImportanceLabel(incident,"btc"),"보통");
assert.equal(eventImportanceLabel({...incident,timeline:[{}]},"eth"),"미확인");
assert.equal(eventImportanceLabel({kind:"release"}),"미확인");

const issuer = issuers.find(item => item.symbol === "AAPL");
const project = releaseProjects.find(item => item.asset === "sol");
const now = Date.parse("2026-11-29T12:00:00Z");
const stamp = "2026-11-20T15:20:00Z";
const accession = "0000123456-26-000001";
const index = {cik:Number(issuer.cik), tickers:["AAPL"], filings:{recent:{
  accessionNumber:[accession], form:["8-K"], primaryDocument:["announcement.htm"],
  acceptanceDateTime:[stamp], items:["2.02,9.01"]
}}};
const release = {id:101, tag_name:"v1.2.3", draft:false, prerelease:false, published_at:stamp, updated_at:stamp,
  url:"https://api.github.com/repos/"+project.repo+"/releases/101",
  html_url:"https://github.com/"+project.repo+"/releases/tag/v1.2.3"};
const distinct = rows => new Set(rows).size === rows.length;
assert.ok(distinct(coinNetworks.map(row => row.component)));
assert.ok(distinct(issuers.map(row => row.cik)));
assert.ok(distinct(releaseProjects.map(row => row.id)));
assert.ok(releaseProjects.every(row => coinNetworks.some(coin => coin.symbol.toLowerCase() === row.asset)));
const dt="2025-12-31",root="0000123456-26-000002",amend="0000123456-26-000003";
const reports={...index,filings:{recent:{form:["10-K/A","10-K"],accessionNumber:[amend,root],fileNumber:["001-12345","001-12345"],
  reportDate:[dt,dt],primaryDocument:["amend.htm","annual.htm"],acceptanceDateTime:[stamp,"2026-02-20T17:30:00Z"]}}};
assert.deepEqual(filingItems(issuer,reports,now).map(row=>row.facts.periodOriginal),[root,root]);
for(const fields of [{fileNumber:["001-12346","001-12345"]},{reportDate:["2026-09-30",dt]},{form:["8-K/A","8-K"]}]) {
  assert.ok(filingItems(issuer,{...reports,filings:{recent:{...reports.filings.recent,...fields}}},now).every(row=>!row.facts.periodOriginal));
}
const ambiguous=structuredClone(reports);
for (const [key,arr] of Object.entries(ambiguous.filings.recent)) arr.push(key==="accessionNumber"?"0000123456-26-000004":arr[1]);
assert.ok(filingItems(issuer,ambiguous,now).every(row=>!row.facts.periodOriginal));
const [filing] = filingItems(issuer,index,now);
assert.equal(filing.subject,"sec:"+issuer.cik);
assert.deepEqual(filing.facts.items,["2.02","9.01"]);
assert.equal(filing.url,"https://www.sec.gov/Archives/edgar/data/320193/000012345626000001/announcement.htm");
assert.throws(()=>filingItems(issuer,{...index,tickers:["OTHER"]},now),/issuer_mismatch/);
assert.throws(()=>filingItems(issuer,{...index,cik:123},now),/issuer_mismatch/);
for (const change of [{form:["4"]},{primaryDocument:["../other.htm"]},{acceptanceDateTime:["2026-11-20"]}]) {
  assert.deepEqual(filingItems(issuer,{...index,filings:{recent:{...index.filings.recent,...change}}},now),[]);
}
assert.deepEqual(projectItems(project,[release],now,false)[0].assets,["sol"]);
assert.equal(projectItems(project,[release],now,false)[0].live,false);
for (const change of [{prerelease:true},{draft:true},{url:"https://api.github.com/repos/other/repo/releases/101"},
  {html_url:"https://github.com/other/repo/releases/tag/v1.2.3"},{tag_name:"main"},{id:102}]) {
  assert.deepEqual(projectItems(project,[{...release,...change}],now,true),[]);
}
for (const [collector,config] of [[collectProject,project],[collectFilings,issuer]]) {
  const storedTag=collector===collectFilings?"period-v2:abc":"abc";
  const cached = await collector(config,{etag:storedTag},now,async (_url,options)=>{
    assert.equal(options.headers["If-None-Match"],"abc");
    return new Response(null,{status:304});
  });
  assert.deepEqual(cached,{items:[],etag:storedTag});
  await assert.rejects(collector(config,{},now,async()=>new Response(null,{status:429,headers:{"Retry-After":"900"}})),
    error=>error.code==="http_429" && Date.parse(error.retryAt)===now+900000);
}
console.log("SEC issuer, accession, date, form and URL checks, coin component identities, pinned project releases and retry/cache checks passed.");
