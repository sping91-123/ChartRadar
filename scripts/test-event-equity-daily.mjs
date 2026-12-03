import assert from "node:assert/strict";
import { issuers } from "../src/lib/eventRadar.ts";
import { equityDayChart } from "../src/lib/eventEquityDaily.ts";
import { collectEquityDaily } from "./event-equity-daily.mjs";

const issuer=issuers.find(i=>i.asset==="stock-stx"),now=Date.parse("2026-11-30T10:00:00Z");
const meta={ticker:"STX",dataset:"stocks/us",contract:{name:"Seagate Technology Holdings PLC Ordinary Shares",status:"active",exchange:"NASDAQ",asset_class:"us_equity"},bars:{timeframes:[{feed:"consolidated",venue:"US consolidated tape"}]}};
const bar=(timestamp,close)=>({symbol:"STX",symbol_id:11008,timestamp,open:100,low:95,high:109,close,volume:300,trade_count:15,is_gap:false,gap_fill_method:0});
const bars=[bar("2026-10-30T04:00:00Z",100),bar("2026-11-02T05:00:00Z",101.29)];
const headers={"x-feed":"consolidated","x-hours":"regular","x-data-through":"2026-11-03T22:00:00Z"};
const get=(rows=bars,metadata=meta,h=headers)=>collectEquityDaily(issuer,now,async url=>{
  assert.ok(url.startsWith("https://getmarkethistory.com/api/v1/"));
  return url.includes("/bars/")?Response.json({count:rows.length,bars:rows,next_cursor:null},{headers:h}):Response.json(metadata);
});
const result=await get();assert.deepEqual(result.days.map(r=>r.day),["2026-10-30","2026-11-02"]);
for (const bad of [{exchange:"NYSE"},{name:"Stacks STX"},{name:"Seagate Technology Holdings Leveraged ETF"},{status:"inactive"},{asset_class:"crypto"}])
  await assert.rejects(get(bars,{...meta,contract:{...meta.contract,...bad}}),/identity_mismatch/);
await assert.rejects(get(bars,meta,{...headers,"x-feed":"iex"}),/invalid_daily_series/);
await assert.rejects(get([bars[0],{...bars[1],symbol_id:7}]),/invalid_daily_identity/);
await assert.rejects(get([{...bars[0],close:null}]),/invalid_traded_close/);
assert.equal((await get([bars[0],{...bars[1],is_gap:true}])).days.length,1);
const rows=result.days.map(r=>({trade_day:r.day,close_usd:r.close,observed_at:"2026-11-30T04:00:00Z"}));
const event="2026-11-03T00:15:00Z";
const full=equityDayChart(event,rows,true,result.through,false),basic=equityDayChart(event,rows,false,result.through,false);
assert.equal(full.eventDay,"2026-11-02");assert.equal(full.baseline,"2026-10-30");assert.deepEqual(full.points.map(p=>p.change),[0,1.5]);
assert.deepEqual(basic.comparison,{start:"2026-10-30",end:"2026-11-02",percent:1.5});
assert.equal(equityDayChart(event,rows.slice(1),false,null,false).comparison,undefined);
assert.deepEqual(basic.points.map(p=>p.change),[0,1]);assert.ok(!JSON.stringify(full).includes("101.29"));
assert.equal(equityDayChart(event,rows.slice(1),true,null,true).afterOnly,true);
assert.equal(equityDayChart("2020-11-03T00:00:00Z",rows,true,null,false).points.length,0);
console.log("Daily equities: issuer identity, real trades, DST and session dates, no raw output, event baseline and Basic redaction passed.");
