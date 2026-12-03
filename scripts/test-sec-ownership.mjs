import assert from "node:assert/strict";
import { ownershipEvidence, ownershipRows, collectOwnership } from "./event-sec-ownership.mjs";
const issuer={symbol:"MSFT",cik:"0000789019"};
const id=n=>"0000789019-26-"+String(n).padStart(6,"0");
const at="2026-11-25T22:00:00.000Z",now=Date.parse(at)+1000;
const ids=Array.from({length:8},(_,i)=>id(8-i));
const fields={accessionNumber:ids,form:ids.map(()=>"4"),primaryDocument:ids.map(()=>"xslF345X06/form4.xml"),acceptanceDateTime:ids.map(()=>at)};
const submissions={cik:789019,tickers:["MSFT"],filings:{recent:fields}};
const [row]=ownershipRows(issuer,submissions,now);
function trade(code,side,shares,title="Common Stock",date="2026-11-24"){
  return "<nonDerivativeTransaction><securityTitle><value>"+title+"</value></securityTitle><transactionDate><value>"+date+"</value></transactionDate><transactionCoding><transactionCode>"+code+"</transactionCode></transactionCoding><transactionAmounts><transactionShares><value>"+shares+"</value></transactionShares><transactionAcquiredDisposedCode><value>"+side+"</value></transactionAcquiredDisposedCode></transactionAmounts></nonDerivativeTransaction>";
}
const xml="<ownershipDocument><documentType>4</documentType><issuer><issuerCik>789019</issuerCik><issuerTradingSymbol>MSFT</issuerTradingSymbol></issuer><aff10b5One>1</aff10b5One><nonDerivativeTable>"+
 trade("S","D","100.1")+trade("S","D","0.20000001")+trade("P","A","3")+trade("P","D","8")+trade("S","D","25","Class B Common Stock")+trade("F","D","450")+trade("M","A","400")+trade("S","D","48","Common Stock","2026-11-28")+"</nonDerivativeTable><derivativeTable>"+trade("S","D","3500")+"</derivativeTable></ownershipDocument>";
const facts=ownershipEvidence(issuer,row,xml).facts;
assert.deepEqual(facts.transactions,[{date:"2026-11-24",code:"S",shares:"100.30000001"},{date:"2026-11-24",code:"P",shares:"3"}]);assert.equal(facts.planned,true);
assert.equal(ownershipEvidence(issuer,row,xml.replace("MSFT","MSFTB")),null);
assert.equal(ownershipEvidence(issuer,row,xml.replace("789019","1234")),null);
assert.throws(()=>ownershipEvidence(issuer,row,"<!DOCTYPE doc>"+xml),/invalid_ownership_xml/);
assert.throws(()=>ownershipEvidence(issuer,row,xml.replace(">4<",">4\/A<")),/ownership_form_mismatch/);
assert.throws(()=>ownershipRows(issuer,{...submissions,tickers:["MS"]},now),/issuer_mismatch/);
assert.equal(ownershipRows(issuer,{...submissions,filings:{recent:{...fields,primaryDocument:ids.map(()=>"../x.xml")}}},now).length,0);
const calls=[];
let fail=false;
async function serve(url,options) {
  calls.push(url);assert.equal(options.redirect,"error");
  if(url.startsWith("https://data.sec.gov/")) return Response.json(submissions);
  if(fail) return new Response("",{status:429,headers:{"Retry-After":"900"}});
  assert.match(url,/\/form4\.xml$/);assert.ok(!url.includes("/xslF345"));
  return new Response(xml,{headers:{"content-type":"text/xml"}});
}
const batch=await collectOwnership(issuer,{coveredUntil:at,etag:id(1)},now,serve);
assert.deepEqual(batch.items.map(r=>r.id),ids.toReversed().slice(1,6));assert.ok(batch.retryAt);
const rest=await collectOwnership(issuer,batch,now,serve);
assert.deepEqual(rest.items.map(r=>r.id),[id(7),id(8)]);
assert.deepEqual((await collectOwnership(issuer,rest,now,serve)).items,[]);
const tagged=await collectOwnership(issuer,batch,now,async (url,options)=>url.startsWith("https://data.sec.gov")?Response.json(submissions,{headers:{etag:'"official"'}}):serve(url,options));
assert.equal(tagged.etag,id(8)+'|"official"');
assert.deepEqual(await collectOwnership(issuer,tagged,now,async (_,opts)=>{assert.equal(opts.headers["If-None-Match"],'"official"');return new Response(null,{status:304});}),{items:[]});
const first=await collectOwnership(issuer,{},now,serve);
assert.deepEqual(first.items.map(r=>r.id),ids.toReversed().slice(-5));
fail=true;
await assert.rejects(collectOwnership(issuer,batch,now,serve),err=>err.code==="http_429" && Date.parse(err.retryAt)===now+900000);
for (const [headers,why] of [[{"content-type":"text/html"},/unexpected_ownership_type/],[{"content-type":"text/xml","content-length":"600000"},/ownership_document_too_large/]]) {
  const invalidArchive=async url=>url.startsWith("https://data.sec.gov/")?Response.json(submissions):new Response(xml,{headers});
  await assert.rejects(collectOwnership(issuer,batch,now,invalidArchive),why);
}
console.log("Form 4 identity, Table I sides, exact fractional shares, foreign issuer, security class, dates, XML bounds, equal-time cursor and retry passed.");
