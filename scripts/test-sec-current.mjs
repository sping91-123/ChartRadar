import assert from "node:assert/strict";
import {secCurrentForms,issuers,eventRadarAssets,eventAssetSymbol} from "../src/lib/eventRadar.ts";
import {collectCurrentFilings,parseCurrentFilings} from "./event-sec-current.mjs";
import {collectFilings,filingItems} from "./event-radar-universe.mjs";
const clock=Date.parse("2026-11-27T22:00:00Z");
const seagate=issuers.find(i=>i.asset==="stock-stx");
assert.equal(seagate.symbol,"STX");
for (const [stock,crypto] of [["stock-stx","stx"],["stock-dash","dash"]]) {
  assert.equal(eventAssetSymbol(stock),eventAssetSymbol(crypto));
  assert.equal(eventRadarAssets.find(a=>a.id===stock).scope,"stocks");
  assert.equal(eventRadarAssets.find(a=>a.id===crypto).scope,"crypto");
}
const distinct=values=>new Set(values).size===values.length;
assert.ok(distinct(issuers.map(i=>i.cik)) && distinct(eventRadarAssets.map(a=>a.id)));
const atom=entries=>'<feed xmlns="http://www.w3.org/2005/Atom"><id>https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent</id>'+entries.join("")+'</feed>';
const scope="sec_current_8k",form=secCurrentForms[scope];
const accession=n=>"0001234567-26-"+String(n).padStart(6,"0");
function entry(n,minutes=0,cik=seagate.cik,kind=form){
  const id=accession(n),stamp=new Date(clock-minutes*60000).toISOString();
  return '<entry><title>'+kind+' - Example ('+cik+') (Filer)</title><updated>'+stamp+'</updated><id>urn:tag:sec.gov,2008:accession-number='+id+'</id>'+
    '<category scheme="https://www.sec.gov/" term="'+kind+'"/><link rel="alternate" href="https://www.sec.gov/Archives/edgar/data/'+Number(cik)+'/'+id.replaceAll("-","")+'/'+id+'-index.htm"/></entry>';
}
const change=entry(1,0,seagate.cik,"8-K/A");
assert.equal(parseCurrentFilings(atom([change,entry(2,1,"0000000001")]),form,clock).items.length,1);
for(const malformed of [change.replace("www.sec.gov/Archives","elsewhere.test/Archives"),change.replace('term="8-K/A"','term="8-K"'),change.replace("22:00:00.000Z","22:10:00.000Z")]) {
  assert.throws(()=>parseCurrentFilings(atom([malformed]),form,clock));
}
assert.throws(()=>parseCurrentFilings("<!DOCTYPE feed>"+atom([]),form,clock));
const response=rows=>new Response(atom(rows),{headers:{"content-type":"application/atom+xml",etag:"v3"}});
const pages=[];
const first=Array.from({length:100},(_,i)=>entry(i+1,i));
const complete=await collectCurrentFilings(scope,{coveredUntil:new Date(clock-120*60000).toISOString()},clock,async url=>{
 pages.push(url.searchParams.get("start"));return response(pages.length===1?first:[entry(100,99),entry(101,121)]);
});
assert.deepEqual(pages,["0","100"]);assert.equal(complete.items.length,101);
assert.equal(complete.coveredUntil,new Date(clock).toISOString());
assert.equal(complete.gap,undefined);
const gap=await collectCurrentFilings(scope,{coveredUntil:new Date(clock-86400000).toISOString()},clock,async()=>response(first));
assert.equal(gap.gap,true);
const cached=await collectCurrentFilings(scope,{etag:"v3"},clock,async(_url,req)=>{assert.equal(req.headers["If-None-Match"],"v3");return new Response(null,{status:304});});
assert.deepEqual(cached,{items:[],etag:"v3"});
const retriedPages=[];
const resumed=await collectCurrentFilings(scope,{coveredUntil:new Date(clock-120*60000).toISOString()},clock,async url=>{
  const page=url.searchParams.get("start");
  retriedPages.push(page);
  if (retriedPages.length===2) throw new DOMException("expired","TimeoutError");
  return response(page==="0"?first:[entry(101,121)]);
});
assert.deepEqual(retriedPages,["0","100","100"]);
assert.equal(resumed.items.length,101);
let attempts=0;
await assert.rejects(collectCurrentFilings(scope,{},clock,async()=>{
  attempts++; return new Response(null,{status:429,headers:{"retry-after":"900"}});
}),{code:"http_429"});
assert.equal(attempts,1);
await assert.rejects(collectCurrentFilings(scope,{},clock,async()=>new Response(null,{status:304})),{code:"unexpected_sec_not_modified"});
const snapshot={cik:seagate.cik,tickers:["STX"],exchanges:["Nasdaq"],filings:{recent:{
 accessionNumber:first.map((_,i)=>accession(i+1)),form:first.map(()=>"8-K"),primaryDocument:first.map(()=>"filing.htm"),
 acceptanceDateTime:first.map((_,i)=>new Date(clock-i*60000).toISOString())
}}};
assert.equal(filingItems(seagate,snapshot,clock).length,24);
assert.throws(()=>filingItems(seagate,{...snapshot,exchanges:["NYSE"]},clock),/issuer_mismatch/);
const prior=new Date(clock-2*3600000).toISOString();
const recovered=await collectFilings(seagate,{lastSuccess:prior},clock,async()=>Response.json(snapshot));
assert.equal(recovered.items.length,100);assert.equal(recovered.gap,false);
snapshot.filings.files=[{filingTo:prior.slice(0,10)}];
const archive=await collectFilings(seagate,{lastSuccess:prior},clock,async()=>Response.json(snapshot));
assert.equal(archive.gap,true);
console.log("SEC feed pagination, index identity, source clocks, namespace collision, issuer exchange, catch-up and archive gap checks passed.");
